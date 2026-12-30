import type { PairIds } from '../../utils/compareApi'

/** 只按用户实际点击的顺序选择，第三张不能顶替已选照片。 */
export function selectPhoto(selected: string[], id: string, members: string[], blocked: (a: string, b: string) => boolean): string[] {
  if (!members.includes(id)) return selected
  if (selected.includes(id)) return selected.filter((item) => item !== id)
  if (selected.length === 2 || (selected.length && blocked(selected[0], id))) return selected
  return [...selected, id]
}

export function replaceSide(ids: PairIds, side: 0 | 1, id: string): PairIds {
  return side === 0 ? [id, ids[1]] : [ids[0], id]
}
