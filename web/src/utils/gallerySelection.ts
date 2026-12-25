/** Map 或 Set，只看键 */
type Keys = { readonly size: number; keys(): Iterable<string> }

/**
 * 「全选 / 取消全选」按钮，画廊选择模式和地点对话框共用。cards = 能选的全部项的键；
 * 画廊里是当前筛选结果的全部卡片（一组连拍 / 包围曝光一张卡片），与折叠状态、是否已挂载无关
 */
export function isAllSelected(cards: Keys, selected: ReadonlySet<string>): boolean {
  if (!cards.size || selected.size < cards.size) return false
  for (const k of cards.keys()) if (!selected.has(k)) return false
  return true
}

/** 按钮点一下之后的已选卡片：已经全选则清空，否则全部选上 */
export function toggleAllSelected(cards: Keys, selected: ReadonlySet<string>): Set<string> {
  return isAllSelected(cards, selected) ? new Set() : new Set(cards.keys())
}

/** 照片变化后重新定位已选卡片：只保留仍在结果里的照片所在的卡片，不再符合的从选中里去掉 */
export function reselect(cards: ReadonlyMap<string, string[]>, pickedIds: readonly string[]): Set<string> {
  const picked = new Set(pickedIds)
  const next = new Set<string>()
  for (const [key, ids] of cards) if (ids.some((id) => picked.has(id))) next.add(key)
  return next
}

/** 单击切换一张，按住 Shift 则从上次点击的位置连续选择。 */
export function selectCard(selected: ReadonlySet<string>, order: readonly string[], key: string, anchorKey: string | null, shift: boolean) {
  const next = new Set(selected)
  const from = shift && anchorKey ? order.indexOf(anchorKey) : -1
  const to = order.indexOf(key)
  if (from >= 0 && to >= 0) {
    // Shift+点击：把起点与这张之间（含两端）全部选上
    const [a, b] = from <= to ? [from, to] : [to, from]
    for (let i = a; i <= b; i++) next.add(order[i])
  } else if (next.has(key)) {
    next.delete(key)
  } else {
    next.add(key)
  }
  return next
}
