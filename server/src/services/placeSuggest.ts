import { randomUUID } from 'node:crypto'
import { getDB } from '../db'
import { takenMs } from './days'
import { DAY_SQL } from './photoFilter'

/**
 * 给没有地点的照片推荐地点：参考同一天前后拍的、自带 GPS 的照片。
 * 只在请求时计算，不写进数据库：主人确认之前，推荐不是照片的地点，地图、搜索、筛选、相册、统计都看不到它。
 */

export const MAX_SUGGESTIONS = 3
/** 参考照片与这张相差超过这么久就不推荐，正好这么久仍推荐 */
export const MAX_OFFSET = 2 * 3600 * 1000
/** 没有推荐的照片按时间分段：相邻两张隔得比这更久就分开 */
const SPLIT_GAP = 2 * 3600 * 1000

/** 没有坐标，也没有只写名字。查看器需即时判断，另一份在 web/src/utils/photoPoint.ts 的 isUnplaced。 */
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

// 仅带原始 GPS 的照片提供推荐，坐标使用纠偏后的位置；时间取自文件修改时间的不可信，两边都不参与
const refs = (day?: string) =>
  getDB()
    .prepare(
      `SELECT ${ROW_SQL}, p.locationName AS name, p.country, p.city, p.geoLat AS lat, p.geoLng AS lng, p.placeGroupId AS groupId
       FROM photos p WHERE p.latitude IS NOT NULL AND p.longitude IS NOT NULL AND p.dateTaken IS NOT NULL AND COALESCE(p.timeFromFile, 0) = 0
       ${day ? `AND ${DAY_SQL()} = ?` : ''}`,
    )
    .all(...(day ? [day] : [])) as Ref[]

function sameCamera(a: Row, b: Row): boolean {
  if (a.serial && b.serial) return a.serial === b.serial
  return !!a.model && a.model === b.model && a.make === b.make
}

// 同名算同一地点，没有地名时按组分。方向相同时按照片 id 取第一张。
const keyOf = (s: Ref | PlaceSuggestion) => s.name ? `n:${s.name}` : s.groupId != null ? `g:${s.groupId}` : `p:${'id' in s ? s.id : s.photoId}`
const byTime = (a: PlaceSuggestion, b: PlaceSuggestion) => Math.abs(a.offsetMs) - Math.abs(b.offsetMs) || a.offsetMs - b.offsetMs || (a.photoId < b.photoId ? -1 : 1)

type Entry = { ref: Ref; at: number; key: string }
type Window = { at: number; earlier: Entry[]; later: Entry[]; middle: number; byPlace: Map<string, Entry[]> }

function lowerBound(entries: Entry[], at: number) {
  let lo = 0, hi = entries.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (entries[mid].at < at) lo = mid + 1
    else hi = mid
  }
  return lo
}

// 未标照片按钟点递增，前后两侧的分界随之滑动。切换时区使真实时刻倒退时二分重定位。
function timeWindow(entries: Entry[]) {
  // 两侧都按靠近中点的顺序读，相同时刻总是先读编号小的，无需扫完所有并列项。
  const byId = (a: Entry, b: Entry) => a.ref.id < b.ref.id ? -1 : 1
  const later = entries.sort((a, b) => a.at - b.at || byId(a, b))
  const earlier = [...entries].sort((a, b) => b.at - a.at || byId(a, b))
  const byPlace = new Map<string, Entry[]>()
  for (const e of entries) {
    if (!byPlace.has(e.key)) byPlace.set(e.key, [])
    byPlace.get(e.key)!.push(e)
  }
  let middle = 0
  return (at: number): Window => {
    if (middle && entries[middle - 1].at >= at) middle = lowerBound(entries, at)
    while (middle < entries.length && entries[middle].at < at) middle++
    return { at, earlier, later, middle, byPlace }
  }
}

