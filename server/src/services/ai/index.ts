import { batches } from '../cacheFiles'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { stat } from 'node:fs/promises'
import { getDB, getSetting, setSetting } from '../../db'
import { ApiError } from '../../utils/apiError'
import { getAiPreparation, setAiPreparation } from '../librarySettings'
import { hasActiveTask, onTaskChange, libraryWork, setBackgroundRecognition } from '../tasks'
import { broadcastEvent, onAppEvent } from '../websocket'
import { connectionStatus } from './connection'
import { release, type AiConnection, AiError, messages, modelKey } from './client'
import { aiTasks, type FallbackReason, type BatchMode, type AiFailure, type AiFeature, type AiLibrary, type AiLibraryState, type AiModel, type AiPicture, type AiTask, type ModelId, type ModelOption } from './contracts'
import { immichProtocol } from './immich'
import { background, check, encode, inferPhoto, inferShared, serial, signalFor, stop } from './inference'
import { forgetModels, linkStatus, onLinkChange, refreshLink, relink, watchLink } from './link'
import { canRun, external, moduleOf } from './modules'
import { preparePage } from './prepare'
import { RecognitionTiming } from './timing'
import { count, countsForPlan, rootProgress, countByRoot, dropUnselected, enabledRoots, hasResult, hasResults, invalidate, isPaused, libraryRoots, loadFeature, losesPrevious,
  markCleared, ocrOf, pending, photo, photosIn, plannedPhoto, resultRows, removeResultRows, rootOf, rootsOf, samePhoto, saveFeature, savePaused, saveSwitches, selection, switches, switching,
  taskOf, vectors, writeResult, type Feature, type Photo } from './store'

export * from './contracts'
export { registerAiModule } from './modules'
export { modelKey, deviceOf, AiError } from './client'

/** 一次识别一项，按这个顺序 */
const order: AiTask[] = ['facial-recognition', 'clip', 'ocr']
/** 没选过模型时用哪一款：装了几款取最前面的，一款都没装时推荐第一款。没列出的排在后面 */
const recommended = ['embeddinggemma-2-70-fp16', 'embeddinggemma-2-70-q8', 'siglip2-b16-224-fp16', 'chinese-clip-b16-rgb', 'siglip2-b16-224',
  'PP-OCRv6_medium', 'PP-OCRv6_small', 'PP-OCRv5_server']
/** 不是照片的问题。连上服务、模型能用以后自动接着识别 */
const waiting: AiFailure[] = ['offline', 'key', 'model', 'timeout', 'location_missing']

/** retry：临时出错后隔多久再试，接连出错时每次加倍，直到 retryMax。away：隔多久看一次离线的图库。测试里会调短 */
export const pace = { retry: 30_000, retryMax: 600_000, away: 30_000 }
/** 同一张照片让服务超时或断开几次后记为失败 */
const STUCK_TIMES = 3
/** 接连几张都得不到有效结果时，当作服务的问题停下 */
const BAD_IN_ROW = 5

const queued = new Set<AiTask>()
const retries = new Map<AiTask, { wait: number; timer: NodeJS.Timeout }>()
/** 上一次让服务超时或断开的照片，和接连几次 */
let stuck = { id: '', times: 0 }
let badInRow = 0
/** 文件夹找不到的图库，例如移动硬盘没接上。先跳过，不把里面的照片记成失败 */
const away = new Set<string>()
let running: { task: AiTask; root: string | null } | undefined
let timing = new RecognitionTiming()
let suspended = false
let progressTimer: NodeJS.Timeout | undefined
let refreshTimer: NodeJS.Timeout | undefined
let awayTimer: NodeJS.Timeout | undefined

// 后台识别的进度和结束只更新任务状态。手动改动仍由 aiChanged 通知结果页。
function notifyAi(progressOnly: boolean, clipFinished = false) {
  clearTimeout(progressTimer)
  progressTimer = undefined
  broadcastEvent({ type: 'ai-changed', clipFinished, ...(progressOnly && { progressOnly }) })
}

export function aiChanged(progress = false) {
  if (progress) progressTimer ??= setTimeout(() => notifyAi(true), 1000)
  else notifyAi(false)
}
export function assertAiAvailable() {
  if (suspended) throw new AiError('cancelled')
}

// ---------- 模型 ----------

const sameModel = (a: ModelId, b: ModelId) => a.modelName === b.modelName && a.revision === b.revision
const rank = (m: ModelId) => (recommended.indexOf(m.modelName) + recommended.length + 1) % (recommended.length + 1)
const accepted = (task: AiTask, m: AiModel) => m.task === task && (moduleOf(task)?.accepts?.(m) ?? true)
const runnable = (task: AiTask) => linkStatus().models.filter(m => m.ready && accepted(task, m)).sort((a, b) => rank(a) - rank(b))

