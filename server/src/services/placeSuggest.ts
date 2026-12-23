import { getDB } from '../db'
import { takenMs } from './days'
import { DAY_SQL } from './photoFilter'
import { READY_IMAGE_SQL } from './screenPreview'

/**
 * 给没有地点的照片推荐地点：参考同一天前后拍的、自带 GPS 的照片。
 * 只在请求时计算，不写进数据库：主人确认之前，推荐不是照片的地点，地图、搜索、筛选、相册、统计都看不到它。
 */

export const MAX_SUGGESTIONS = 3
/** 参考照片与这张相差超过这么久就不推荐，正好这么久仍推荐 */
export const MAX_OFFSET = 2 * 3600 * 1000
/** 没有推荐的照片按时间分段：相邻两张隔得比这更久就分开 */
const SPLIT_GAP = 2 * 3600 * 1000

/** 「未标地点」的唯一规则：没有坐标，也没有只写名字 */
export const UNPLACED_SQL = (a = 'p') => `(${a}.geoLat IS NULL AND NULLIF(${a}.locationName, '') IS NULL)`

export type PlaceSuggestion = {
  /** 参考的那张照片 */
  photoId: string
  groupId: number | null
  name: string | null // 还没有取到地名为 null
  country: string | null
  city: string | null
  lat: number
  lng: number
  /** 参考照片比这张早（负）或晚（正）多少毫秒 */
  offsetMs: number
}

type Row = {
  id: string
  day: string | null
  dateTaken: string | null
  tzOffset: string | null
  serial: string | null
  make: string | null
  model: string | null
  thumbnailUrl: string | null
}
type Ref = Row & { name: string | null; country: string | null; city: string | null; lat: number; lng: number; groupId: number | null }

const ROW_SQL = `p.id, ${DAY_SQL()} AS day, p.dateTaken, p.tzOffset, p.thumbnailUrl, p.bodySerial AS serial,
  CASE WHEN json_valid(p.exif) THEN json_extract(p.exif, '$.Make') END AS make,
  CASE WHEN json_valid(p.exif) THEN json_extract(p.exif, '$.Model') END AS model`

// 只看照片自带的 GPS（latitude / longitude），不看手动填的；时间取自文件修改时间的不可信，两边都不参与
const refs = (day?: string) =>
  getDB()
    .prepare(
      `SELECT ${ROW_SQL}, p.locationName AS name, p.country, p.city, p.latitude AS lat, p.longitude AS lng, p.placeGroupId AS groupId
       FROM photos p WHERE p.latitude IS NOT NULL AND p.longitude IS NOT NULL AND p.dateTaken IS NOT NULL AND COALESCE(p.timeFromFile, 0) = 0
       ${day ? `AND ${DAY_SQL()} = ?` : ''}`,
    )
    .all(...(day ? [day] : [])) as Ref[]

function sameCamera(a: Row, b: Row): boolean {
  if (a.serial && b.serial) return a.serial === b.serial
  return !!a.model && a.model === b.model && a.make === b.make
}

/**
 * 参考照片比这张早或晚多少。同一台相机直接比它记录的钟点：时区有时是推断的，两张推断得不一样会差出几小时。
 * 有一张不知道时区也只能比钟点。其余按真实时刻
 */
function offsetOf(p: Row, ref: Row): number | null {
  const wall = sameCamera(p, ref) || !p.tzOffset || !ref.tzOffset
  const a = takenMs(p.dateTaken, wall ? '+00:00' : p.tzOffset)
  const b = takenMs(ref.dateTaken, wall ? '+00:00' : ref.tzOffset)
  return a == null || b == null ? null : b - a
}

/** 同名的算同一个地点；没有地名的按地点组分 */
const keyOf = (s: { name: string | null; groupId: number | null; photoId: string }) => (s.name ? `n:${s.name}` : s.groupId != null ? `g:${s.groupId}` : `p:${s.photoId}`)

const byTime = (a: PlaceSuggestion, b: PlaceSuggestion) => Math.abs(a.offsetMs) - Math.abs(b.offsetMs) || a.offsetMs - b.offsetMs || (a.photoId < b.photoId ? -1 : 1)

