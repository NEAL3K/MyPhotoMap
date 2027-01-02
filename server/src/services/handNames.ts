import { latitudeMargin } from '../utils/gcj02'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { assertCoords } from './favoritePlaces'
import { HAND_NAME_SQL } from './placeName'

/**
 * 主人手动写过的地名，选地名时列出来：这一组照片用的，加上周围的照片用的。
 * 直接从照片现在用的名字里查，不另存一份，所以没有照片再用的名字自然不出现
 */

const NEARBY = 300 // 米

export type HandName = { name: string; lat: number; lng: number; city: string | null; country: string | null; groupId: number | null }
type Point = { lat: number; lng: number }
export type HandNameScope = { groupId: number | null; at: Point[] }

export function readHandNameScope(query: { group?: unknown; at?: unknown }): HandNameScope {
  if (query.group !== undefined) {
    const groupId = Number(query.group)
    const g = getDB().prepare('SELECT lat, lng FROM place_groups WHERE id = ?').get(groupId) as Point | undefined
    if (!g) throw new ApiError(404, '地点组不存在')
    return { groupId, at: [g] }
  }
  const at = String(query.at ?? '').split(';').map((s) => {
    const [lat, lng] = s.split(',').map((x) => (x.trim() ? Number(x) : NaN))
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new ApiError(400, '坐标不正确')
    assertCoords(lat, lng)
    return { lat, lng }
  })
  if (at.length > 10) throw new ApiError(400, '坐标不能超过 10 个')
  return { groupId: null, at }
}

/** 用得多的在前，一样多时近的在前；坐标取离得最近的那张照片 */
export function handNames({ groupId, at }: HandNameScope): HandName[] {
  type Row = HandName & { id: string; d: number }
  // 先用经纬度范围筛一遍，剩下的才算距离
  const stmt = getDB().prepare(`SELECT * FROM (
      SELECT p.id, ${HAND_NAME_SQL('p')} AS name, p.geoLat AS lat, p.geoLng AS lng, p.city, p.country, p.placeGroupId AS groupId, dist_m(@lat, @lng, p.geoLat, p.geoLng) AS d
      FROM photos p LEFT JOIN place_groups g ON g.id = p.placeGroupId
      WHERE (p.geoLat BETWEEN @lat - @dLat AND @lat + @dLat AND (@dLng >= 180 OR ABS(p.geoLng - @lng) <= @dLng OR ABS(p.geoLng - @lng) >= 360 - @dLng))
         OR p.placeGroupId = @groupId
    ) WHERE name IS NOT NULL AND (d <= ${NEARBY} OR groupId = @groupId)`)
  const found = new Map<string, { best: Row; ids: Set<string> }>()
  for (const { lat, lng } of at) {
    const dLat = latitudeMargin(NEARBY)
    const dLng = dLat / Math.max(Math.cos((lat * Math.PI) / 180), 1e-6)
    for (const r of stmt.all({ lat, lng, dLat, dLng, groupId }) as Row[]) {
      const old = found.get(r.name)
      if (!old) found.set(r.name, { best: r, ids: new Set([r.id]) })
      else {
        old.ids.add(r.id)
        if (r.d < old.best.d) old.best = r
      }
    }
  }
  return [...found.values()]
    .sort((a, b) => b.ids.size - a.ids.size || a.best.d - b.best.d || (a.best.name < b.best.name ? -1 : 1))
    .map(({ best: { name, lat, lng, city, country, groupId } }) => ({ name, lat, lng, city, country, groupId }))
}
