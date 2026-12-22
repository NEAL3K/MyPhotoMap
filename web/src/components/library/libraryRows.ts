/** 图库侧栏的行什么时候该重读、哪些行是新插进来的。占位行本身和它的位置由后端给（listLibraries） */
import { samePath } from '../../utils/folderPath'

type Row = { root: string | null; pending?: boolean }

/**
 * 手上的列表和正在进行的扫描对不上，需要重读：有扫描中的文件夹还没有行，或占位行对应的扫描已经结束。
 * 占位行不在界面撤掉，等读到的新列表替换它；读取失败时这里一直为真，调用方据此重试
 */
export function listOutOfDate(list: Row[], scanRoots: string[]): boolean {
  return (
    scanRoots.some((root) => !list.some((l) => samePath(l.root, root))) ||
    list.some((l) => l.pending && !scanRoots.some((root) => samePath(l.root, root)))
  )
}

/** 这次读到的列表里，哪些行是因为扫描新插进来的（播插入动画用） */
export function insertedRows<T extends Row>(prev: T[], next: T[], scanRoots: string[]): T[] {
  return next.filter(
    (l) => !prev.some((p) => samePath(p.root, l.root)) && (l.pending || scanRoots.some((root) => samePath(l.root, root))),
  )
}

/*
 * 扫描途中读到过的张数在任务结束后就过期了。结束之后开始的那次读取回来前，行上仍写「正在扫描」，然后一次换成最终张数。
 * 做法：开始读列表时记下当时已经结束的扫描（finishedScanIds），读取成功后把它们算作读过；没读过的在 unreadScans 里
 */

type Task = { id: string; kind: string; target: string | null; status: string }

export function finishedScanIds(tasks: Task[]): string[] {
  return tasks.filter((t) => t.kind === 'scan' && t.status !== 'queued' && t.status !== 'running').map((t) => t.id)
}

export function unreadScans<T extends Task>(tasks: T[], settled: Set<string>): T[] {
  const finished = new Set(finishedScanIds(tasks))
  return tasks.filter((t) => finished.has(t.id) && !settled.has(t.id))
}

/** 连续这么多次读不到列表就不再写「正在扫描」（仍会继续重试） */
const GIVE_UP_AFTER = 3

/** 没有进行中扫描任务的一行，是否还要显示扫描状态；null 表示照常显示张数 */
export function rowScanStatus(l: Row, unread: Task[], failures: number): string | null {
  if (!l.pending && !unread.some((t) => samePath(t.target, l.root))) return null
  if (failures < GIVE_UP_AFTER) return '正在扫描'
  // 占位行没有可退回的张数
  return l.pending ? '读取失败' : null
}

/**
 * 从「添加图库」发起的扫描结束后要不要在窗口顶部说一声。新文件夹里没有照片时列表里不会有它，没有别的地方能看到结果。
 * settled 为假：扫描还没结束，或结束后的列表还没读到，先不下结论。settled 为真时 text 为 null 表示不用提示
 * （列表里有这个图库，结果照常显示在它那里）。finishedText 是 finishText 给出的原文，失败时它没有内容
 */
export function addScanNotice(
  task: Task & { error?: string },
  unread: Task[],
  list: Row[],
  finishedText: string | null,
): { settled: boolean; text: string | null } {
  if (task.status === 'queued' || task.status === 'running' || unread.some((t) => t.id === task.id)) return { settled: false, text: null }
  if (list.some((l) => samePath(l.root, task.target))) return { settled: true, text: null }
  return { settled: true, text: task.status === 'failed' ? `扫描失败：${task.error ?? '未知错误'}` : finishedText }
}
