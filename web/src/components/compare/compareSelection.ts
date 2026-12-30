import type { PairIds } from '../../utils/compareApi'

/** 只按用户实际点击的顺序选择，第三张不能顶替已选照片。 */
export function selectPhoto(selected: string[], id: string, members: string[], blocked: (a: string, b: string) => boolean): string[] {
  if (!members.includes(id)) return selected
  if (selected.includes(id)) return selected.filter((item) => item !== id)
  if (selected.length === 2 || (selected.length && blocked(selected[0], id))) return selected
  return [...selected, id]
}

/** 进组时先放哪两张：从 lead 开始，跳过已忽略的照片对。全部忽略过时没有 */
export function firstPair(members: string[], blocked: (a: string, b: string) => boolean, lead = members[0]): PairIds | null {
  const order = [lead, ...members.filter((id) => id !== lead)]
  for (const a of order) for (const b of order) if (a !== b && !blocked(a, b)) return [a, b]
  return null
}

export function replaceSide(ids: PairIds, side: 0 | 1, id: string): PairIds {
  return side === 0 ? [id, ids[1]] : [ids[0], id]
}
