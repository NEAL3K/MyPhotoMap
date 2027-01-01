import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { distanceMeters } from '../utils/gcj02'
import { sunsetMinute } from '../utils/sunset'
import { hourOf, minuteOf, parseOffsetMinutes } from './days'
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
  ms: number | null
  dateTaken: string
  tzOffset: string | null
  tzInferred: number | null
  fileTime: number
  day: string | null
  width: number | null
  height: number | null
  mimeType?: string | null
  scanRoot?: string | null
  previewUrl?: string | null
  isFinal: number
  country?: string | null
  city?: string | null
  locationName: string | null
  geoLat: number | null
  geoLng: number | null
  seqGroupId: string | null
  seqKind: string | null
  seqIndex: number | null
  exif?: string | null
  trashed: number
}

type Shot = Row & {
  day: string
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
  /** 当天的第几个场景，见 markScenes */
  scene: string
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
  /** 短画册里可看的全部照片，可能为空；完整版为 null */
  all: string[] | null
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
  bursts: { groups: number; photos: number; longest: { photos: number; ids: string[]; seconds: number } | null }
  finalPicks: string[]
}

const FEW = 12 // 不超过这么多张时，器材、焦距、钟点这些页说明不了什么，整年一页放完
const SAME_SPOT_METERS = 200

function readRows(years: string[], details: boolean): Row[] {
  // 每年走 dateTaken 索引，逐个范围取数，避免按年重复扫库。
  const fields = details ? 'p.country, p.city, p.exif, p.mimeType, p.scanRoot, p.previewUrl,' : ''
  return getDB()
    .prepare(
      `SELECT p.id, p.dateTaken, p.tzOffset, p.tzInferred, (COALESCE(p.timeFromFile, 0) = 1 OR COALESCE(p.timePending, 0) = 1) AS fileTime,
         ${DAY_SQL()} AS day, ${TAKEN_SQL()} AS ms, p.width, p.height, p.isFinal, p.locationName,
         p.geoLat, p.geoLng, p.seqGroupId, p.seqKind, p.seqIndex, ${fields} EXISTS (SELECT 1 FROM trash t WHERE t.photoId = p.id) AS trashed
       FROM json_each(?) y CROSS JOIN photos p
       WHERE p.dateTaken >= y.value || '-01-01' AND p.dateTaken < y.value || '-13'
       ORDER BY ms, p.id`,
    )
    .all(JSON.stringify(years)) as Row[]
}

const PREVIEW_BONUS = 4
const CAMERA_BONUS = 2
function qualityBonus(row: Row, camera: string | null) {
  return (photoPreviewUrl(row) ? PREVIEW_BONUS : 0) + (camera ? CAMERA_BONUS : 0)
}

function prepareShots(rows: Row[], details = true): Shot[] {
  // 每天每组连拍里最前面的一帧
  const heads = new Map<string, Row>()
  const burstKey = (r: Row) => (r.seqKind === 'burst' && r.seqGroupId ? `${r.day} ${r.seqGroupId}` : null)
  for (const r of rows) {
    const k = burstKey(r)
    if (!k) continue
    const head = heads.get(k)
    if (!head || (r.seqIndex ?? Infinity) < (head.seqIndex ?? Infinity)) heads.set(k, r)
  }

  const shots = rows.map((r): Shot => {
    const labels = details ? photoLabels(r) : null
    const k = burstKey(r)
    const once = !k || heads.get(k) === r
    const ratio = r.width && r.height ? r.width / r.height : 0
    // 成片最先，其次是有高像素预览的（大图才清楚）、相机拍的（截图没有机型）；过长过宽的图和连拍的后续帧靠后
    const score =
      (r.isFinal ? 8 : 0) + (labels ? qualityBonus(r, labels.cameraName) : 0) + (once ? 1 : 0) - (ratio < 0.4 || ratio > 2.6 ? 16 : 0)
    return { ...r, day: r.day!, minute: r.fileTime ? null : minuteOf(r.dateTaken), ms: r.ms ?? 0, camera: labels?.cameraName ?? null, lens: labels?.lensName ?? null, mm: labels?.focalMm ?? null, once, score, scene: '' }
  })
  markScenes(shots)
  return shots
}

const SCENE_GAP = 20 * 60_000
const SCENE_LENGTH = 60 * 60_000

/**
 * 把每天的照片分成场景，只用来分散配图，不进统计。
 * 地名不同、隔了 20 分钟以上，或同一场景已经拍了一小时，就算另一个场景；没有地名的跟着前一张走，同一组连拍或包围曝光不拆开
 */