function daySuggestions(refs: Ref[]) {
  // 同机或任一时区未知只比钟点，其余只比真实时刻。分桶保证同一桶对任意目标的比较方式一致。
  const buckets = new Map<string, { camera: Ref; wall: Entry[]; instant: Entry[] }>()
  for (const r of refs) {
    const id = JSON.stringify([r.serial, r.make, r.model, !!r.tzOffset])
    let bucket = buckets.get(id)
    if (!bucket) {
      bucket = { camera: r, wall: [], instant: [] }
      buckets.set(id, bucket)
    }
    const key = keyOf(r)
    const clock = takenMs(r.dateTaken, '+00:00')
    if (clock != null) bucket.wall.push({ ref: r, at: clock, key })
    const real = r.tzOffset ? takenMs(r.dateTaken, r.tzOffset) : null
    if (real != null) bucket.instant.push({ ref: r, at: real, key })
  }
  const indexes = [...buckets.values()].map(b => ({
    camera: b.camera, wall: timeWindow(b.wall), instant: timeWindow(b.instant),
  }))
  return (p: Row) => {
    const clock = takenMs(p.dateTaken, '+00:00')
    const real = p.tzOffset ? takenMs(p.dateTaken, p.tzOffset) : null
    const windows: Window[] = []
    for (const index of indexes) {
      if (!p.tzOffset || !index.camera.tzOffset || sameCamera(p, index.camera)) {
        if (clock != null) windows.push(index.wall(clock))
      } else if (real != null) windows.push(index.instant(real))
    }
    return windows
  }
}

function available({ at, byPlace }: Window, key: string) {
  const list = byPlace.get(key)
  return !!list && list[lowerBound(list, at - MAX_OFFSET)]?.at <= at + MAX_OFFSET
}

// 从每个时间窗的中点向两边找。先检查整段交集，再数不同地点，单张排第四的候选也可能入选。
// 每个方向找到三个不同的共同地点就能停，后面的不可能进入整段前三。
function nearest(segment: Window[][], limit = MAX_SUGGESTIONS) {
  const common = new Map<string, boolean>()
  const best = new Map<string, PlaceSuggestion>()
  function visit(w: Window, entries: Entry[], start: number) {
    const seen = new Set<string>()
    for (let i = start; i < entries.length; i++) {
      const { ref: r, at, key } = entries[i]
      const offsetMs = at - w.at
      if (Math.abs(offsetMs) > MAX_OFFSET) break
      if (seen.has(key)) continue
      if (!common.has(key)) {
        common.set(key, segment.length === 1 || segment.every(list => list.some(v => available(v, key))))
      }
      if (!common.get(key)) continue
      const s = { photoId: r.id, groupId: r.groupId, name: r.name || null, country: r.country, city: r.city, lat: r.lat, lng: r.lng, offsetMs }
      const old = best.get(key)
      if (!old || byTime(s, old) < 0) best.set(key, s)
      seen.add(key)
      if (seen.size === limit || seen.size === w.byPlace.size) break
    }
  }
  for (const windows of segment) {
    for (const w of windows) {
      visit(w, w.earlier, w.earlier.length - w.middle)
      visit(w, w.later, w.middle)
    }
  }
  return [...best.values()].sort(byTime).slice(0, limit)
}

/** 一张照片的推荐：前后 2 小时内，按时间远近最多 3 个。自带 GPS 的照片没有推荐 */
export function suggestPlaces(photoId: string): PlaceSuggestion[] {
  const p = getDB()
    .prepare(`SELECT ${ROW_SQL} FROM photos p WHERE p.id = ? AND (p.latitude IS NULL OR p.longitude IS NULL) AND COALESCE(p.timeFromFile, 0) = 0`)
    .get(photoId) as Row | undefined
  return p?.day ? nearest([daySuggestions(refs(p.day))(p)]) : []
}

export type UnplacedGroup = {
  /** 组里第一张照片的 id */
  id: string
  day: string | null
  startTime: string | null // 最早、最晚那两张的钟点
  endTime: string | null
  photoCount: number
  photos: { id: string; thumbnailUrl: string | null; dateTaken: string | null }[]
  suggestions: PlaceSuggestion[]
}

/**
 * 全部没有地点的照片，按天、时间排好后分段：换了一天、最近的推荐换了地方，或没有推荐时隔得太久就另起一段。
 * 新的在前。一段可以一次填同一个地点，所以只列段里每张照片都有的推荐
 */