/** 每个不同地点取时间最近的一张，近的在前 */
function merge(list: Iterable<PlaceSuggestion>): PlaceSuggestion[] {
  const best = new Map<string, PlaceSuggestion>()
  for (const s of list) {
    const key = keyOf(s)
    const old = best.get(key)
    if (!old || byTime(s, old) < 0) best.set(key, s)
  }
  return [...best.values()].sort(byTime)
}

function suggestFor(p: Row, dayRefs: Ref[]): PlaceSuggestion[] {
  const all: PlaceSuggestion[] = []
  for (const r of dayRefs) {
    const offsetMs = offsetOf(p, r)
    if (offsetMs != null && Math.abs(offsetMs) <= MAX_OFFSET) all.push({ photoId: r.id, groupId: r.groupId, name: r.name || null, country: r.country, city: r.city, lat: r.lat, lng: r.lng, offsetMs })
  }
  return merge(all)
}

/** 一张照片的推荐：前后 2 小时内，按时间远近最多 3 个。自带 GPS 的照片没有推荐 */
export function suggestPlaces(photoId: string): PlaceSuggestion[] {
  const p = getDB()
    .prepare(`SELECT ${ROW_SQL} FROM photos p WHERE p.id = ? AND (p.latitude IS NULL OR p.longitude IS NULL) AND COALESCE(p.timeFromFile, 0) = 0`)
    .get(photoId) as Row | undefined
  return p?.day ? suggestFor(p, refs(p.day)).slice(0, MAX_SUGGESTIONS) : []
}

export type UnplacedGroup = {
  /** 组里第一张照片的 id */
  id: string
  day: string | null
  startTime: string | null // 最早、最晚那两张的钟点
  endTime: string | null
  photoCount: number
  photos: { id: string; thumbnailUrl: string | null; imageUrl: string | null; dateTaken: string | null }[]
  suggestions: PlaceSuggestion[]
}

/**
 * 全部没有地点的照片，按天、时间排好后分段：换了一天、最近的推荐换了地方，或没有推荐时隔得太久就另起一段。
 * 新的在前。一段可以一次填同一个地点，所以只列段里每张照片都有的推荐
 */
export function listUnplaced(): UnplacedGroup[] {
  const photos = getDB()
    .prepare(`SELECT ${ROW_SQL}, ${READY_IMAGE_SQL('p')} AS imageUrl, COALESCE(p.timeFromFile, 0) AS fromFile FROM photos p WHERE ${UNPLACED_SQL()} ORDER BY day IS NULL, day DESC, p.dateTaken, p.id`)
    .all() as (Row & { imageUrl: string | null; fromFile: number })[]
  if (!photos.length) return []
  const byDay = new Map<string, Ref[]>()
  for (const r of refs()) {
    if (!r.day) continue
    const list = byDay.get(r.day)
    if (list) list.push(r)
    else byDay.set(r.day, [r])
  }

  const out: UnplacedGroup[] = []
  let cur: { group: UnplacedGroup; key: string | null; last: number | null; all: PlaceSuggestion[]; common: Set<string> } | null = null
  const close = () => {
    if (cur) cur.group.suggestions = merge(cur.all.filter((s) => cur!.common.has(keyOf(s)))).slice(0, MAX_SUGGESTIONS)
  }
  for (const p of photos) {
    const list = p.day && !p.fromFile ? suggestFor(p, byDay.get(p.day) ?? []) : []
    const keys = new Set(list.map(keyOf))
    const key = list[0] ? keyOf(list[0]) : null
    const at = takenMs(p.dateTaken, '+00:00')
    const split = !cur || cur.group.day !== p.day || cur.key !== key || (key === null && at != null && cur.last != null && at - cur.last > SPLIT_GAP)
    if (split) {
      close()
      cur = { group: { id: p.id, day: p.day, startTime: p.dateTaken, endTime: p.dateTaken, photoCount: 0, photos: [], suggestions: [] }, key, last: at, all: [], common: keys }
      out.push(cur.group)
    }
    cur!.group.photos.push({ id: p.id, thumbnailUrl: p.thumbnailUrl, imageUrl: p.imageUrl, dateTaken: p.dateTaken })
    cur!.group.photoCount++
    cur!.group.endTime = p.dateTaken
    cur!.last = at
    cur!.all.push(...list)
    for (const k of cur!.common) if (!keys.has(k)) cur!.common.delete(k)
  }
  close()
  return out
}