function markScenes(shots: Shot[]) {
  type Scene = { id: string; name: string | null; from: number; to: number }
  let day = ''
  let scenes: Scene[] = [] // 当天的，最近拍的在最后
  let groups = new Map<string, Scene>()
  for (const s of shots) {
    if (s.day !== day) [day, scenes, groups] = [s.day, [], new Map()]
    const name = s.locationName || null
    let scene = s.seqGroupId ? groups.get(s.seqGroupId) : undefined
    // 两台机器的地名交替出现时，各自接回自己的场景
    scene ??= [...scenes].reverse().find((x) => (!name || !x.name || x.name === name) && s.ms - x.to < SCENE_GAP && s.ms - x.from < SCENE_LENGTH)
    if (!scene) scene = { id: `${s.day} ${scenes.length}`, name, from: s.ms, to: s.ms }
    else scenes.splice(scenes.indexOf(scene), 1)
    scenes.push(scene)
    scene.name ??= name
    scene.to = s.ms
    if (s.seqGroupId) groups.set(s.seqGroupId, scene)
    s.scene = scene.id
  }
}

/** 几乎一样的照片：同一组连拍或包围曝光，或同一时刻的（原片和它的成片）。只有文件时间的不比时刻 */
const twins = (s: Shot) => [s.id, ...(s.seqGroupId ? [`g ${s.seqGroupId}`] : []), ...(s.minute === null ? [] : [`t ${s.dateTaken}`])]

