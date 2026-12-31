import type { PairIds } from '../../utils/compareApi'

/** 进组时先放哪两张：从 lead 开始，跳过已忽略的照片对。全部忽略过时没有 */
export function firstPair(members: string[], blocked: (a: string, b: string) => boolean, lead = members[0]): PairIds | null {
  const order = [lead, ...members.filter((id) => id !== lead)]
  for (const a of order) for (const b of order) if (a !== b && !blocked(a, b)) return [a, b]
  return null
}

export function replaceSide(ids: PairIds, side: 0 | 1, id: string): PairIds {
  return side === 0 ? [id, ids[1]] : [ids[0], id]
}

/** 从当前位置往后找，再从最近的前一张往前找。另一边始终不动。 */
export function nextMember(ids: string[], from: string, skip: (id: string) => boolean) {
  const at = ids.indexOf(from)
  for (let i = at + 1; i < ids.length; i++) if (!skip(ids[i])) return ids[i]
  for (let i = at - 1; i >= 0; i--) if (!skip(ids[i])) return ids[i]
}

/** 已经处理过的仍在小图里，可以点回去恢复。全都在垃圾桶里时也能查看。 */
export function initialPair(ids: string[], inTrash: (id: string) => boolean, first = ids[0]): PairIds {
  const left = inTrash(first) ? nextMember(ids, first, inTrash) ?? first : first
  return [left, nextMember(ids, left, inTrash) ?? nextMember(ids, left, () => false)!]
}