/** 能选的模型。可运行与否来自服务声明的能力，大小、许可和下载进度来自它的模型清单 */
function modelOptions(task: AiTask): ModelOption[] {
  const { models, files } = linkStatus()
  const known = models.filter(m => accepted(task, m))
  const listed = files.filter(f => f.task === task)
  const options = listed.map(f => ({ ...f, usable: known.some(m => m.ready && sameModel(m, f)) }))
  for (const m of known) {
    if (listed.some(f => sameModel(f, m))) continue
    options.push({ task, modelName: m.modelName, revision: m.revision, source: '', license: '', requiresAcceptance: false, ready: m.ready,
      downloadable: false, bytes: 0, downloadedBytes: 0, status: m.ready ? 'ready' : 'missing', error: null, usable: m.ready })
  }
  return options.sort((a, b) => rank(a) - rank(b))
}

/** 换上这款模型。原来的结果一直留到新模型全部识别完；还没有结果时直接换 */
function useModel(f: Feature, model: AiModel) {
  f.model = model
  if (!f.active || !hasResults(f.task, f.active)) f.active = model
  f.error = null
}
/** 识别服务有了能用的模型：没选过的自动选上，选好等下载的换上。返回有没有变化 */
function adopt(task: AiTask) {
  if (external(task) || !canRun(task)) return false
  const f = loadFeature(task)
  const models = runnable(task)
  // 换到兼容连接或换回来时，两边的模型不通用，只能换成这边有的。回来时原来的还在就接着用
  const immich = !!connectionStatus().immich.installedModels
  const foreign = !!f.model && f.model.revision.startsWith(immichProtocol + ':') !== immich
  // 名称相同、只是版本不同，例如 Immich ML 换了端口：原来那一版已经没有了，自动换上现在的
  const renewed = !foreign && f.model && !models.some(m => modelKey(m) === modelKey(f.model!))
    ? models.find(m => m.modelName === (f.chosen ?? f.model!).modelName) : undefined
  if ((foreign && models.length) || renewed) f.chosen = null
  const target = renewed ?? (f.chosen ? models.find(m => sameModel(m, f.chosen!)) : f.model && !foreign ? undefined
    : models.find(m => f.active && modelKey(m) === modelKey(f.active)) ?? models[0])
  if (!target || (f.model && modelKey(f.model) === modelKey(target))) return false
  useModel(f, target)
  getDB().transaction(() => { saveFeature(f); dropUnselected(f) })()
  stop(task)
  return true
}

// ---------- 状态 ----------

const failure = (code: AiFailure) => ({ code, message: messages[code] })
/** 有模型但服务里已经没有它，例如在 MyPhotoMap AI 里删掉了。没连上时无从得知，按上次的情况 */
function missing(f: Feature) {
  const { connected, failure } = linkStatus()
  if (failure === 'location_missing') return false
  if (!connected) return !f.model && linkStatus().files.length > 0
  return !f.model || !runnable(f.task).some(m => modelKey(m) === modelKey(f.model!))
}
function featureState(task: AiTask, roots: string[]): AiFeature {
  const f = loadFeature(task)
  const link = linkStatus()
  const other = external(task)?.(roots)
  if (other) return { task, provider: 'mt', model: null, options: [], switching: false, ...other }
  const options = modelOptions(task)
  const chosen = f.chosen ?? f.model ?? options[0] ?? null
  const none = missing(f)
  const code = link.failure === 'location_missing' ? link.failure : f.error
  const counts = countByRoot(task, f.model)
  const usable = moduleOf(task)?.usable?.() ?? (switching(f)
    ? new Map([...countByRoot(task, f.active)].map(([root, c]) => [root, c.analysed])) : undefined)
  const libraries = [...switches(task, roots)].map(([root, on]) => {
    const { total = 0, analysed = 0, failed = 0, pending = 0 } = counts.get(root) ?? {}
    const enabled = on && !none
    const state: AiLibraryState = none ? 'missing' : !enabled ? 'off' : !pending && f.model ? 'done' : isPaused() ? 'paused'
      : !link.connected || !f.model || code ? 'waiting' : away.has(root) ? 'away'
      : running?.task === task && running.root === rootOf(root) ? 'running' : 'queued'
    return { root: rootOf(root), enabled, saved: on, state, total, analysed, failed, pending, usable: usable ? usable.get(root) ?? 0 : analysed }
  })
  return { task, provider: connectionStatus().immich.installedModels ? 'immich' : 'ai', ready: !none && !!f.model,
    model: chosen && { modelName: chosen.modelName, revision: chosen.revision }, options, active: f.active && hasResults(task, f.active) ? f.active.modelName : null,
    switching: switching(f), error: code ? failure(code) : null, ...timing.progress(libraries) }
}
/** 正在用别的服务识别时，它的进度在 external 里 */
function runningNow(features: AiFeature[]) {
  if (running) return running
  for (const { task, provider, libraries } of features) {
    if (provider !== 'mt') continue
    const lib = libraries.find(l => l.state === 'running')
    if (lib) return { task, root: lib.root }
  }
  return null
}

