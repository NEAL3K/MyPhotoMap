import { ui } from '../../composables/uiText'
import type { CacheKind } from './libraryCachePlan'
import type { LibraryMaintSummary } from './types'

/**
 * 缓存操作「进行中」的记录：从点下去开始，到操作之后的新统计读到为止。
 * 张数由服务器后台统计，操作返回或任务结束时界面手里还是旧数，这段时间各处只显示进行中，不显示旧数。
 *
 * 一条记录的经过：beginOps（点下去）→ attachTask（补齐 / 重新生成拿到任务）→ 任务结束 followTasks，
 * 或删除请求返回 doneOps → 记下结束时间 after → releaseFresh 读到晚于它开始的统计后撤掉。
 */

export type PendingOp = {
  libKey: string
  kind: CacheKind
  action: 'build' | 'delete'
  taskId: string | null
  queued: boolean
  /** 操作结束的时间（服务器时间）；null 表示还没结束 */
  after: string | null
  /** 本机开始等新统计的时刻，超时用 */
  waitingSince: number
}
export type PendingOps = Record<string, PendingOp>

/** 等新统计最多这么久：服务器连不上、统计一直失败时也要能结束 */
export const SETTLE_TIMEOUT_MS = 30_000

type TaskLike = { id: string; kind: string; target: string | null; status: string; finishedAt: string | null }

const CACHE_TASK_KINDS: string[] = ['thumb', 'mini-thumb', 'thumbhash', 'heic', 'preview'] satisfies CacheKind[]
const opId = (libKey: string, kind: CacheKind) => `${libKey}|${kind}`

export function beginOps(p: PendingOps, libKeys: string[], kind: CacheKind, action: PendingOp['action']): PendingOps {
  const next = { ...p }
  for (const libKey of libKeys) {
    next[opId(libKey, kind)] = { libKey, kind, action, taskId: null, queued: false, after: null, waitingSince: 0 }
  }
  return next
}

export function attachTask(p: PendingOps, libKey: string, kind: CacheKind, taskId: string): PendingOps {
  const id = opId(libKey, kind)
  return p[id] ? { ...p, [id]: { ...p[id], taskId } } : p
}

/** 删除请求返回了（或任务结束了）：从 after 之后开始的统计才算新的 */
export function doneOps(p: PendingOps, libKeys: string[], kind: CacheKind, after: string, now: number): PendingOps {
  const next = { ...p }
  for (const libKey of libKeys) {
    const id = opId(libKey, kind)
    if (next[id]) next[id] = { ...next[id], after, waitingSince: now }
  }
  return next
}

/** 请求失败，什么都没开始：直接撤掉 */
export function dropOps(p: PendingOps, libKeys: string[], kind: CacheKind): PendingOps {
  const next = { ...p }
  for (const libKey of libKeys) delete next[opId(libKey, kind)]
  return next
}

/** 跟着任务列表走：进行中的缓存任务（不管在哪里发起）都记上，结束的记下结束时间 */
export function followTasks(
  p: PendingOps,
  tasks: TaskLike[],
  keyOfRoot: (root: string | null) => string,
  nowIso: string,
  now: number,
): PendingOps {
  const next = { ...p }
  const active = new Set<string>()
  for (const t of tasks) {
    if (!CACHE_TASK_KINDS.includes(t.kind) || (t.status !== 'queued' && t.status !== 'running')) continue
    const kind = t.kind as CacheKind
    const libKey = keyOfRoot(t.target)
    const id = opId(libKey, kind)
    active.add(id)
    next[id] = { libKey, kind, action: 'build', taskId: t.id, queued: t.status === 'queued', after: null, waitingSince: 0 }
  }
  for (const [id, op] of Object.entries(next)) {
    if (active.has(id) || op.taskId === null || op.after !== null) continue
    // 列表里找不到了（服务器重启、任务被挤出最近列表）按现在结束算
    const after = tasks.find((t) => t.id === op.taskId)?.finishedAt ?? nowIso
    next[id] = { ...op, queued: false, after, waitingSince: now }
  }
  return next
}

/** freshAt：界面手里张数和大小两份统计中较早那份的开始时间 */
export function releaseFresh(p: PendingOps, freshAt: string | null, now: number): PendingOps {
  const entries = Object.entries(p)
  const kept = entries.filter(
    ([, op]) => op.after === null || ((freshAt === null || freshAt < op.after) && now - op.waitingSince < SETTLE_TIMEOUT_MS),
  )
  return kept.length === entries.length ? p : Object.fromEntries(kept)
}

export const busyLabel = (op: PendingOp) => (op.queued ? ui('排队中') : op.action === 'delete' ? ui('清理中') : ui('生成中'))

/** 把进行中的项标到图库汇总上：libraryCachePlan 遇到 busy 不给张数、大小和可做的操作 */
export function withBusy(summaries: Record<string, LibraryMaintSummary>, p: PendingOps): Record<string, LibraryMaintSummary> {
  const ops = Object.values(p)
  if (!ops.length) return summaries
  const out = { ...summaries }
  for (const op of ops) {
    const s = out[op.libKey]
    if (s) out[op.libKey] = { ...s, busy: { ...s.busy, [op.kind]: busyLabel(op) } }
  }
  return out
}