/** 给各页配图。记住整本已经放过的照片、场景和日期，后选的页尽量换别的；只在传入的照片里选，不会为了不重复放条件不符的 */
function picker() {
  const used = new Set<string>()
  const scenes = new Map<string, number>()
  const days = new Map<string, number>()
  const isUsed = (s: Shot) => twins(s).some((k) => used.has(k))
  const use = (...shots: Shot[]) => {
    for (const s of shots) {
      for (const k of twins(s)) used.add(k)
      scenes.set(s.scene, (scenes.get(s.scene) ?? 0) + 1)
      days.set(s.day, (days.get(s.day) ?? 0) + 1)
    }
  }
  const value = (s: Shot) =>
    s.score -
    // 用过的排在没用过的同样清楚的照片后面，哪怕它是成片；只剩更模糊的可换时才重复
    (isUsed(s) ? (s.isFinal ? 10.5 : 3) : 0) -
    3 * Math.min(3, scenes.get(s.scene) ?? 0) -
    Math.min(3, days.get(s.day) ?? 0)

  /**
   * 选 n 张放在一起的（接在 chosen 后面）：先每天一张，日期不够再每个场景一张，再不够才在同一场景里补；同样条件下选优先程度高、
   * 和已选的隔得远的。张数再多的一天也不多占。同一组连拍只放一张，宁可少放；repeat 时不够才补同组的
   */
  const spread = (from: Shot[], n: number, chosen: Shot[] = [], repeat = false): Shot[] => {
    const pool = from.filter((s) => !s.trashed)
    const out = [...chosen]
    if (!pool.length) return out
    const reach = (pool[pool.length - 1].ms - pool[0].ms) / Math.max(1, n - 1) || 1
    const values = new Map(pool.map((s) => [s, value(s)]))
    while (out.length < n) {
      let best: Shot | null = null
      let top = -Infinity
      for (const s of pool) {
        if (out.includes(s)) continue
        let rank = values.get(s)!
        let near = 0
        let grouped = false
        for (const o of out) {
          if (s.seqGroupId && s.seqGroupId === o.seqGroupId) grouped = true
          if (s.day === o.day) rank -= 10_000
          if (s.scene === o.scene) rank -= 500
          if (s.dateTaken === o.dateTaken) rank -= 100
          near = Math.max(near, 1 - Math.abs(s.ms - o.ms) / reach)
        }
        if (grouped && !repeat) continue
        rank -= 10 * near + (grouped ? 1_000_000 : 0)
        if (rank > top) [best, top] = [s, rank]
      }
      if (!best) break
      out.push(best)
    }
    return out
  }
  return { use, isUsed, spread, value }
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

function selectCover(shots: Shot[], loadQuality?: (s: Shot) => void) {
  const { use, isUsed, spread, value } = picker()
  const visible = shots.filter((s) => !s.trashed)
  const few = shots.length <= FEW
  const ends = visible.length > 1 && shots.some((s) => s.day !== shots[0].day) ? [visible[0], visible[visible.length - 1]] : []

  // 封面不用全景和长图，撑不起一页
  const shapely = shots.filter((s) => s.width && s.height && s.width / s.height > 0.6 && s.width / s.height < 1.9)
  const timed = clocked(shots)
  // 一天从凌晨 4 点算起：半夜拍的归到前一晚，才说得上「最晚」
  const lateness = (s: Timed) => (s.minute + 1440 - 240) % 1440
  const byLateness = timed.filter((s) => !s.trashed).sort((a, b) => lateness(a) - lateness(b))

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

  // ---- 配图：条件定死的先占，再是封面，各主题和每月第一张（可选的少的先选），成片墙，每月其余的，最后是日历 ----
  const hasCamera = (s: Shot) => {
    loadQuality?.(s)
    return !!s.camera
  }
  const early = byLateness.find(hasCamera)
  const late = byLateness.reverse().find(hasCamera)
  if (!few) use(...new Set([...ends, early, late, nearest?.s, longest?.find((s) => !s.trashed)].filter((s) => s !== undefined)))
  // spread 的第一张只比较 value，同分保留先拍的。即使拿满机身和预览加分
  // 也无法超过当前封面的候选，无需再查这两项。
  const pool = shapely.some((s) => !s.trashed) ? shapely : shots
  let best: Shot | undefined
  let top = -Infinity
  for (const s of pool) {
    if (s.trashed || value(s) + PREVIEW_BONUS + CAMERA_BONUS <= top) continue
    loadQuality?.(s)
    const rank = value(s)
    if (rank > top) [best, top] = [s, rank]
  }
  const cover = best ? [best] : []
  use(...cover)
  return { use, isUsed, spread, visible, few, ends, timed, lit, nearest, bursts, longest, early, late, cover }
}

function validYear(yearInput: unknown) {
  const year = Number(yearInput)
  if (!Number.isInteger(year) || year < 1 || year > 9999) throw new ApiError(400, '年份无效')
  return year
}

export function yearBookCovers(input: unknown) {
  if (typeof input !== 'string' || !/^\d{4}(,\d{4})*$/.test(input)) throw new ApiError(400, '年份无效')
  const years = [...new Set(input.split(','))]
  years.forEach(validYear)
  const rows = new Map(years.map((year) => [year, [] as Row[]]))
  for (const row of readRows(years, false)) if (row.day) rows.get(row.day.slice(0, 4))!.push(row)
  const quality = getDB().prepare(`
    SELECT mimeType, scanRoot, previewUrl,
      CASE WHEN json_valid(exif) THEN json_object('Make', exif -> '$.Make', 'Model', exif -> '$.Model') END AS exif
    FROM photos WHERE id = ?`)
  const loaded = new Set<Shot>()
  const loadQuality = (s: Shot) => {
    if (loaded.has(s)) return
    loaded.add(s)
    Object.assign(s, quality.get(s.id))
    s.camera = photoLabels(s).cameraName
    s.score += qualityBonus(s, s.camera)
  }
  return Object.fromEntries(years.map((year) => {
    const shots = prepareShots(rows.get(year)!, false)
    return [year, selectCover(shots, loadQuality).cover[0]?.id ?? null]
  }))
}

export function yearBook(yearInput: unknown): YearBook {
  const year = validYear(yearInput)
  const shots = prepareShots(readRows([String(year).padStart(4, '0')], true).filter((r) => r.day))
  if (!shots.length) throw new ApiError(404, '这一年没有照片')

  const { use, isUsed, spread, visible, few, ends, timed, lit, nearest, bursts, longest, early, late, cover } = selectCover(shots)
  const ids = (list: Shot[]) => list.map((s) => s.id)

  const total = tally(shots)
  const byMonth = groupBy(shots, (s) => Number(s.day.slice(5, 7)))
  const byDay = [...groupBy(shots, (s) => s.day)].sort(([a], [b]) => (a < b ? -1 : 1))
  const calendar = byDay.map(([day, list]) => {
    const places = [...groupBy(list, (s) => s.locationName || null)].sort((a, b) => b[1].length - a[1].length).map(([name]) => name)
    const clock = clocked(list).map((s) => s.minute).sort((a, b) => a - b)
    return { day, ...tally(list), picks: [] as string[], places, from: clockText(clock[0]), to: clockText(clock[clock.length - 1]) }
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
  // 各页的主题配图先登记要从哪些照片里选，最后一起选
  const wanted: { from: Shot[]; put: (id: string, s: Shot) => void }[] = []
  const want: Want = (from, put) => { wanted.push({ from: from.filter((s) => !s.trashed), put }) }

  const showGear = (list: YearGear[], key: 'camera' | 'lens') => {
    // 用得最多的两种、成片最多的一种各配一张
    const best = [list[0], list[1], [...list].sort((a, b) => b.finals - a.finals)[0]]
    for (const g of new Set(best)) if (g) want(shots.filter((s) => s[key] === g.name), (id) => { g.pick = id })
  }
  showGear(lenses, 'lens')
  showGear(cameras, 'camera')

  const focalShots = shots.filter((s) => s.mm !== null)
  const byMm = [...groupBy(focalShots, (s) => Math.round(s.mm!))].sort(([a], [b]) => a - b)
  const most = byMm.length ? byMm.reduce((best, x) => (x[1].length > best[1].length ? x : best)) : null

  const focalPicks: Record<'short' | 'most' | 'long', string | null> = { short: null, most: null, long: null }
  if (byMm.length > 1) {
    want(byMm[0][1], (id) => { focalPicks.short = id })
    want(byMm[byMm.length - 1][1], (id) => { focalPicks.long = id })
  }
  if (most) want(most[1], (id) => { focalPicks.most = id })

  const topPlaces = byPlace.slice(0, 6).map(({ list, ...n }) => {
    const place: YearPlace = { name: list[0].locationName!, city: list[0].city ?? null, ...n, pick: null }
    want(list, (id) => { place.pick = id })
    return place
  })

  const again = revisits(timed, want)
  const byHour = groupBy(timed, (s) => hourOf(s.dateTaken))
  const monthShots = Array.from({ length: 12 }, (_, i) => byMonth.get(i + 1) ?? [])
  const monthFirst = monthShots.map((list) => {
    const first: Shot[] = []
    want(list, (_, s) => { first.push(s) })
    return first
  })
  for (const { from, put } of wanted.sort((a, b) => a.from.length - b.from.length)) {
    const one = spread(from, 1)
    use(...one)
    if (one.length) put(one[0].id, one[0])
  }
  const finals = shots.filter((s) => s.isFinal === 1)
  const wall = spread(finals, 12, spread(finals.filter((s) => !isUsed(s)), 12), true).sort((a, b) => shots.indexOf(a) - shots.indexOf(b))
  use(...wall)
  // 第一张最适合代表这个月（这一天），排在最前
  const months = monthShots.map((list, i) => {
    const picks = spread(list, 4, monthFirst[i])
    use(...picks.slice(1))
    return { month: i + 1, ...tally(list), picks: ids(picks) }
  })
  byDay.forEach(([, list], i) => { calendar[i].picks = ids(spread(list, 3)) })

  return {
    year,
    ...total,
    firstDay: calendar[0].day,
    lastDay: calendar[calendar.length - 1].day,
    cover: cover[0]?.id ?? null,
    ends: ids(ends),
    all: few ? ids(visible) : null,
    months,
    calendar,
    peak,
    peakOnce: once.days.join() === peak.days.join() ? null : once,
    gap,
    places: {
      count: byPlace.length,
      cities: new Set(shots.filter((s) => s.city).map((s) => `${s.country}|${s.city}`)).size,
      top: topPlaces,
    },
    revisits: again,
    cameras,
    lenses,
    focal: {
      known: focalShots.length,
      counts: byMm.map(([mm, list]) => ({ mm, photos: list.length, once: tally(list).once })),
      ...focalPicks,
    },
    hours: {
      known: timed.length,
      fileTime: shots.length - timed.length,
      days: Array.from({ length: 24 }, (_, h) => new Set((byHour.get(h) ?? []).map((s) => s.day)).size),
      early: early?.id ?? null,
      late: late?.id ?? null,
    },
    sunset: { known: lit.length, after: lit.filter((x) => x.minutes > 0).length, near: nearest ? { id: nearest.s.id, minutes: Math.round(nearest.minutes) } : null },
    bursts: {
      groups: bursts.length,
      photos: bursts.reduce((n, g) => n + g.length, 0),
      longest: longest && {
        photos: longest.length,
        ids: longest.filter((s) => !s.trashed).map((s) => s.id),
        seconds: Math.round((longest[longest.length - 1].ms - longest[0].ms) / 100) / 10,
      },
    },
    finalPicks: ids(wall),
  }
}

type Want = (from: Shot[], put: (id: string, s: Shot) => void) => void

/**
 * 隔天又回到同一处：国家、城市、地名都相同，并且离这一处最早的一张不超过 200 米。
 * 不直接用地点组：地点组按时间和距离一起分，同一处隔天再拍会是另一组。同名但离得远的（连锁店、大公园的两头）不算一处
 */
function revisits(shots: Shot[], want: Want): YearBook['revisits'] {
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
      return { name: list[0].locationName!, city: list[0].city ?? null, days: days.length, span, shots: chosen.map(([day, l]) => {
        const shot = { id: l[0].id, day }
        want(l, (id) => { shot.id = id })
        return shot
      }) }
    })
}