// ---------- 识别 ----------

// 排队中的补图也算，连续几项之间不要抢先恢复识别。
function schedule(task: AiTask) {
  if (deferred || suspended || hasActiveTask(libraryWork) || isPaused() || external(task) || !canRun(task)) return
  const f = loadFeature(task)
  if (!f.model || f.error || ![...switches(task).values()].some(Boolean)) return
  queued.add(task)
  if (!running) setImmediate(() => void drain())
}
function halt(task: AiTask) {
  stop(task)
  queued.delete(task)
}
/** 停下正在识别的，按新的设置重新排队 */
function apply(task: AiTask, save: () => void) {
  assertAiAvailable()
  getDB().transaction(save)()
  halt(task)
  publish(task)
  schedule(task)
  if (task === 'clip') broadcastEvent({ type: 'ai-changed' })
  else aiChanged()
}

async function isAway(root: string) {
  if (root && !(await stat(root).catch(() => null))?.isDirectory()) away.add(root)
  else away.delete(root)
  return away.has(root)
}
/** 有图库离线时，隔一会儿看文件夹回来没有，回来了就接着识别 */
function watchAway() {
  if (awayTimer || suspended || !away.size) return
  awayTimer = setTimeout(async () => {
    const roots = [...away]
    await Promise.all(roots.map(isAway))
    awayTimer = undefined
    if (suspended) return
    const known = libraryRoots()
    for (const root of roots) if (!known.includes(root)) away.delete(root)
    if (roots.some(root => !away.has(root))) {
      for (const task of order) schedule(task)
      aiChanged()
    }
    watchAway()
  }, pace.away)
  awayTimer.unref()
}
/** 已经识别好的先换上去。换模型、换服务期间要等全部识别完 */
function publish(task: AiTask) {
  if (external(task)) return
  const f = loadFeature(task)
  const plugin = moduleOf(task)
  if (f.model && !switching(f) && plugin?.partial?.(f.model)) plugin.activate?.(f.model)
}

/** 服务连着却临时出错，例如超时、正忙、中途断线又马上恢复：隔一会儿再试。没连上时由重新连上来接着识别 */
function retryLater(task: AiTask) {
  const last = retries.get(task)
  clearTimeout(last?.timer)
  const wait = last ? Math.min(last.wait * 2, pace.retryMax) : pace.retry
  const timer = setTimeout(() => {
    const { connected, failure } = linkStatus()
    if (suspended || !connected || failure) return
    const cleared = getDB().prepare('UPDATE ai_features SET error=NULL WHERE task=? AND error IN (SELECT value FROM json_each(?))').run(task, JSON.stringify(waiting))
    if (!cleared.changes) return
    schedule(task)
    aiChanged()
  }, wait)
  timer.unref()
  retries.set(task, { wait, timer })
}
function stopRetries() {
  for (const { timer } of retries.values()) clearTimeout(timer)
  retries.clear()
}

// 回退和界面共用同一轮状态。手动重新选档时清空，已提交的分项结果照常复用。
type Run = { fallback?: FallbackReason; failures: number }
let activeRun: Run | undefined
let resident: AiConnection | undefined

// 只在推理通道内调用。清空引用后不再对后续任务重复发释放请求。
async function releaseResident() {
  const service = resident
  resident = undefined
  if (service) await release(service).catch(() => {})
}

function releaseWhenIdle() {
  const service = resident
  if (!service) return
  // 等已排队的交互先完成，再核对是否有新任务接手。新任务使用同一通道，不会与释放交错。
  setImmediate(() => {
    if (resident !== service || activeRun || queued.size || refreshTimer || hasActiveTask(libraryWork)) return
    void background(new AbortController().signal, async () => {
      if (resident === service && !activeRun && !queued.size && !refreshTimer && !hasActiveTask(libraryWork)) await releaseResident()
    })
  })
}

