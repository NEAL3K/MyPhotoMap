/**
 * 统一的后台任务：扫描、查询地名、预览补生成都登记在这一份列表里。
 *
 * - 状态：queued（排队）→ running（运行）→ done / failed / cancelled。
 * - 排队规则按「车道」：读硬盘的任务（扫描、预览补生成）共用 disk 车道，一次只跑一个；
 *   查询地名走网络，在 net 车道，可以和 disk 车道的任务并行；人物分析也走 disk。同一车道内先进先出。
 * - 同一种任务、同一个对象（如同一个图库）不能同时有两个：已有排队或运行中的，再提交会被拒绝。
 * - 取消：排队中的立刻取消；运行中的只置取消标记，由任务自己在每个处理单元之间检查（ctx.cancelled()），
 *   处理完手头的这一个就收尾返回，状态变成 cancelled，已完成的部分保留。
 * - 状态只存在内存里，服务器重启后任务就没了。
 *
 * 接入新的任务类型：在 TaskKind 和 LANE_OF 里登记，再
 *   enqueueTask({ kind, target, run: (ctx) => { …每处理一个单元 ctx.report(done, total)；每个单元之间检查 ctx.cancelled() 或传 ctx.signal… } })
 * 返回的对象会被写进结果摘要，界面按 kind 显示名称和完成提示。现有的三种见 scanTask.ts、libraries.ts（geocode）、previewTask.ts。
 */
import crypto from 'node:crypto'
import { samePath } from '../utils/folderPath'

export type TaskKind = 'scan' | 'geocode' | 'preview' | 'thumbhash' | 'mini-thumb' | 'thumb' | 'heic' | 'delete' | 'faces' | 'compare'
export type TaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
type Lane = 'disk' | 'net'

/** 每种任务属于哪条车道；新增类型时在这里登记 */
const LANE_OF: Record<TaskKind, Lane> = {
  scan: 'disk',
  preview: 'disk',
  thumbhash: 'disk',
  'mini-thumb': 'disk',
  thumb: 'disk',
  heic: 'disk',
  delete: 'disk',
  compare: 'disk',
  geocode: 'net',
  faces: 'disk',
}

/** 同一车道内同时运行的任务数 */
const LANE_LIMIT: Record<Lane, number> = { disk: 1, net: 1 }

/** 保留最近完成的任务数量（只用来显示结果，不是历史页） */
const KEEP_FINISHED = 8

export type ComparePhase = 'files' | 'duplicates' | 'digests' | 'vectors' | 'similar'

export interface TaskInfo {
  comparePhase?: ComparePhase
  id: string
  kind: TaskKind
  /** 任务对象：图库路径（与图库的 scanRoot 同写法），没有对象为 null */
  target: string | null
  status: TaskStatus
  /** 已请求取消，正在收尾（仍是 running） */
  cancelling: boolean
  processed: number
  /** 总数，未知时为 0 */
  total: number
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  /** 结果摘要（完成或取消后） */
  result?: Record<string, unknown>
  /** 失败原因 */
  error?: string
}

export interface TaskContext {
  /** 上报进度（总数未知传 0） */
  report(processed: number, total: number, comparePhase?: ComparePhase): void
  /** 是否已被要求取消；任务应在每个处理单元之间检查 */
  cancelled(): boolean
  /** 同一个取消请求的 AbortSignal 形式，方便传给支持 signal 的函数 */
  signal: AbortSignal
}

// 协作让路时保留原任务编号和取消语义，等其他读盘任务结束重新取待处理项。
export const yieldToLibraryWork = Symbol('yieldToLibraryWork')
export interface TaskSpec {
  kind: TaskKind
  target: string | null
  /** 任务本体；返回结果摘要。取消时正常返回已完成部分的摘要即可；任务其实已全部做完时，结果里写 cancelled: false */
  run: (ctx: TaskContext) => Promise<Record<string, unknown> | void | typeof yieldToLibraryWork>
}

