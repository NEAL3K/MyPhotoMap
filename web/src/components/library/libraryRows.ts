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