async function sharePhoto(models: AiModel[], p: Photo, picture: AiPicture, root: string, first: boolean, run: Run) {
  const combined = AbortSignal.any(models.map(m => signalFor(m.task)))
  const current = models[0].task
  const saved = new Set<AiTask>()
  const fallback = (reason: FallbackReason) => {
    if (combined.aborted) return
    run.fallback = reason
    notifyAi(true)
  }
  try {
    await inferShared(models, p, picture, combined, first, fallback, service => { resident = service }, task => {
      saved.add(task)
      clearRetry(task)
      // 一张照片只给当前计速的项目记一次，其他项独立通知进度。
      if (task === current) timing.record(rootOf(root))
      aiChanged(true)
    })
    run.failures = 0
  } catch (e) {
    if (combined.aborted) return []
    const code = failureOf(e)
    if (code === 'cancelled' || (!saved.has(current) && !samePhoto(p, models[0]))) return []
    if (code !== 'image') forgetModels()
    run.failures = code === 'protocol' ? run.failures + 1 : 0
    if (!run.fallback && run.failures >= BAD_IN_ROW) fallback('other')
  }
  return models.filter(m => !saved.has(m.task))
}

function hasPendingClip(root: string) {
  const clip = loadFeature('clip')
  const counts = countsForPlan(clip)
  return counts ? counts.some(row => row.root === root && row.pending > 0) : pending(clip, root, '').length > 0
}

async function batch(task: AiTask, signal: AbortSignal, run: Run) {
  const { model, error } = loadFeature(task)
  if (!model || error) return
  badInRow = 0
  let first = true
  // 开启的图库在前。换模型时还要识别已关闭的图库里识别过的照片
  const list = [...switches(task)]
  // 常见的重启没有新照片。与状态接口共用分批统计，避免逐库查空和结尾再次扫库。
  await rootProgress(task, model).prepare()
  check(signal)
  if (hasActiveTask(libraryWork)) return
  for (const [root] of [...list.filter(([, on]) => on), ...list.filter(([, on]) => !on)]) {
    let after = ''
    for (;;) {
      check(signal)
      if (hasActiveTask(libraryWork)) return
      const feature = loadFeature(task)
      const remaining = countsForPlan(feature)
      if (remaining && !remaining.some(row => row.root === root && row.pending)) break
      const ids = pending(feature, root, after)
      if (!ids.length) break
      if (!after) {
        if (await isAway(root)) break
        check(signal)
        running = { task, root: rootOf(root) }
        notifyAi(true)
      }
      after = ids[ids.length - 1]
      const fast = batchState()?.mode === 'fast'
      if (hasActiveTask(libraryWork)) return
      const page = preparePage(ids, id => plannedPhoto(model, id), signal, () => hasActiveTask(libraryWork))
      for await (const item of page) {
        if (hasActiveTask(libraryWork)) return
        if (!item) continue
        const { p, picture } = item
        const retry = await background(signal, async () => {
          if (hasActiveTask(libraryWork)) return
          if (fast && !run.fallback && linkStatus().gpuResidency && picture && samePhoto(p, model)) {
            const models = [model]
            for (const other of order) {
              if (other === task || !queued.has(other)) continue
              const next = loadFeature(other).model
              if (next && samePhoto(p, next)) models.push(next)
            }
            return sharePhoto(models, p, picture, root, first, run)
          }
          if (resident && (!fast || run.fallback)) await releaseResident()
          await infer(task, model, p, picture, root, signal, first)
        })
        // 只补当前照片仍缺的项。每次重试前重新让交互先走，模型或文件变化后不写旧结果。
        for (const next of retry ?? []) {
          check(signal)
          if (hasActiveTask(libraryWork)) return
          await background(signal, async () => {
            if (hasActiveTask(libraryWork) || !samePhoto(p, next)) return
            if (run.fallback && resident) await releaseResident()
            if (next === model) return infer(task, model, p, picture, root, signal, first)
            if (!queued.has(next.task)) return
            const other = loadFeature(next.task).model
            if (!other || modelKey(other) !== modelKey(next)) return
            try {
              await inferPhoto(next.task, next, p, AbortSignal.any([signal, signalFor(next.task)]), { prepared: picture })
              clearRetry(next.task)
              aiChanged(true)
            } catch {
              // 仍未成功的配套项目留在自己的队列中处理，不能把错误记到当前项。
              check(signal)
            }
          })
        }
        if (hasActiveTask(libraryWork)) return
        first = false
        if (away.has(root)) break
      }
      check(signal)
      if (away.has(root)) break
    }
    if (after) {
      check(signal)
      publish(task)
      // 加速模式的人物、文本主项也可能写入搜图结果。只在本库交完后通知一次。
      if (!away.has(root) && !hasActiveTask(libraryWork) && (task === 'clip' || !hasPendingClip(root))) {
        broadcastEvent({ type: 'ai-changed', progressOnly: true, completedRoot: rootOf(root) })
        await yieldTurn()
        check(signal)
        if (hasActiveTask(libraryWork)) return
      }
    }
  }
  check(signal)
  // 最后一张写入后再次查询当前范围。新增、删除、移动都可能和上述 await 交错。
  const f = loadFeature(task)
  const rows = countsForPlan(f)
  const c = rows ? rows.reduce((sum, r) => ({
    pending: sum.pending + r.pending, analysed: sum.analysed + r.analysed, failed: sum.failed + r.failed,
  }), { pending: 0, analysed: 0, failed: 0 }) : count(f)
  if (c.pending) {
    if (rows ? rows.some(r => !away.has(r.root) && r.pending)
      : libraryRoots().some(root => !away.has(root) && pending(f, root, '').length)) schedule(task)
    return
  }
  const plugin = moduleOf(task)
  if (!c.analysed || (c.failed && losesPrevious(f))) return
  getDB().transaction(() => {
    plugin?.activate?.(model)
    if (!switching(f)) return
    // 旧的派生结果不再进入查询，不触碰插件的人工整理数据。
    saveFeature({ ...f, active: model })
    dropUnselected({ ...f, active: model })
  })()
  if (switching(f)) {
    stop(`use:${task}`)
    aiChanged()
  }
}

