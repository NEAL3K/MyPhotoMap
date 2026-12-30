/** Map 或 Set，只看键 */
type Keys = { readonly size: number; keys(): Iterable<string> }

/** 「全选 / 取消全选」按钮，垃圾桶和地点对话框共用。cards = 能选的全部项的键 */
export function isAllSelected(cards: Keys, selected: ReadonlySet<string>): boolean {
  if (!cards.size || selected.size < cards.size) return false
  for (const k of cards.keys()) if (!selected.has(k)) return false
  return true
}

/** 按钮点一下之后的已选项：已经全选则清空，否则全部选上 */
export function toggleAllSelected(cards: Keys, selected: ReadonlySet<string>): Set<string> {
  return isAllSelected(cards, selected) ? new Set() : new Set(cards.keys())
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

// ---- 画廊 ----
// 勾选记的是照片 id，和当前显示什么无关：换条件、换搜索词以后照样有效。
// 卡片只是操作的单位：一组连拍 / 包围曝光一张卡片，勾它就是勾它在当前结果里的全部成员。

/** 卡片键（封面的照片 id）→ 它代表的照片 id */
type Cards = ReadonlyMap<string, readonly string[]>
type Picked = ReadonlySet<string>
/** 卡片显示在哪里。综合搜索里同一张照片可能在几段里各有一张卡片，part 是所在的段 */
export interface CardSpot { id: string; part?: string }

/** 一组照片勾了多少 */
export function pickState(ids: Iterable<string>, picked: Picked): 'none' | 'some' | 'all' {
  let on = false
  let off = false
  for (const id of ids) {
    if (picked.has(id)) on = true
    else off = true
  }
  return !on ? 'none' : off ? 'some' : 'all'
}

/** 全部成员都勾了的卡片，和只勾了一部分的卡片（换条件后，同一组连拍可能多出没勾的成员） */
export function pickedCards(cards: Cards, picked: Picked) {
  const all = new Set<string>()
  const some = new Set<string>()
  if (picked.size) for (const [key, ids] of cards) {
    const state = pickState(ids, picked)
    if (state === 'all') all.add(key)
    else if (state === 'some') some.add(key)
  }
  return { all, some }
}

/** 勾上或去掉一批照片，其余不变 */
export function setPicked(picked: Picked, ids: Iterable<string>, on: boolean): Set<string> {
  const next = new Set(picked)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** 点一张卡片，或 Shift+点击选一段。order 是显示出来的卡片，起点和终点都按「段 + 照片」找 */
export function pickCard(picked: Picked, cards: Cards, order: readonly CardSpot[], at: CardSpot, anchor: CardSpot | null, shift: boolean): Set<string> {
  const find = (spot: CardSpot) => order.findIndex((s) => s.id === spot.id && s.part === spot.part)
  const from = shift && anchor ? find(anchor) : -1
  const to = from < 0 ? -1 : find(at)
  if (to >= 0) return setPicked(picked, order.slice(Math.min(from, to), Math.max(from, to) + 1).flatMap((s) => cards.get(s.id) ?? []), true)
  const ids = cards.get(at.id) ?? []
  return setPicked(picked, ids, pickState(ids, picked) !== 'all')
}

/** 「全选 / 取消全选」：只动当前显示的照片，结果以外已经勾上的不变 */
export function pickAll(picked: Picked, cards: Cards): Set<string> {
  const ids = [...cards.values()].flat()
  return setPicked(picked, ids, pickState(ids, picked) !== 'all')
}

/** 勾了但不在当前结果里的照片 */
export function outsideResults(picked: Picked, results: Iterable<{ id: string }>): Set<string> {
  const outside = new Set(picked)
  if (outside.size) for (const p of results) outside.delete(p.id)
  return outside
}

/** 照片读完后，去掉图库里已经没有的。都还在则返回原来的 */
export function pickedInLibrary(picked: Picked, library: Iterable<{ id: string }>): Picked {
  const gone = outsideResults(picked, library)
  return gone.size ? setPicked(picked, gone, false) : picked
}