export function listUnplaced(): UnplacedGroup[] {
  const photos = getDB()
    .prepare(`SELECT ${ROW_SQL}, COALESCE(p.timeFromFile, 0) AS fromFile FROM photos p WHERE ${UNPLACED_SQL()} ORDER BY day IS NULL, day DESC, p.dateTaken, p.id`)
    .all() as (Row & { fromFile: number })[]
  if (!photos.length) return []
  const days = new Set(photos.filter(p => !p.fromFile).map(p => p.day))
  const byDay = new Map<string, Ref[]>()
  for (const r of refs()) {
    if (!r.day || !days.has(r.day)) continue
    const list = byDay.get(r.day)
    if (list) list.push(r)
    else byDay.set(r.day, [r])
  }

  const out: UnplacedGroup[] = []
  let cur: { group: UnplacedGroup; key: string | null; last: number | null; segment: Window[][] } | null = null
  let suggest: ReturnType<typeof daySuggestions> | undefined
  const close = () => {
    if (cur?.key) cur.group.suggestions = nearest(cur.segment)
  }
  for (const [index, p] of photos.entries()) {
    if (!index || photos[index - 1].day !== p.day) suggest = p.day ? daySuggestions(byDay.get(p.day) ?? []) : undefined
    const windows = !p.fromFile && suggest ? suggest(p) : []
    const first = nearest([windows], 1)[0]
    const key: string | null = first ? keyOf(first) : null
    const at = takenMs(p.dateTaken, '+00:00')
    const split = !cur || cur.group.day !== p.day || cur.key !== key || (key === null && at != null && cur.last != null && at - cur.last > SPLIT_GAP)
    if (split) {
      close()
      cur = { group: { id: p.id, day: p.day, startTime: p.dateTaken, endTime: p.dateTaken, photoCount: 0, photos: [], suggestions: [] }, key, last: at, segment: [] }
      out.push(cur.group)
    }
    if (key) cur!.segment.push(windows)
    cur!.group.photos.push({ id: p.id, thumbnailUrl: p.thumbnailUrl, dateTaken: p.dateTaken })
    cur!.group.photoCount++
    cur!.group.endTime = p.dateTaken
    cur!.last = at
  }
  close()
  return out
}

// 固定同一轮分组的成员顺序，避免分页期间跨快照拼接。
let segments: { db: ReturnType<typeof getDB>; version: string; groups: Map<string, UnplacedGroup>; revision: number } | undefined
export function unplacedSummary(targets: string[]) {
  const db = getDB()
  if (segments?.db !== db) {
    db.exec('CREATE TEMP TABLE segment_revision(n INTEGER); INSERT INTO segment_revision VALUES(0)')
    for (const event of ['INSERT', 'DELETE', 'UPDATE']) {
      const fields = event === 'UPDATE' ? ' OF id,dateTaken,tzOffset,thumbnailUrl,bodySerial,exif,locationName,country,city,latitude,longitude,manualLat,manualLng,placeGroupId,timeFromFile' : ''
      db.exec(`CREATE TEMP TRIGGER segment_${event} AFTER ${event}${fields} ON photos BEGIN UPDATE segment_revision SET n=n+1; END`)
    }
  }
  const revision = Number(db.prepare('SELECT n FROM segment_revision').pluck().get())
  if (segments?.db !== db || segments.revision !== revision) {
    segments = { db, revision, version: randomUUID(), groups: new Map(listUnplaced().map(g => [g.id, g])) }
  }
  const groups = [...segments.groups.values()].map(g => ({
    ...g, photos: g.photos.filter((p, i) => !i || targets.includes(p.id)),
  }))
  return { version: segments.version, groups }
}

export function unplacedPage(version: string, id: string, offset: number) {
  if (segments?.db !== getDB() || segments.version !== version) return
  return segments.groups.get(id)?.photos.slice(offset, offset + 60)
}

export function unplacedLayout(version: string, id: string) {
  if (segments?.db !== getDB() || segments.version !== version) return
  const group = segments.groups.get(id)
  if (!group) return
  const ids = group.photos.map(p => p.id)
  const layout = getDB().prepare(`SELECT p.id, p.width, p.height, p.aspectRatio FROM json_each(?) j
    JOIN photos p ON p.id=j.value ORDER BY j.key`).all(JSON.stringify(ids)) as { id: string; width: number | null; height: number | null; aspectRatio: number | null }[]
  if (layout.length !== ids.length) return
  return { layout, suggestions: group.suggestions }
}
