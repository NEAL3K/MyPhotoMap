/**
 * 画廊选择模式的「全选」。cards = 当前筛选结果里的全部卡片键（一组连拍 / 包围曝光一张卡片），
 * 与折叠状态、是否已挂载无关
 */
export function isAllSelected(cards: ReadonlyMap<string, unknown>, selected: ReadonlySet<string>): boolean {
  if (!cards.size || selected.size < cards.size) return false
  for (const k of cards.keys()) if (!selected.has(k)) return false
  return true
}

/** 按钮点一下之后的已选卡片：已经全选则清空，否则全部选上 */
export function toggleAllSelected(cards: ReadonlyMap<string, unknown>, selected: ReadonlySet<string>): Set<string> {
  return isAllSelected(cards, selected) ? new Set() : new Set(cards.keys())
}

/** 照片变化后重新定位已选卡片：只保留仍在结果里的照片所在的卡片，不再符合的从选中里去掉 */
export function reselect(cards: ReadonlyMap<string, string[]>, pickedIds: readonly string[]): Set<string> {
  const picked = new Set(pickedIds)
  const next = new Set<string>()
  for (const [key, ids] of cards) if (ids.some((id) => picked.has(id))) next.add(key)
  return next
}
