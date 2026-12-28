import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { distanceMeters } from '../utils/gcj02'
import { sunsetMinute } from '../utils/sunset'
import { hourOf, minuteOf, parseOffsetMinutes, takenMs } from './days'
import { photoLabels } from './filterDefs'
import { DAY_SQL, TAKEN_SQL } from './photoFilter'
import { photoPreviewUrl } from './screenPreview'

/**
 * 年度画册：某一年全部照片的统计，和每页要放的照片（只给编号，界面从已读进来的照片里取）。
 *
 * - 按拍摄日归年，不受画廊筛选影响；垃圾桶里的照片仍在图库中，照常计数，但不选来展示。
 * - once 是「每组连拍只算一张」的张数：同一天、同一组 burst 只算最前面的一帧，曝光包围和对焦包围不合并。
 * - 只有文件修改时间、或还没补读时间的照片（timeFromFile / timePending）计入张数和日期，不计入钟点、日落和再访。
 */

type Row = {
  id: string
  dateTaken: string
  tzOffset: string | null
  tzInferred: number | null
  fileTime: number
  day: string
  width: number | null
  height: number | null
  mimeType: string | null
  scanRoot: string | null
  previewUrl: string | null
  isFinal: number
  country: string | null
  city: string | null
  locationName: string | null
  geoLat: number | null
  geoLng: number | null
  seqGroupId: string | null
  seqKind: string | null
  seqIndex: number | null
  exif: string | null
  trashed: number
}

type Shot = Row & {
  ms: number
  /** 钟点，从零点起的分钟数；只有文件时间的为 null */
  minute: number | null
  camera: string | null
  lens: string | null
  mm: number | null
  /** 每组连拍只算一张时，这张算不算 */
  once: boolean
  /** 选来展示时的优先程度 */
  score: number
}

export type YearTally = { photos: number; finals: number; days: number; once: number }
export type YearGear = YearTally & { name: string; pick: string | null }
export type YearPlace = YearTally & { name: string; city: string | null; pick: string | null }

export type YearBook = YearTally & {
  year: number
  firstDay: string
  lastDay: string
  cover: string | null
  /** 第一张和最后一张 */
  ends: string[]
  /** 照片不多时整年一页放完 */
  all: string[]
  months: (YearTally & { month: number; picks: string[] })[]
  calendar: (YearTally & { day: string; picks: string[]; places: string[]; from: string | null; to: string | null })[]
  /** 张数最多的那天，并列时有几天给几天 */
  peak: { days: string[]; photos: number }
  /** 每组连拍只算一张时最多的那天；和 peak 相同时为 null */
  peakOnce: { days: string[]; photos: number } | null
  /** 两次拍摄之间隔得最久的一段：前后两个拍摄日，和中间没有拍照的天数 */
  gap: { from: string; to: string; days: number } | null
  places: { count: number; cities: number; top: YearPlace[] }
  revisits: { name: string; city: string | null; days: number; span: number; shots: { id: string; day: string }[] }[]
  cameras: YearGear[]
  lenses: YearGear[]
  focal: { known: number; counts: { mm: number; photos: number; once: number }[]; short: string | null; long: string | null; most: string | null }
  /** 每个钟点有几天拍过照片 */
  hours: { known: number; fileTime: number; days: number[]; early: string | null; late: string | null }
  /** 有坐标、相机记录了时区的照片才能和日落比 */
  sunset: { known: number; after: number; near: { id: string; minutes: number } | null }
  bursts: { groups: number; photos: number; longest: { ids: string[]; seconds: number } | null }
  finalPicks: string[]
}

const FEW = 12 // 不超过这么多张时，器材、焦距、钟点这些页说明不了什么，整年一页放完
const SAME_SPOT_METERS = 200