function clearRetry(task: AiTask) {
  clearTimeout(retries.get(task)?.timer)
  retries.delete(task)
  stuck = { id: '', times: 0 }
  badInRow = 0
}

async function infer(task: AiTask, model: AiModel, p: Photo, picture: AiPicture | null, root: string, signal: AbortSignal, first: boolean) {
  const { id } = p
  try {
    await inferPhoto(task, model, p, signal, { prepared: picture, first })
    timing.record(rootOf(root))
    clearRetry(task)
  } catch (e) {
    check(signal)
    const code = failureOf(e)
    if (code === 'cancelled' || (code === 'image' && await isAway(root))) return
    // 连接中断不是照片损坏。整批停止，保留该张为待处理，继续时无需把成功项重跑一遍。
    check(signal)
    if (!samePhoto(p, model)) return
    // 服务还连着，却总在同一张上超时或断开，就当作这张的问题，不让它挡住后面的
    if ((code === 'timeout' || code === 'offline') && linkStatus().connected) stuck = { id, times: stuck.id === id ? stuck.times + 1 : 1 }
    const skip = stuck.id === id && stuck.times >= STUCK_TIMES
    // 核对服务时就不对，是服务的问题，与照片无关，等重新连上
    const bad = code === 'protocol' && linkStatus().connected
    if (code === 'image' || bad || skip) {
      writeResult(model, p, null, code)
      timing.record(rootOf(root))
    }
    if (bad && ++badInRow < BAD_IN_ROW) return aiChanged(true)
    if (code === 'protocol' && !bad) throw new AiError('offline')
    if (code !== 'image' && !skip) throw e
  }
  aiChanged(true)
}
const failureOf = (error: unknown): AiFailure => error instanceof AiError ? error.code : 'storage'

async function drain() {
  if (activeRun || suspended || !queued.size) return
  const run: Run = { failures: 0 }
  activeRun = run
  try {
    await drainQueue(run)
  } finally {
    activeRun = undefined
    releaseWhenIdle()
    if (run.fallback) notifyAi(true)
  }
}

async function drainQueue(run: Run) {
  for (;;) {
    const task = order.find(t => queued.has(t))
    if (!task || suspended || hasActiveTask(libraryWork)) return
    queued.delete(task)
    running = { task, root: null }
    timing = new RecognitionTiming()
    const signal = signalFor(task)
    try {
      setBackgroundRecognition(task)
      await batch(task, signal, run)
    } catch (e) {
      if (!signal.aborted && !suspended) {
        const code = failureOf(e)
        try { getDB().prepare('UPDATE ai_features SET error=? WHERE task=?').run(code, task) } catch { /* 存储不可写时停止，不记录服务或照片原文 */ }
        if (waiting.includes(code)) retryLater(task)
        // 不等下一次检测，马上弄清服务还在不在
        if (code === 'offline' || code === 'timeout') void refreshLink().catch(() => {})
      }
    } finally {
      running = undefined
      setBackgroundRecognition(undefined)
      if (!suspended) {
        // 中途停下时，已经识别好的人物也要能看到
        try { publish(task) } catch { /* 下次识别时再换上 */ }
        watchAway()
      }
      notifyAi(true, task === 'clip' && !signal.aborted && !suspended && !hasActiveTask(libraryWork) && !queued.has(task))
    }
  }
}

