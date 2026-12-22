import type { LibraryInfo } from './types'

/**
 * 所选图库一共有多少个地点、多少个已有地名、多少个待取地名；跨图库的地点只算一次。
 * 哪些地点跨了哪几个图库由后端分好（/api/libraries 的 placeBuckets，同一组地点在涉及的每个图库里 key 相同），
 * 这里每个 key 只合计一次。节点和卡片共用，不要把各图库的 placeGroups / namedGroups 直接相加。
 */
export function placeTotals(libs: LibraryInfo[]) {
  const seen = new Set<string>()
  let groups = 0
  let pending = 0
  let summed = 0
  for (const l of libs) {
    for (const b of l.placeBuckets) {
      summed += b.groups
      if (seen.has(b.key)) continue
      seen.add(b.key)
      groups += b.groups
      pending += b.pending
    }
  }
  /** overlapped：所选图库之间有共有的地点，总数小于各图库之和 */
  return { groups, pending, named: groups - pending, overlapped: summed > groups }
}