function readYear(year: number): Shot[] {
  const rows = getDB()
    .prepare(
      `SELECT p.id, p.dateTaken, p.tzOffset, p.tzInferred, (COALESCE(p.timeFromFile, 0) = 1 OR COALESCE(p.timePending, 0) = 1) AS fileTime,
         ${DAY_SQL()} AS day, p.width, p.height, p.mimeType, p.scanRoot, p.previewUrl, p.isFinal, p.country, p.city, p.locationName,
         p.geoLat, p.geoLng, p.seqGroupId, p.seqKind, p.seqIndex, p.exif, EXISTS (SELECT 1 FROM trash t WHERE t.photoId = p.id) AS trashed
       FROM photos p WHERE ${DAY_SQL()} BETWEEN ? AND ? ORDER BY ${TAKEN_SQL()}, p.id`,
    )
    .all(`${year}-01-01`, `${year}-12-31`) as Row[]

  // 每天每组连拍里最前面的一帧
  const heads = new Map<string, Row>()
  const burstKey = (r: Row) => (r.seqKind === 'burst' && r.seqGroupId ? `${r.day} ${r.seqGroupId}` : null)
  for (const r of rows) {
    const k = burstKey(r)
    if (!k) continue
    const head = heads.get(k)
    if (!head || (r.seqIndex ?? Infinity) < (head.seqIndex ?? Infinity)) heads.set(k, r)
  }

  return rows.map((r) => {
    const labels = photoLabels(r)
    const k = burstKey(r)
    const once = !k || heads.get(k) === r
    const ratio = r.width && r.height ? r.width / r.height : 0
    // 成片最先，其次是有高像素预览的（大图才清楚）、相机拍的（截图没有机型）；过长过宽的图和连拍的后续帧靠后
    const score =
      (r.isFinal ? 8 : 0) + (photoPreviewUrl(r) ? 4 : 0) + (labels.cameraName ? 2 : 0) + (once ? 1 : 0) - (ratio < 0.4 || ratio > 2.6 ? 16 : 0)
    return { ...r, minute: r.fileTime ? null : minuteOf(r.dateTaken), ms: takenMs(r.dateTaken, r.tzOffset) ?? 0, camera: labels.cameraName, lens: labels.lensName, mm: labels.focalMm, once, score }
  })
}

function tally(shots: Shot[]): YearTally {
  return {
    photos: shots.length,
    finals: shots.filter((s) => s.isFinal === 1).length,
    days: new Set(shots.map((s) => s.day)).size,
    once: shots.filter((s) => s.once).length,
  }
}

function groupBy<K>(shots: Shot[], keyOf: (s: Shot) => K | null): Map<K, Shot[]> {
  const map = new Map<K, Shot[]>()
  for (const s of shots) {
    const k = keyOf(s)
    if (k === null) continue
    const list = map.get(k)
    if (list) list.push(s)
    else map.set(k, [s])
  }
  return map
}

/** 张数最多的几天；并列的都给 */
function busiest(days: { day: string; photos: number; once: number }[], by: 'photos' | 'once') {
  const top = Math.max(...days.map((d) => d[by]))
  return { days: days.filter((d) => d[by] === top).map((d) => d.day), photos: top }
}

/** 知道钟点的照片 */
type Timed = Shot & { minute: number }
const clocked = (shots: Shot[]) => shots.filter((s): s is Timed => s.minute !== null)
const clockText = (minute: number | undefined) =>
  minute === undefined ? null : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

