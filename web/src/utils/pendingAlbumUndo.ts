/**
 * 撤销收入相册：相册墙要在合适的时候播“收缩 + 淡出，周围补位”的动画（和 pendingAlbumCreate 的新建动画相反）。
 *
 * 撤销要先删掉刚建的相册，而服务端的变更通知可能抢在删除接口返回之前就让相册墙重新读取，
 * 卡片会瞬间消失。所以撤销分两步通知：
 * - begin：马上要删了，相册墙先把这几本相册留在版面里，不因为中途的重新读取而消失；
 * - done：已经删掉了，相册墙播放消失动画并补位；fail：没删成，相册墙放开它们，按服务端的结果重新读取。
 */
export type AlbumUndoEvent = { type: 'begin' | 'done' | 'fail'; ids: number[] }

const listeners = new Set<(e: AlbumUndoEvent) => void>()

export function notifyAlbumUndo(type: AlbumUndoEvent['type'], ids: number[]) {
  const e = { type, ids }
  listeners.forEach((fn) => fn(e))
}

/** 相册墙订阅。返回取消函数 */
export function watchAlbumUndo(fn: (e: AlbumUndoEvent) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
