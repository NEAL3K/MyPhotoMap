/**
 * 新建了相册：相册墙要在合适的时候播“让位 + 相纸落下”的动画（和 pendingAlbumDelete 对称）。
 *
 * 相册可以在很多地方新建（画廊 / 查看器的相册选择器、建议收入、合并、拆分到新相册、命令行……），
 * 创建的接口调用成功后在这里登记新相册的 id；相册墙挂载时取走，只对登记过的相册播放，
 * 这样“过了很久再回到相册墙”不会把以前建的相册当成新的。
 * 相册墙已经在眼前时，登记会立即通知它重新读取（比服务端的变更通知更稳），它读到的新相册同样会播放。
 */
const marked = new Set<number>()
const listeners = new Set<() => void>()

/** 登记新建的相册；相册墙在场时顺便通知它马上刷新 */
export function markAlbumCreated(...ids: number[]) {
  for (const id of ids) marked.add(id)
  listeners.forEach((fn) => fn())
}

/** 取走全部登记（取走即清空） */
export function takeCreated(): number[] {
  const ids = [...marked]
  marked.clear()
  return ids
}

/** 相册墙订阅：有新登记时回调。返回取消函数 */
export function watchCreated(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