export function yearBook(yearInput: unknown): YearBook {
  const year = Number(yearInput)
  if (!Number.isInteger(year) || year < 1 || year > 9999) throw new ApiError(400, '年份无效')
  const shots = readYear(year)
  if (!shots.length) throw new ApiError(404, '这一年没有照片')

  // 按时间分段各挑一张，免得全挤在同一天。各页的主图尽量不重复；月份和日历里的照片要点开才换到，不占用名额
  const used = new Set<string>()
  const pick = (from: Shot[], n: number, once = true): string[] => {
    const pool = from.filter((s) => !s.trashed)
    const out: Shot[] = []
    const count = Math.min(n, pool.length)
    for (let i = 0; i < count; i++) {
      const part = pool.slice(Math.floor((i * pool.length) / count), Math.floor(((i + 1) * pool.length) / count))
      const rank = (s: Shot) => s.score - (once && used.has(s.id) ? 6 : 0)
      out.push(part.reduce((best, s) => (rank(s) > rank(best) ? s : best)))
    }
    if (once) for (const s of out) used.add(s.id)
    return out.map((s) => s.id)
  }
  const pickOne = (from: Shot[]) => pick(from, 1)[0] ?? null

  const total = tally(shots)
  const visible = shots.filter((s) => !s.trashed)
  // 封面不用全景和长图，撑不起一页
  const shapely = shots.filter((s) => s.width && s.height && s.width / s.height > 0.6 && s.width / s.height < 1.9)
  const cover = pickOne(shapely.length ? shapely : shots)
  const few = shots.length <= FEW

  const byMonth = groupBy(shots, (s) => Number(s.day.slice(5, 7)))
  const months = Array.from({ length: 12 }, (_, i) => {
    const list = byMonth.get(i + 1) ?? []
    return { month: i + 1, ...tally(list), picks: pick(list, 4, false) }
  })

  const calendar = [...groupBy(shots, (s) => s.day)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, list]) => {
    const places = [...groupBy(list, (s) => s.locationName || null)].sort((a, b) => b[1].length - a[1].length).map(([name]) => name)
    const clock = clocked(list).map((s) => s.minute).sort((a, b) => a - b)
    return { day, ...tally(list), picks: pick(list, 3, false), places, from: clockText(clock[0]), to: clockText(clock[clock.length - 1]) }
  })
  const peak = busiest(calendar, 'photos')
  const once = busiest(calendar, 'once')
  let gap: YearBook['gap'] = null
  for (let i = 1; i < calendar.length; i++) {
    const days = daysBetween(calendar[i - 1].day, calendar[i].day) - 1
    if (days > (gap?.days ?? 0)) gap = { from: calendar[i - 1].day, to: calendar[i].day, days }
  }

  const spot = (s: Shot) => (s.locationName ? JSON.stringify([s.country, s.city, s.locationName]) : null)
  const byPlace = [...groupBy(shots, spot).values()].map((list) => ({ list, ...tally(list) })).sort((a, b) => b.days - a.days || b.photos - a.photos)

  const gear = (name: 'camera' | 'lens'): YearGear[] =>
    [...groupBy(shots, (s) => s[name])]
      .sort((a, b) => b[1].length - a[1].length || (a[0]! < b[0]! ? -1 : 1))
      .map(([label, list]) => ({ name: label as string, ...tally(list), pick: null }))
  const cameras = gear('camera')
  const lenses = gear('lens')
  const showGear = (list: YearGear[], key: 'camera' | 'lens') => {
    // 用得最多的两种、成片最多的一种各配一张
    const best = [list[0], list[1], [...list].sort((a, b) => b.finals - a.finals)[0]]
    for (const g of new Set(best)) if (g) g.pick = pickOne(shots.filter((s) => s[key] === g.name))
  }
  showGear(lenses, 'lens')
  showGear(cameras, 'camera')

  const focalShots = shots.filter((s) => s.mm !== null)
  const byMm = [...groupBy(focalShots, (s) => Math.round(s.mm!))].sort(([a], [b]) => a - b)
  const most = byMm.length ? byMm.reduce((best, x) => (x[1].length > best[1].length ? x : best)) : null

  const timed = clocked(shots)
  const byHour = groupBy(timed, (s) => hourOf(s.dateTaken))
  // 一天从凌晨 4 点算起：半夜拍的归到前一晚，才说得上「最晚」
  const lateness = (s: Timed) => (s.minute + 1440 - 240) % 1440
  const byLateness = timed.filter((s) => !s.trashed && s.camera).sort((a, b) => lateness(a) - lateness(b))

  const lit = timed.flatMap((s) => {
    const offset = s.tzInferred ? null : parseOffsetMinutes(s.tzOffset)
    if (offset === null || s.geoLat === null || s.geoLng === null) return []
    const at = sunsetMinute(s.day, offset, s.geoLat, s.geoLng)
    if (at === null) return []
    return [{ s, minutes: s.minute - at }]
  })
  const nearest = lit.filter((x) => !x.s.trashed && Math.abs(x.minutes) <= 30).sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes))[0]

  const bursts = [...groupBy(shots, (s) => (s.seqKind === 'burst' ? s.seqGroupId : null)).values()].filter((g) => g.length > 1)
  const longest = bursts.length ? bursts.reduce((best, g) => (g.length > best.length ? g : best)) : null

  return {
    year,
    ...total,
    firstDay: calendar[0].day,
    lastDay: calendar[calendar.length - 1].day,
    cover,
    ends: visible.length > 1 && total.days > 1 ? [visible[0].id, visible[visible.length - 1].id] : [],
    all: few ? visible.map((s) => s.id) : [],
    months,
    calendar,
    peak,
    peakOnce: once.days.join() === peak.days.join() ? null : once,
    gap,
    places: {
      count: byPlace.length,
      cities: new Set(shots.filter((s) => s.city).map((s) => `${s.country}|${s.city}`)).size,
      top: byPlace.slice(0, 6).map(({ list, ...n }) => ({ name: list[0].locationName!, city: list[0].city, ...n, pick: pickOne(list) })),
    },
    revisits: revisits(timed, pickOne),
    cameras,
    lenses,
    focal: {
      known: focalShots.length,
      counts: byMm.map(([mm, list]) => ({ mm, photos: list.length, once: tally(list).once })),
      short: byMm.length > 1 ? pickOne(byMm[0][1]) : null,
      most: most ? pickOne(most[1]) : null,
      long: byMm.length > 1 ? pickOne(byMm[byMm.length - 1][1]) : null,
    },
    hours: {
      known: timed.length,
      fileTime: shots.length - timed.length,
      days: Array.from({ length: 24 }, (_, h) => new Set((byHour.get(h) ?? []).map((s) => s.day)).size),
      early: byLateness[0]?.id ?? null,
      late: byLateness[byLateness.length - 1]?.id ?? null,
    },
    sunset: { known: lit.length, after: lit.filter((x) => x.minutes > 0).length, near: nearest ? { id: nearest.s.id, minutes: Math.round(nearest.minutes) } : null },
    bursts: {
      groups: bursts.length,
      photos: bursts.reduce((n, g) => n + g.length, 0),
      longest: longest && {
        ids: longest.filter((s) => !s.trashed).map((s) => s.id),
        seconds: Math.round((longest[longest.length - 1].ms - longest[0].ms) / 100) / 10,
      },
    },
    finalPicks: pick(shots.filter((s) => s.isFinal === 1), 12),
  }
}