/** fresh：刚连上服务，或有了能用的模型 */
export function resumeAi(fresh = false) {
  if (deferred || suspended) return
  if (fresh) {
    getDB().prepare('UPDATE ai_features SET error=NULL WHERE error IN (SELECT value FROM json_each(?))').run(JSON.stringify(waiting))
    for (const task of aiTasks) publish(task)
  }
  // 重置数据库以后也要重新选上模型
  for (const task of aiTasks) adopt(task)
  for (const task of order) schedule(task)
}
onLinkChange(fresh => {
  if (suspended) return
  resumeAi(fresh)
  aiChanged()
})
let deferred = false
let offLink: (() => void) | undefined
export function startAi() {
  if (!deferred) return
  deferred = false
  offLink = watchLink()
  // 直接进入图库或设置时，服务可能已经连上。
  if (linkStatus().connected) resumeAi(true)
}

/** 启动即订阅，首屏之后再连接服务。 */
export function watchAi(defer = false) {
  deferred = defer
  if (!defer) offLink = watchLink()
  function refresh() {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      if (!suspended) { resumeAi(); releaseWhenIdle(); aiChanged() }
    }, 300)
    refreshTimer.unref()
  }
  const offTasks = onTaskChange(task => {
    if (suspended || !libraryWork.includes(task.kind)) return
    if (task.status === 'queued') {
      // 普通让路不终止在途请求。显式暂停、换模型仍走 halt。
      queued.clear()
    } else if (task.finishedAt && !hasActiveTask(libraryWork)) {
      // 正常结束、取消和失败都要恢复。手动暂停仍由 schedule 把关。
      refresh()
    }
  })
  const offEvents = onAppEvent(event => {
    if (suspended || !['photos-changed', 'trash-changed', 'libraries-changed'].includes(event.type)) return
    if (event.type === 'photos-changed' && event.invalidated) {
      for (const task of aiTasks) halt(task)
    }
    refresh()
  })
  return () => { offLink?.(); offLink = undefined; offTasks(); offEvents() }
}
export function suspendAi() {
  suspended = true
  clearTimeout(refreshTimer)
  refreshTimer = undefined
  stopRetries()
  clearTimeout(awayTimer)
  awayTimer = undefined
  clearTimeout(progressTimer)
  progressTimer = undefined
  queued.clear()
  for (const task of aiTasks) { stop(task); stop(`use:${task}`) }
  return () => { suspended = false }
}
/** 换了识别服务的连接 */
export async function connectionChanged() {
  forgetModels()
  for (const task of aiTasks) { stop(task); stop(`use:${task}`) }
  await relink()
  resumeAi(linkStatus().connected)
  aiChanged()
}
/** 人物识别换用别的服务时，停下或接着用这里的 */
export function providerChanged(task: AiTask) {
  halt(task)
  adopt(task)
  schedule(task)
  aiChanged()
}

// ---------- 单张 ----------

function photoId(id: string) {
  assertAiAvailable()
  if (!id || typeof id !== 'string') throw new ApiError(400, '照片编号无效')
  return id
}
function readVector(id: string) {
  for (const row of vectors(photoId(id))) return row.vector
  return null
}
const readText = (id: string) => ocrOf(photoId(id))

/** 在大图里单独识别一张的文字，和图库的开关、暂停无关。用正在提供结果的模型，换模型期间也一样 */
function oneText(id: string, persist: boolean) {
  const signal = signalFor('use:ocr')
  return serial(signal, async () => {
    const { active: model } = loadFeature('ocr')
    if (!model) throw new AiError('model')
    const p = photo(id)
    if (!p) throw new ApiError(404, '照片不存在或已移入垃圾桶')
    if (persist && hasResult(model, id, true)) return
    try {
      const result = await inferPhoto('ocr', model, p, signal, { persist })
      if (persist) aiChanged()
      return result
    } catch (e) {
      check(signal)
      const code = failureOf(e)
      if (persist && (code === 'image' || code === 'protocol') && samePhoto(p)) {
        writeResult(model, p, null, code)
        aiChanged()
      }
      throw e
    }
  })
}