type Entry = { info: TaskInfo; spec: TaskSpec; cancelRequested: boolean; abort: AbortController }

export const libraryWork = (Object.keys(LANE_OF) as TaskKind[]).filter(kind => LANE_OF[kind] === 'disk')

const otherWork = libraryWork.filter(kind => kind !== 'faces')
export const shouldYieldFaces = () => hasActiveTask(otherWork)

// 后台识别停止派发，等在途请求收尾再交出车道。
let recognition: string | undefined
export function backgroundRecognition() { return recognition }
export function setBackgroundRecognition(task: string | undefined) {
  recognition = task
  if (!task) pump()
}

const entries: Entry[] = []
const listeners = new Set<(t: TaskInfo) => void>()

/** 进度事件最短间隔（毫秒）；状态变化立即推送 */
const PROGRESS_INTERVAL = 250
const lastProgressEmit = new Map<string, number>()
const pendingProgress = new Map<string, ReturnType<typeof setTimeout>>()

function emit(info: TaskInfo) {
  const snap = { ...info }
  for (const l of listeners) {
    try {
      l(snap)
    } catch (e) {
      console.error('[Tasks] listener 出错:', e)
    }
  }
}

function emitProgress(entry: Entry) {
  const id = entry.info.id
  const now = Date.now()
  const last = lastProgressEmit.get(id) ?? 0
  if (now - last >= PROGRESS_INTERVAL) {
    lastProgressEmit.set(id, now)
    emit(entry.info)
    return
  }
  if (pendingProgress.has(id)) return
  pendingProgress.set(
    id,
    setTimeout(() => {
      pendingProgress.delete(id)
      if (entry.info.status !== 'running') return
      lastProgressEmit.set(id, Date.now())
      emit(entry.info)
    }, PROGRESS_INTERVAL - (now - last)),
  )
}

function emitNow(entry: Entry) {
  const id = entry.info.id
  const t = pendingProgress.get(id)
  if (t) {
    clearTimeout(t)
    pendingProgress.delete(id)
  }
  lastProgressEmit.set(id, Date.now())
  emit(entry.info)
}