/**
 * 隔天又回到同一处：国家、城市、地名都相同，并且离这一处最早的一张不超过 200 米。
 * 不直接用地点组：地点组按时间和距离一起分，同一处隔天再拍会是另一组。同名但离得远的（连锁店、大公园的两头）不算一处
 */
function revisits(shots: Shot[], pickOne: (from: Shot[]) => string | null): YearBook['revisits'] {
  const spots = new Map<string, Shot[][]>()
  for (const s of shots) {
    if (s.trashed || s.geoLat === null || s.geoLng === null || !s.locationName || s.locationName === s.city || s.locationName === s.country) continue
    const key = JSON.stringify([s.country, s.city, s.locationName])
    const list = spots.get(key) ?? []
    spots.set(key, list)
    let best: Shot[] | null = null
    let min = SAME_SPOT_METERS
    for (const spot of list) {
      const d = distanceMeters(spot[0].geoLat!, spot[0].geoLng!, s.geoLat, s.geoLng)
      if (d <= min) [best, min] = [spot, d]
    }
    if (best) best.push(s)
    else list.push([s])
  }
  return [...spots.values()]
    .flat()
    .map((list) => ({ list, days: [...groupBy(list, (s) => s.day)].sort(([a], [b]) => (a < b ? -1 : 1)) }))
    .filter((x) => x.days.length > 1)
    .map((x) => ({ ...x, span: daysBetween(x.days[0][0], x.days[x.days.length - 1][0]) }))
    .sort((a, b) => b.span - a.span || b.list.length - a.list.length)
    .slice(0, 4)
    .map(({ list, days, span }) => {
      const chosen = [days[0], days[days.length - 1]] // 隔得最久的两天
      return { name: list[0].locationName!, city: list[0].city, days: days.length, span, shots: chosen.map(([day, l]) => ({ id: pickOne(l)!, day })) }
    })
}