// 每个模型的典型显存占用（GB），为系统和其他程序预留 1.5 GB。
const memory: Record<string, number> = {
  buffalo_l: 1.3, 'embeddinggemma-2-70-fp16': 2, 'embeddinggemma-2-70-q8': 1.5,
  'siglip2-b16-224-fp16': 0.9, 'PP-OCRv6_medium': 1.2, 'PP-OCRv6_small': 0.8, 'PP-OCRv5_server': 1.9,
}
function batchState(features?: AiFeature[]) {
  const { connected, gpuResidency, gpuMemoryGb } = linkStatus()
  if (!connected || !gpuResidency) return null
  const sizes = order.flatMap(task => {
    // 读取状态时复用各图库保存的开关，不能用受模型可用性影响的 enabled。
    const feature = features?.find(f => f.task === task)
    if (feature ? feature.provider === 'mt' || !feature.libraries.some(l => l.saved)
      : external(task) || ![...switches(task).values()].some(Boolean)) return []
    const { model, chosen } = loadFeature(task)
    const selected = chosen ?? model
    return selected ? [memory[selected.modelName] ?? 2] : []
  })
  const total = sizes.reduce((a, b) => a + b, 0)
  const recommended: BatchMode = total + 1.5 <= (gpuMemoryGb ?? 0) ? 'fast' : 'saver'
  const saved = getSetting('aiBatchMode')
  const mode: BatchMode = saved === 'fast' || saved === 'saver' ? saved : recommended
  const fallbackReason = activeRun?.fallback
  return { mode, recommended, vramGb: mode === 'fast' ? total : Math.max(0, ...sizes),
    fallback: !!fallbackReason, fallbackReason }
}

/** 人物窗口只合计已开启图库，进度和状态优先级与人物接口共用。 */
export function peopleProgress(feature: AiFeature) {
  const on = feature.libraries.filter(l => l.enabled)
  const sum = (key: 'total' | 'analysed' | 'failed') => on.reduce((n, l) => n + l[key], 0)
  const has = (state: AiFeature['libraries'][number]['state']) => on.some(l => l.state === state)
  const status = has('running') ? 'running' : has('queued') ? 'queued' : has('paused') ? 'paused' : has('waiting') ? 'waiting' : 'idle'
  return {
    enabled: on.length > 0, ready: feature.ready, status, error: feature.error?.message ?? null,
    total: sum('total'), analysed: sum('analysed'), failed: sum('failed'),
  } as const
}

/** 人物窗口只需要这一项，沿用图库页的开关和计数。 */
export function recognitionFeature(task: AiTask) {
  assertAiAvailable()
  return { feature: featureState(task, libraryRoots()), paused: isPaused(), connected: linkStatus().connected }
}