/** 订阅任务变化（每次状态或进度变化推送一份快照）；返回取消订阅函数 */
export function onTaskChange(fn: (t: TaskInfo) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const isActive = (s: TaskStatus) => s === 'queued' || s === 'running'

/** 目标比较：按路径形态统一规则（盘符 / UNC 不分大小写，POSIX 区分，忽略斜杠与尾斜杠差异） */
function sameTarget(a: string | null, b: string | null): boolean {
  return samePath(a, b)
}

/** 当前任务（排队、运行中）在前，最近完成的在后 */
export function listTasks(): TaskInfo[] {
  const active = entries.filter((e) => isActive(e.info.status)).map((e) => ({ ...e.info }))
  const finished = entries
    .filter((e) => !isActive(e.info.status))
    .map((e) => ({ ...e.info }))
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
  return [...active, ...finished]
}

export function getTask(id: string): TaskInfo | null {
  const e = entries.find((x) => x.info.id === id)
  return e ? { ...e.info } : null
}

/** 是否有排队或运行中的任务；可按种类、对象过滤 */
export function hasActiveTask(kind?: TaskKind | TaskKind[], target?: string | null): boolean {
  return findActiveTask(kind, target) !== null
}

export function hasLibraryTask(kinds: TaskKind[], root?: string | null) {
  return hasActiveTask(kinds, root) || hasActiveTask(kinds, null)
}

export function findActiveTask(kind?: TaskKind | TaskKind[], target?: string | null): TaskInfo | null {
  const kinds = kind === undefined ? null : Array.isArray(kind) ? kind : [kind]
  const e = entries.find(
    (x) =>
      isActive(x.info.status) &&
      (!kinds || kinds.includes(x.info.kind)) &&
      (target === undefined || sameTarget(x.info.target, target)),
  )
  return e ? { ...e.info } : null
}

/** 提交任务。同一种类、同一对象已有排队或运行中的任务时不再新建，返回已有的那个 */
export function enqueueTask(spec: TaskSpec): { task: TaskInfo; duplicate: boolean } {
  const dup = findActiveTask(spec.kind, spec.target)
  if (dup) return { task: dup, duplicate: true }

  const info: TaskInfo = {
    id: crypto.randomBytes(8).toString('hex'),
    kind: spec.kind,
    target: spec.target,
    status: 'queued',
    cancelling: false,
    processed: 0,
    total: 0,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  }
  const entry: Entry = { info, spec, cancelRequested: false, abort: new AbortController() }
  entries.push(entry)
  emitNow(entry)
  pump()
  return { task: { ...info }, duplicate: false }
}

/** 取消任务：排队中的立即取消，运行中的置标记等它收尾 */
export function cancelTask(id: string): 'ok' | 'not-found' | 'finished' {
  const entry = entries.find((x) => x.info.id === id)
  if (!entry) return 'not-found'
  const { info } = entry
  if (info.status === 'queued') {
    info.status = 'cancelled'
    info.finishedAt = new Date().toISOString()
    emitNow(entry)
    trim()
    return 'ok'
  }
  if (info.status === 'running') {
    if (!entry.cancelRequested) {
      entry.cancelRequested = true
      entry.abort.abort()
      info.cancelling = true
      emitNow(entry)
    }
    return 'ok'
  }
  return 'finished'
}

function trim() {
  const finished = entries.filter((e) => !isActive(e.info.status))
  if (finished.length <= KEEP_FINISHED) return
  finished.sort((a, b) => (a.info.finishedAt ?? '').localeCompare(b.info.finishedAt ?? ''))
  for (const e of finished.slice(0, finished.length - KEEP_FINISHED)) {
    entries.splice(entries.indexOf(e), 1)
    lastProgressEmit.delete(e.info.id)
  }
}

// 每次有任务提交或结束后，让各车道把空位补满（先进先出）
function pump() {
  for (const lane of Object.keys(LANE_LIMIT) as Lane[]) {
    if (lane === 'disk' && recognition) continue
    const running = entries.filter((e) => e.info.status === 'running' && LANE_OF[e.info.kind] === lane).length
    let free = LANE_LIMIT[lane] - running
    for (const e of entries) {
      if (free <= 0) break
      if (e.info.kind === 'faces' && shouldYieldFaces()) continue
      if (e.info.status === 'queued' && LANE_OF[e.info.kind] === lane) {
        free--
        void start(e)
      }
    }
  }
}

async function start(entry: Entry) {
  const { info, spec } = entry
  info.status = 'running'
  info.startedAt = new Date().toISOString()
  emitNow(entry)

  const ctx: TaskContext = {
    report(processed, total, comparePhase) {
      if (comparePhase) info.comparePhase = comparePhase
      info.processed = processed
      info.total = total
      emitProgress(entry)
    },
    cancelled: () => entry.cancelRequested,
    signal: entry.abort.signal,
  }

  try {
    let result = await spec.run(ctx)
    if (result === yieldToLibraryWork) {
      if (!entry.cancelRequested) {
        info.status = 'queued'
        info.startedAt = null
        emitNow(entry)
        pump()
        return
      }
      result = undefined
    }
    if (result) info.result = result
    // 请求过取消，且任务确实提前停下（结果里 cancelled 不为 false）才算已取消；赶在收尾时才取消的算完成
    info.status = entry.cancelRequested && result?.cancelled !== false ? 'cancelled' : 'done'
  } catch (e: any) {
    console.error(`[Tasks] ${info.kind} 任务失败:`, e)
    info.status = 'failed'
    info.error = e?.message || String(e)
  }
  info.cancelling = false
  info.finishedAt = new Date().toISOString()
  emitNow(entry)
  trim()
  pump()
}