export const aiLibrary: AiLibrary = {
  state() {
    assertAiAvailable()
    const { connected, connecting, failure: code } = linkStatus()
    // 三项共用本次读取的图库列表，下次读取仍能看到新增或移除的图库。
    const roots = libraryRoots()
    const features = order.map(task => featureState(task, roots))
    const connection = connectionStatus()
    const waiting = deferred && connection.configured && !connected && !code
    return { ...connection, connected, connecting: connecting || waiting, failure: code && failure(code), paused: isPaused(),
      people: peopleProgress(features.find(f => f.task === 'facial-recognition')!),
      batch: batchState(features), preparation: getAiPreparation(), running: runningNow(features), features }
  },
  setBatch(mode) {
    assertAiAvailable()
    if (mode !== 'saver' && mode !== 'fast') throw new ApiError(400, '识别操作无效')
    setSetting('aiBatchMode', mode)
    if (activeRun) {
      activeRun.fallback = undefined
      activeRun.failures = 0
    }
    for (const task of order) halt(task)
    resumeAi()
    aiChanged()
  },
  setPreparation(photos) {
    assertAiAvailable()
    setAiPreparation(photos)
    aiChanged()
  },
  setSwitch(input, roots, enabled) {
    const task = taskOf(input)
    assertAiAvailable()
    if (typeof enabled !== 'boolean') throw new ApiError(400, '识别操作无效')
    const keys = rootsOf(roots)
    switches(task)
    apply(task, () => {
      saveSwitches(task, keys, enabled)
      if (enabled) saveFeature({ ...loadFeature(task), error: null })
    })
    if (external(task)) moduleOf(task)?.externalAction?.('switch')
  },
  setPaused(paused) {
    assertAiAvailable()
    if (typeof paused !== 'boolean') throw new ApiError(400, '识别操作无效')
    savePaused(paused)
    for (const task of aiTasks) {
      if (paused) { halt(task); publish(task) }
      if (external(task)) moduleOf(task)?.externalAction?.(paused ? 'pause' : 'resume')
    }
    if (!paused) {
      getDB().exec('UPDATE ai_features SET error=NULL')
      for (const task of order) schedule(task)
    }
    aiChanged()
  },
  chooseModel(input, { modelName, revision }) {
    const task = taskOf(input)
    assertAiAvailable()
    if (external(task)) throw new ApiError(409, '人物识别正在用 MT Photos AI')
    const option = modelOptions(task).find(o => sameModel(o, { modelName, revision }))
    if (!option) throw new AiError('model')
    const f = { ...loadFeature(task), chosen: { modelName, revision }, error: null }
    const ready = runnable(task).find(m => sameModel(m, option))
    // 还没下载的先记下，原来的模型接着用。换到一半又改主意，也回到原来的
    if (f.active && sameModel(f.active, option)) f.model = f.active
    else if (ready) useModel(f, ready)
    else f.model = f.active ?? f.model
    forgetModels()
    apply(task, () => { saveFeature(f); dropUnselected(f) })
  },
  retry(input, roots) {
    const task = taskOf(input)
    const keys = roots === undefined ? libraryRoots() : rootsOf(roots)
    apply(task, () => {
      const f = { ...loadFeature(task), error: null }
      saveFeature(f)
      invalidate(f, keys, true)
    })
    if (external(task)) moduleOf(task)?.externalAction?.('retry')
  },
  clear(input, roots) {
    const task = taskOf(input)
    const keys = rootsOf(roots)
    switches(task)
    assertAiAvailable()
    const remote = external(task)
    const plugin = moduleOf(task)
    if (remote) plugin?.externalAction?.('pause')
    const db = getDB()
    db.transaction(() => saveSwitches(task, keys, false))()
    halt(task)
    const ids = photosIn(keys)
    const rows = remote ? [] : resultRows(task, ids)
    const clearModule = plugin?.prepareClear?.(ids) ?? plugin?.clear
    const checkDatabase = () => {
      if (db !== getDB()) throw new AiError('cancelled')
    }
    async function erase() {
      await batches(rows, part => {
        checkDatabase()
        removeResultRows(task, part)
      }, 96)
      if (clearModule) await batches(ids, part => {
        checkDatabase()
        clearModule(part)
      }, 96)
    }
    return erase().finally(() => {
      if (db !== getDB()) return
      if (task === 'facial-recognition') broadcastEvent({ type: 'people-changed' })
      if (remote) plugin?.externalAction?.('switch')
      schedule(task)
      if (task === 'clip') broadcastEvent({ type: 'ai-changed' })
      else aiChanged()
    })
  },
  rebuildFaces() {
    const task = 'facial-recognition'
    const f = loadFeature(task)
    const roots = enabledRoots(task)
    if (!f.model || !roots.length) throw new ApiError(409, '请先开启人物识别')
    apply(task, () => {
      saveFeature({ ...f, error: null })
      invalidate(f, roots, false)
    })
  },
  activeModel(task) { assertAiAvailable(); return loadFeature(taskOf(task)).active },
  *vectors() { assertAiAvailable(); yield* vectors() },
  vector: readVector,
  encodeText(text, signal) {
    assertAiAvailable()
    if (typeof text !== 'string' || !text.trim() || text.length > 8192) throw new ApiError(400, '搜索文字无效')
    return encode(text, signal)
  },
  encodeImage(bytes, signal) {
    assertAiAvailable()
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw new AiError('image')
    return encode(bytes, signal)
  },
  ocr: readText,
  async extractText(id) {
    const cached = readText(id)
    if (cached) return cached
    const result = await oneText(id, false)
    if (!result) throw new AiError('cancelled')
    return result
  },
  async ensureOcr(id) {
    const cached = readText(id)
    if (cached) return cached
    await oneText(id, true)
    const result = readText(id)
    if (!result) throw new AiError('cancelled')
    return result
  },
  ocrFailure(id) {
    assertAiAvailable()
    const q = selection('ocr', loadFeature('ocr').active)
    const error = getDB().prepare(`SELECT r.error ${q.sql} AND p.id=? AND r.error<>'cleared'`).pluck().get(...q.params, id)
    return error as AiFailure ?? null
  },
  clearOcr(id) {
    const p = photo(photoId(id))
    if (!p) throw new ApiError(404, '照片不存在')
    const f = loadFeature('ocr')
    getDB().transaction(() => {
      getDB().prepare("DELETE FROM ai_results WHERE task='ocr' AND photoId=?").run(id)
      for (const m of [f.active, f.model]) if (m) markCleared(m, p)
      moduleOf('ocr')?.clear?.([id])
    })()
    aiChanged()
  },
}
