import crypto from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { distanceMeters } from '../utils/gcj02'
import { addPhotos, createAlbum, getAlbum, manualMemberSql, membershipSql, parseSourcePresetIds, parseStoredFilter, previewFilter, type AlbumSummary } from './albums'
import { DAY_SQL, filterToSql, validateFilter, type PhotoFilter, TAKEN_SQL } from './photoFilter'
import { mergePresetParams, validatePresetParams, type PresetParams } from './presetParams'
import { getPreset, listPresets, type Preset } from './presets'
import { isAwayCity, residenceCities } from './residence'

/**
 * 相册的自动建议：按预设在图库里找“事件”，以草稿的形式给出。草稿每次实时计算，不落表；
 * 只有被忽略的草稿会记下它的范围（dismissed_suggestions），确认后才成为正式相册。
 *
 * 两种识别方式，由预设的 maxSpreadMeters 决定：
 * - 不限制空间（如多日旅行）：按“一天”（拍摄地当地日期）聚合，逐天判断，相邻的日子按 maxGapDays 连成一段；
 * - 限制空间（如展会活动）：先把相近的地点组聚成空间簇，再在每个簇里按 maxGapDays 切时间段。
 *   不先按天汇总再算跨度，免得同一天早晚在别处拍的几张把场馆活动的跨度拉大而漏掉。
 * 两种方式得到的候选段统一校验天数、张数、时间密集度，再去重、命名、生成筛选条件。
 */

const DAY_MS = 86_400_000
const HIDE_OVERLAP = 0.8 // 与已有相册 / 已忽略草稿的照片重合率达到这个比例就隐藏
const AWAY_SHARE = 0.5 // 一天里有城市的照片中，外地占比达到这个比例算“外地的一天”

// ---------- 照片与上下文 ----------

type Photo = {
  id: string
  ts: number | null // 拍摄时刻（毫秒）
  day: string // 所属的一天（YYYY-MM-DD）
  dayN: number // 一天的序号（自 1970-01-01 起的天数），方便算间隔
  city: string | null
  loc: string | null // 最终地名
  gid: number | null // 地点组
  edited: boolean
}

type Group = { lat: number; lng: number }

type AlbumMembers = { id: number; name: string; members: Set<string>; sourcePresetIds: string[] | null } // sourcePresetIds 为空 = 不限预设
type DismissedRow = { id: number; presetId: string; title: string; dateFrom: string; dateTo: string; filter: string; dismissedAt: string }
type DismissedEntry = DismissedRow & { ids: Set<string> }

/** 一次请求内共用的数据：照片只读一遍，多个预设复用 */
class Context {
  readonly photos: Photo[]
  readonly residence: string[]
  readonly groups: Map<number, Group>
  private positions = new Map<string, number>()
  private groupPositions = new Map<number, number[]>()
  private _albums: AlbumMembers[] | null = null
  private _dismissed: DismissedEntry[] | null = null

  constructor() {
    const db = getDB()
    const rows = db
      .prepare(`SELECT p.id, ${TAKEN_SQL()} AS ts, ${DAY_SQL()} AS day, p.city, p.locationName, p.placeGroupId, p.isFinal FROM photos p`)
      .iterate() as Iterable<{ id: string; ts: number | null; day: string | null; city: string | null; locationName: string | null; placeGroupId: number | null; isFinal: number }>
    this.photos = []
    for (const r of rows) {
      if (!r.day) continue // 没有拍摄日期的照片不参与识别
      this.photos.push({
        id: r.id,
        ts: r.ts,
        day: r.day,
        dayN: dayNumber(r.day),
        city: r.city || null,
        loc: r.locationName || null,
        gid: r.placeGroupId,
        edited: r.isFinal === 1,
      })
    }
    this.photos.sort((a, b) => a.dayN - b.dayN || (a.ts ?? 0) - (b.ts ?? 0) || (a.id < b.id ? -1 : 1))
    this.photos.forEach((p, index) => {
      this.positions.set(p.id, index)
      if (p.gid == null) return
      const list = this.groupPositions.get(p.gid)
      if (list) list.push(index)
      else this.groupPositions.set(p.gid, [index])
    })
    this.residence = residenceCities()
    this.groups = new Map()
    for (const g of db.prepare('SELECT id, lat, lng FROM place_groups').all() as { id: number; lat: number; lng: number }[]) {
      this.groups.set(g.id, { lat: g.lat, lng: g.lng })
    }
  }

  /** 每本正式相册的成员（按成员规则算） */
  albums(): AlbumMembers[] {
    if (!this._albums) {
      const db = getDB()
      this._albums = (db.prepare('SELECT id, name, filter, sourcePresetIds FROM albums').all() as { id: number; name: string; filter: string | null; sourcePresetIds: string | null }[]).map((a) => {
        const filter = parseStoredFilter(a.filter)
        // 手动相册从成员索引出发。过滤已移出图库的记录，和 membershipSql 一致。
        if (!filter) {
          const members = new Set(db.prepare(`SELECT p.id FROM (${manualMemberSql('album')}) a JOIN photos p ON p.id=a.photoId`).pluck().all(a.id) as string[])
          return { id: a.id, name: a.name, members, sourcePresetIds: parseSourcePresetIds(a.sourcePresetIds) }
        }
        const m = membershipSql(a.id, filter)
        const ids = db.prepare(`SELECT p.id AS id FROM photos p WHERE ${m.where}`).all(...m.params) as { id: string }[]
        return { id: a.id, name: a.name, members: new Set(ids.map((r) => r.id)), sourcePresetIds: parseSourcePresetIds(a.sourcePresetIds) }
      })
    }
    return this._albums
  }

  /** 被忽略的草稿，以及它们的筛选条件现在覆盖哪些照片 */
  dismissed(): DismissedEntry[] {
    if (!this._dismissed) {
      const db = getDB()
      this._dismissed = (db.prepare('SELECT * FROM dismissed_suggestions ORDER BY id').all() as DismissedRow[]).map((r) => {
        let ids = new Set<string>()
        try {
          const f = validateFilter(JSON.parse(r.filter))
          const s = filterToSql(f)
          ids = new Set((db.prepare(`SELECT p.id AS id FROM photos p WHERE ${s.where}`).all(...s.params) as { id: string }[]).map((x) => x.id))
        } catch {
          // 记录损坏：当作什么都不覆盖
        }
        return { ...r, ids }
      })
    }
    return this._dismissed
  }

  // 每次请求单独保存。张数门槛、密集窗口和命名只影响分段后的判断。
  readonly segments = new Map<string, Segment[]>()
  private _matched = new Map<string, Photo[]>()

  /** 符合筛选条件的照片（参与识别的那些，顺序同 photos）。符不符合由 photoFilter 的 SQL 判断；同样的条件一次请求只查一次 */
  matched(f: PhotoFilter): Photo[] {
    // 按天分段只含闭区间。photos.day 已由同一个 DAY_SQL 算出且按日排序，
    // 直接定位首尾，避免每段再对整张照片表调用 local_day。其他条件仍交给筛选 SQL。
    const key = JSON.stringify(f)
    const cached = this._matched.get(key)
    if (cached) return cached
    // 两种分段只会产生日期闭区间，或日期闭区间与完整地点组的交集。
    // 只用相同的 local_day 和 placeGroupId；带例外范围的条件仍走公共 SQL。
    if (f.dateFrom && f.dateTo && Object.keys(f).every(k => ['dateFrom', 'dateTo', 'placeGroupIds'].includes(k))) {
      const bound = (day: string, after: boolean) => {
        let lo = 0
        let hi = this.photos.length
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2)
          const value = this.photos[mid].day
          if (value < day || (after && value === day)) lo = mid + 1
          else hi = mid
        }
        return lo
      }
      const start = bound(f.dateFrom, false)
      const end = bound(f.dateTo, true)
      const list = !f.placeGroupIds?.length ? this.photos.slice(start, end) : [...new Set(f.placeGroupIds)].flatMap(id => {
        const positions = this.groupPositions.get(id) ?? []
        let lo = 0
        let hi = positions.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (positions[mid] < start) lo = mid + 1
          else hi = mid
        }
        let stop = lo
        while (stop < positions.length && positions[stop] < end) stop++
        return positions.slice(lo, stop)
      }).sort((a, b) => a - b).map(i => this.photos[i])
      this._matched.set(key, list)
      return list
    }
    const s = filterToSql(f)
    const ids = getDB().prepare(`SELECT p.id FROM photos p WHERE ${s.where}`).pluck().all(...s.params) as string[]
    const list = ids.map(id => this.positions.get(id)).filter((i): i is number => i !== undefined)
      .sort((a, b) => a - b).map(i => this.photos[i])
    this._matched.set(key, list)
    return list
  }

  /** 这张照片的城市是否在外地；没有城市的不算 */
  isAway(city: string | null): boolean {
    return isAwayCity(city, this.residence) === true
  }
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}

function dayString(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10)
}

// ---------- 草稿 ----------

export type DraftMetrics = {
  days: number // 日期跨度（首尾都算）
  activeDays: number // 其中有照片的天数
  awayDays: number | null // 外地的天数（要求在外地的预设才有）
  unknownDays: number | null // 夹在中间、没有 GPS 而顺带归入的天数（要求在外地的预设才有）
  spreadMeters: number | null // 涉及的地点组之间的最大距离（米）；按天聚合的预设为 null
  placeGroupCount: number
  densePeak: { windowHours: number; photos: number; from: string } | null // 时间密集度：窗口内最多的张数及窗口起点
  topCities: { city: string; count: number }[]
  topPlaces: { name: string; count: number }[]
}

export type Draft = {
  draftId: string // 确定性的短指纹：同一预设、同一范围永远得到同一个 id
  presetId: string
  presetName: string
  title: string // 建议的相册名
  reason: string // 识别依据（中文一句话）
  dateFrom: string
  dateTo: string
  photoCount: number // 确认后相册按筛选条件会收进的张数
  countedPhotos: number // 参与判断的张数（预设只统计成片时只数成片）
  editedCount: number
  cities: string[] // 这次活动涉及的城市（按张数从多到少；要求在外地的预设只列外地城市）
  suggestedFilter: PhotoFilter // 确认后保存为相册的筛选条件
  previewPhotoIds: string[] // 最多 3 张，按时间均匀取，有成片时优先成片
  metrics: DraftMetrics
  coveredBy: { albumId: number; name: string; overlap: number } | null // 与已有相册重合，自动隐藏（记了来源预设的相册只盖住同一预设的建议）
  dismissed: { id: number; dismissedAt: string; overlap: number } | null // 与已忽略的草稿重合，默认隐藏
}

type Segment = {
  dateFrom: string
  dateTo: string
  filter: PhotoFilter
  awayDays: number | null
  unknownDays: number | null
  spreadMeters: number | null
  placeGroupCount: number
}

type PresetLike = { id: string; name: string }

export type DetectResult = { notice: string | null; drafts: Draft[] }

/** 按一个预设（参数已合并覆盖）识别全部草稿，包括会被隐藏的（各自带 coveredBy / dismissed 标记） */
function detect(preset: PresetLike, params: PresetParams, ctx: Context): DetectResult {
  if (params.awayOnly && !ctx.residence.length) {
    return { notice: '还没有常驻地（图库里没有可推断的照片，也没有手动设置），无法判断是否在外地；先在 设置 → 图库 → 常驻地 里设置', drafts: [] }
  }
  const inPool = (p: Photo) => !params.editedOnly || p.edited
  const key = JSON.stringify([params.editedOnly, params.awayOnly, params.maxGapDays, params.maxSpreadMeters])
  let segments = ctx.segments.get(key)
  if (!segments) {
    segments = params.maxSpreadMeters == null ? daySegments(params, ctx, inPool) : spatialSegments(params, ctx, inPool)
    ctx.segments.set(key, segments)
  }
  const drafts: Draft[] = []
  for (const seg of segments) {
    const d = finalize(preset, params, seg, ctx, inPool)
    if (d) drafts.push(d)
  }
  drafts.sort((a, b) => (a.dateFrom === b.dateFrom ? (a.draftId < b.draftId ? -1 : 1) : a.dateFrom < b.dateFrom ? 1 : -1))
  return { notice: null, drafts }
}

// ---------- 方式一：按天聚合 ----------

type DayKind = 'away' | 'home' | 'mixed' | 'unknown'

/**
 * 不限制空间的识别。要求在外地时逐天判断：
 * - 当天有城市的照片里，外地占比 >= 50% 是“外地的一天”，是候选；
 * - 全在常驻地的一天是“本地的一天”，是硬断点：两边的外地天不会连成一段；
 * - 外地照片不到一半的一天既不是候选也不是断点，按“空着的一天”算间隔；
 * - 全天没有 GPS 的一天不会单独成为候选，但夹在两段外地天之间且间隔不超过 maxGapDays 时顺带归入。
 * 不要求在外地时，每个有照片的日子都是候选。相邻候选的间隔（中间的天数）不超过 maxGapDays 就连成一段
 */
function daySegments(params: PresetParams, ctx: Context, inPool: (p: Photo) => boolean): Segment[] {
  const byDay = new Map<number, Photo[]>()
  for (const p of ctx.photos) {
    if (!inPool(p)) continue
    const list = byDay.get(p.dayN)
    if (list) list.push(p)
    else byDay.set(p.dayN, [p])
  }
  const kinds = new Map<number, DayKind>()
  for (const [n, list] of byDay) {
    const withCity = list.filter((p) => p.city)
    if (!withCity.length) kinds.set(n, 'unknown')
    else {
      const away = withCity.filter((p) => ctx.isAway(p.city)).length
      kinds.set(n, away / withCity.length >= AWAY_SHARE ? 'away' : away === 0 ? 'home' : 'mixed')
    }
  }
  const days = [...byDay.keys()].sort((a, b) => a - b)
  const candidates = params.awayOnly ? days.filter((n) => kinds.get(n) === 'away') : days
  const homeDays = params.awayOnly ? days.filter((n) => kinds.get(n) === 'home') : []
  const breakBetween = (a: number, b: number) => homeDays.some((h) => h > a && h < b)

  const runs: number[][] = []
  for (const n of candidates) {
    const run = runs[runs.length - 1]
    const last = run?.[run.length - 1]
    if (run && n - last - 1 <= params.maxGapDays && !breakBetween(last, n)) run.push(n)
    else runs.push([n])
  }

  return runs.map((run) => {
    const a = run[0]
    const b = run[run.length - 1]
    const dateFrom = dayString(a)
    const dateTo = dayString(b)
    const filter: PhotoFilter = { dateFrom, dateTo }
    let awayDays: number | null = null
    let unknownDays: number | null = null
    if (params.awayOnly) {
      awayDays = run.length
      unknownDays = days.filter((n) => n > a && n < b && kinds.get(n) === 'unknown').length
    }
    return { dateFrom, dateTo, filter, awayDays, unknownDays, spreadMeters: null, placeGroupCount: 0 }
  })
}

// ---------- 方式二：空间集中 ----------

/** 把相近的地点组（质心距离 <= 跨度）连成簇：网格分桶，只比较邻近格子里的组 */
function clusterGroups(gids: number[], groups: Map<number, Group>, maxSpread: number): number[][] {
  const parent = new Map<number, number>(gids.map((g) => [g, g]))
  const find = (x: number): number => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  const cell = maxSpread / 111_320 // 一格的边长（度）：纬度方向正好是跨度
  const grid = new Map<string, number[]>()
  for (const g of gids) {
    const { lat, lng } = groups.get(g)!
    const key = `${Math.floor(lat / cell)},${Math.floor(lng / cell)}`
    const list = grid.get(key)
    if (list) list.push(g)
    else grid.set(key, [g])
  }
  for (const g of gids) {
    const { lat, lng } = groups.get(g)!
    const cy = Math.floor(lat / cell)
    const cx = Math.floor(lng / cell)
    // 经度方向一格的实际宽度随纬度变窄，要多看几格
    const kx = Math.ceil(1 / Math.max(Math.cos(((Math.abs(lat) + cell) * Math.PI) / 180), 0.01))
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -kx; dx <= kx; dx++) {
        for (const h of grid.get(`${cy + dy},${cx + dx}`) ?? []) {
          if (h <= g) continue
          const o = groups.get(h)!
          if (distanceMeters(lat, lng, o.lat, o.lng) <= maxSpread) parent.set(find(h), find(g))
        }
      }
    }
  }
  const out = new Map<number, number[]>()
  for (const g of gids) {
    const r = find(g)
    const list = out.get(r)
    if (list) list.push(g)
    else out.set(r, [g])
  }
  return [...out.values()]
}

function spanOf(gids: number[], groups: Map<number, Group>): number {
  let max = 0
  for (let i = 0; i < gids.length; i++) {
    const a = groups.get(gids[i])!
    for (let j = i + 1; j < gids.length; j++) {
      const b = groups.get(gids[j])!
      max = Math.max(max, distanceMeters(a.lat, a.lng, b.lat, b.lng))
    }
  }
  return max
}

/** 按日期把照片切成段：相邻两个有照片的日子之间空着的天数超过 maxGapDays 就切开 */
function splitByGap(photos: Photo[], maxGapDays: number): Photo[][] {
  const sorted = [...photos].sort((a, b) => a.dayN - b.dayN)
  const out: Photo[][] = []
  for (const p of sorted) {
    const cur = out[out.length - 1]
    if (cur && p.dayN - cur[cur.length - 1].dayN - 1 <= maxGapDays) cur.push(p)
    else out.push([p])
  }
  return out
}

/**
 * 限制空间的识别：相近的地点组聚成簇 → 每个簇按 maxGapDays 切时间段 → 每段校验跨度。
 * 跨度超了（簇是一串彼此相邻的地点连起来的），就以照片最多的地点组为中心、跨度的一半为半径重新分成几块，
 * 每块再按日期切段，保证每段的跨度都不超过 maxSpreadMeters
 */
function spatialSegments(params: PresetParams, ctx: Context, inPool: (p: Photo) => boolean): Segment[] {
  const maxSpread = params.maxSpreadMeters!
  const pool = ctx.photos.filter((p) => inPool(p) && p.gid != null && ctx.groups.has(p.gid))
  const byGroup = new Map<number, Photo[]>()
  for (const p of pool) {
    const list = byGroup.get(p.gid!)
    if (list) list.push(p)
    else byGroup.set(p.gid!, [p])
  }
  const out: Segment[] = []
  const emit = (photos: Photo[]) => {
    const gids = [...new Set(photos.map((p) => p.gid!))].sort((a, b) => a - b)
    const dateFrom = photos.reduce((m, p) => (p.day < m ? p.day : m), photos[0].day)
    const dateTo = photos.reduce((m, p) => (p.day > m ? p.day : m), photos[0].day)
    out.push({ dateFrom, dateTo, filter: { dateFrom, dateTo, placeGroupIds: gids }, awayDays: null, unknownDays: null, spreadMeters: spanOf(gids, ctx.groups), placeGroupCount: gids.length })
  }
  for (const cluster of clusterGroups([...byGroup.keys()], ctx.groups, maxSpread)) {
    const photos = cluster.flatMap((g) => byGroup.get(g)!)
    for (const seg of splitByGap(photos, params.maxGapDays)) {
      const gids = [...new Set(seg.map((p) => p.gid!))]
      if (spanOf(gids, ctx.groups) <= maxSpread) {
        emit(seg)
        continue
      }
      // 跨度超了：按“照片最多的组为中心、半径为跨度一半”贪心分块
      const weight = new Map<number, number>()
      for (const p of seg) weight.set(p.gid!, (weight.get(p.gid!) ?? 0) + 1)
      const left = new Set(gids)
      while (left.size) {
        const seed = [...left].sort((a, b) => weight.get(b)! - weight.get(a)! || a - b)[0]
        const s = ctx.groups.get(seed)!
        const block = [...left].filter((g) => {
          const o = ctx.groups.get(g)!
          return distanceMeters(s.lat, s.lng, o.lat, o.lng) <= maxSpread / 2
        })
        for (const g of block) left.delete(g)
        const blockSet = new Set(block)
        for (const part of splitByGap(seg.filter((p) => blockSet.has(p.gid!)), params.maxGapDays)) emit(part)
      }
    }
  }
  if (params.awayOnly) {
    // 要求在外地：段里有城市的照片，外地的要占一半以上
    return out.filter((s) => {
      const ps = ctx.matched(s.filter).filter((p) => inPool(p) && p.gid != null && ctx.groups.has(p.gid) && p.city)
      return ps.length > 0 && ps.filter((p) => ctx.isAway(p.city)).length / ps.length >= AWAY_SHARE
    })
  }
  return out
}

// ---------- 校验、去重、命名 ----------

function rankCities(photos: Photo[]): { city: string; count: number }[] {
  const m = new Map<string, number>()
  for (const p of photos) if (p.city) m.set(p.city, (m.get(p.city) ?? 0) + 1)
  return [...m.entries()].map(([city, count]) => ({ city, count })).sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, 'zh-CN'))
}

function rankPlaces(photos: Photo[]): { name: string; count: number }[] {
  const m = new Map<string, number>()
  for (const p of photos) {
    const n = p.loc
    if (n) m.set(n, (m.get(n) ?? 0) + 1)
  }
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}

/** 时间密集度：在 windowHours 小时的滑动窗口里最多拍了几张 */
function densePeak(photos: Photo[], windowHours: number): { photos: number; from: number | null } {
  const ts = photos.map((p) => p.ts).filter((t): t is number => t != null).sort((a, b) => a - b)
  const w = windowHours * 3_600_000
  let best = 0
  let from: number | null = null
  for (let i = 0, j = 0; j < ts.length; j++) {
    while (ts[j] - ts[i] > w) i++
    if (j - i + 1 > best) {
      best = j - i + 1
      from = ts[i]
    }
  }
  return { photos: best, from }
}

function ymd(day: string): [number, number, number] {
  const [y, m, d] = day.split('-').map(Number)
  return [y, m, d]
}

function monthLabel(from: string, to: string): string {
  const [y1, m1] = ymd(from)
  const [y2, m2] = ymd(to)
  if (y1 === y2 && m1 === m2) return `${y1}年${m1}月`
  if (y1 === y2) return `${y1}年${m1}–${m2}月`
  return `${y1}年${m1}月–${y2}年${m2}月`
}

function dateLabel(from: string, to: string): string {
  const [y1, m1, d1] = ymd(from)
  const [y2, m2, d2] = ymd(to)
  if (from === to) return `${y1}年${m1}月${d1}日`
  if (y1 === y2 && m1 === m2) return `${y1}年${m1}月${d1}–${d2}日`
  if (y1 === y2) return `${y1}年${m1}月${d1}日–${m2}月${d2}日`
  return `${y1}年${m1}月${d1}日–${y2}年${m2}月${d2}日`
}

/** 从有序列表里均匀取 k 张 */
function spread<T>(list: T[], k: number): T[] {
  if (list.length <= k) return list
  const out: T[] = []
  for (let i = 0; i < k; i++) out.push(list[Math.floor(((i + 0.5) * list.length) / k)])
  return out
}

function overlapRate(ids: string[], set: Set<string>): number {
  if (!ids.length) return 0
  let n = 0
  for (const id of ids) if (set.has(id)) n++
  return n / ids.length
}

const round2 = (x: number) => Math.round(x * 100) / 100

function finalize(preset: PresetLike, params: PresetParams, seg: Segment, ctx: Context, inPool: (p: Photo) => boolean): Draft | null {
  const days = dayNumber(seg.dateTo) - dayNumber(seg.dateFrom) + 1
  if (days < params.minDays) return null
  if (params.maxDays != null && days > params.maxDays) return null

  const matched = ctx.matched(seg.filter)
  const counted = matched.filter(inPool)
  if (counted.length < params.minPhotos) return null

  let peak: DraftMetrics['densePeak'] = null
  if (params.denseWindowHours != null && params.denseMinPhotos != null) {
    const d = densePeak(counted, params.denseWindowHours)
    if (d.photos < params.denseMinPhotos) return null
    peak = { windowHours: params.denseWindowHours, photos: d.photos, from: d.from != null ? new Date(d.from).toISOString() : '' }
  }

  const filter = validateFilter(seg.filter) // 规范化字段顺序，指纹稳定
  const topCitiesAll = rankCities(matched)
  const cities = (params.awayOnly ? topCitiesAll.filter((c) => ctx.isAway(c.city)) : topCitiesAll).map((c) => c.city)
  const topPlaces = rankPlaces(matched)

  let title: string
  if (params.naming === 'city_ym') {
    const main = cities.slice(0, 2)
    title = `${main.length ? main.join(' · ') : '未知地点'} ${monthLabel(seg.dateFrom, seg.dateTo)}`
  } else {
    title = `${topPlaces[0]?.name ?? '未知地点'} ${dateLabel(seg.dateFrom, seg.dateTo)}`
  }

  const activeDays = new Set(counted.map((p) => p.dayN)).size
  // 日期和张数在草稿里各有字段，依据里不重复；只看成片时计入的是成片数，和草稿的总张数不同，要写出来
  const countNote = params.editedOnly ? `，共 ${counted.length} 张成片` : ''
  let reason: string
  if (params.maxSpreadMeters != null) {
    reason =
      `按「${preset.name}」识别：${days} 天内照片` +
      (seg.placeGroupCount > 1 ? `集中在约 ${Math.round(seg.spreadMeters ?? 0)} 米范围内的 ${seg.placeGroupCount} 个地点` : '集中在同一个地点') +
      (peak ? `，${peak.windowHours} 小时内最多拍了 ${peak.photos} 张` : '') +
      countNote
  } else if (params.awayOnly) {
    reason =
      `按「${preset.name}」识别：在常驻地以外 ${days} 天，其中 ${seg.awayDays} 天以外地照片为主` +
      (seg.unknownDays ? `，${seg.unknownDays} 天没有 GPS、夹在中间一并归入` : '') +
      countNote
  } else {
    reason = `按「${preset.name}」识别：${activeDays === days ? `${days} 天都有照片` : `${days} 天里有 ${activeDays} 天有照片`}${countNote}`
  }

  const ids = matched.map((p) => p.id)
  const edited = matched.filter((p) => p.edited)
  const previewPhotoIds = spread(edited.length ? edited : matched, 3).map((p) => p.id)

  let coveredBy: Draft['coveredBy'] = null
  for (const a of ctx.albums()) {
    // 记了来源的相册只盖住同一预设给出的建议；来源为空的（手动建的、拆分复制的、老相册）盖住任何预设的建议
    if (a.sourcePresetIds && !a.sourcePresetIds.includes(preset.id)) continue
    const r = overlapRate(ids, a.members)
    if (r >= HIDE_OVERLAP && (!coveredBy || r > coveredBy.overlap)) coveredBy = { albumId: a.id, name: a.name, overlap: round2(r) }
  }
  let dismissed: Draft['dismissed'] = null
  for (const d of ctx.dismissed()) {
    if (d.presetId !== preset.id) continue
    const r = overlapRate(ids, d.ids)
    if (r >= HIDE_OVERLAP && (!dismissed || r > dismissed.overlap)) dismissed = { id: d.id, dismissedAt: d.dismissedAt, overlap: round2(r) }
  }

  const draftId = crypto.createHash('sha1').update(`${preset.id}|${JSON.stringify(filter)}`).digest('hex').slice(0, 10)
  return {
    draftId,
    presetId: preset.id,
    presetName: preset.name,
    title,
    reason,
    dateFrom: seg.dateFrom,
    dateTo: seg.dateTo,
    photoCount: matched.length,
    countedPhotos: counted.length,
    editedCount: edited.length,
    cities,
    suggestedFilter: filter,
    previewPhotoIds,
    metrics: {
      days,
      activeDays,
      awayDays: seg.awayDays,
      unknownDays: seg.unknownDays,
      spreadMeters: seg.spreadMeters == null ? null : Math.round(seg.spreadMeters),
      placeGroupCount: seg.placeGroupCount,
      densePeak: peak,
      topCities: topCitiesAll.slice(0, 5),
      topPlaces: topPlaces.slice(0, 5),
    },
    coveredBy,
    dismissed,
  }
}

// ---------- 对外接口 ----------

function asBody(v: unknown): Record<string, unknown> {
  if (v == null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, '请求体必须是 JSON 对象')
  return v as Record<string, unknown>
}

function assertKeys(body: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new ApiError(400, `不认识的字段：${k}（可用：${allowed.join('、')}）`)
}

function checkBool(v: unknown, name: string): boolean {
  if (v == null) return false
  if (typeof v !== 'boolean') throw new ApiError(400, `${name} 必须是 true 或 false`)
  return v
}

type Run = { preset: Preset; params: PresetParams; overridden: boolean }

/** 要跑哪些预设：给了 presetId 只跑它（停用的也可以，并可临时覆盖参数）；没给就跑全部启用的 */
function resolveRuns(body: Record<string, unknown>): Run[] {
  if (body.presetId == null) {
    if (body.overrides != null) throw new ApiError(400, '临时覆盖参数（overrides）需要同时指定 presetId')
    return listPresets()
      .filter((p) => p.enabled)
      .map((p) => ({ preset: p, params: p.params, overridden: false }))
  }
  if (typeof body.presetId !== 'string') throw new ApiError(400, 'presetId 必须是字符串')
  const preset = getPreset(body.presetId)
  const params = mergePresetParams(preset.params, body.overrides)
  return [{ preset, params, overridden: body.overrides != null && JSON.stringify(params) !== JSON.stringify(preset.params) }]
}

export type SuggestionGroup = {
  preset: { id: string; name: string; builtin: boolean; enabled: boolean }
  params: PresetParams // 实际使用的参数（含临时覆盖）
  overridden: boolean
  notice: string | null
  drafts: Draft[]
  hidden: { coveredByAlbums: number; dismissed: number }
}

function toGroup(run: Run, r: DetectResult, includeDismissed: boolean): SuggestionGroup {
  const visible = r.drafts.filter((d) => !d.coveredBy && (includeDismissed || !d.dismissed))
  return {
    preset: { id: run.preset.id, name: run.preset.name, builtin: run.preset.builtin, enabled: run.preset.enabled },
    params: run.params,
    overridden: run.overridden,
    notice: r.notice,
    drafts: visible,
    hidden: { coveredByAlbums: r.drafts.filter((d) => d.coveredBy).length, dismissed: includeDismissed ? 0 : r.drafts.filter((d) => !d.coveredBy && d.dismissed).length },
  }
}

/**
 * 获取建议（只读）：{ presetId?, overrides?, includeDismissed? }。
 * 结果按预设分组；与已有相册重合的草稿总是隐藏，已忽略的默认隐藏（includeDismissed 时带 dismissed 标记一起列出）
 */
export function querySuggestions(input: unknown): { residence: string[]; groups: SuggestionGroup[] } {
  const body = asBody(input)
  assertKeys(body, ['presetId', 'overrides', 'includeDismissed'])
  const includeDismissed = checkBool(body.includeDismissed, 'includeDismissed')
  const runs = resolveRuns(body)
  const ctx = new Context()
  return { residence: ctx.residence, groups: runs.map((run) => toGroup(run, detect(run.preset, run.params, ctx), includeDismissed)) }
}

/** 每个预设现在能给出几条（可见的）建议；预设列表 ?withCount=1 用 */
export function countSuggestions(presets: Preset[]): Map<string, number> {
  const ctx = new Context()
  const out = new Map<string, number>()
  for (const p of presets) out.set(p.id, detect(p, p.params, ctx).drafts.filter((d) => !d.coveredBy && !d.dismissed).length)
  return out
}

/**
 * 预设表单的实时预览（只读）：{ presetId?, params? }。
 * 给 presetId 时 params 是叠加在它当前参数上的部分修改，并按它的忽略记录去重；不给时 params 必须是完整的一组
 */
export function previewPreset(input: unknown) {
  const body = asBody(input)
  assertKeys(body, ['presetId', 'params'])
  let preset: PresetLike = { id: '', name: '预览' }
  let params: PresetParams
  if (body.presetId != null) {
    if (typeof body.presetId !== 'string') throw new ApiError(400, 'presetId 必须是字符串')
    const p = getPreset(body.presetId)
    preset = p
    params = mergePresetParams(p.params, body.params)
  } else {
    params = validatePresetParams(body.params)
  }
  const r = detect(preset, params, new Context())
  const visible = r.drafts.filter((d) => !d.coveredBy && !d.dismissed)
  return {
    params,
    notice: r.notice,
    draftCount: visible.length,
    hidden: { coveredByAlbums: r.drafts.filter((d) => d.coveredBy).length, dismissed: r.drafts.filter((d) => !d.coveredBy && d.dismissed).length },
    drafts: visible.map((d) => ({ draftId: d.draftId, title: d.title, dateFrom: d.dateFrom, dateTo: d.dateTo, photoCount: d.photoCount, reason: d.reason })),
  }
}

/** 按 id 找草稿（包括被隐藏的），找不到 404 */
function findDrafts(body: Record<string, unknown>, ids: string[]): { drafts: Draft[]; runs: Run[]; ctx: Context } {
  const runs = resolveRuns(body)
  const ctx = new Context()
  const all = new Map<string, Draft>()
  for (const run of runs) for (const d of detect(run.preset, run.params, ctx).drafts) all.set(d.draftId, d)
  const missing = ids.filter((id) => !all.has(id))
  if (missing.length) {
    throw new ApiError(
      404,
      `找不到草稿：${missing.join('、')}。草稿是实时计算的，照片、常驻地或预设参数变了之后 id 会变；获取建议时用过 presetId / 临时覆盖参数的，确认时也要带上同样的参数`,
    )
  }
  return { drafts: ids.map((id) => all.get(id)!), runs, ctx }
}

function checkDraftId(v: unknown, name = 'draftId'): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{10}$/.test(v)) throw new ApiError(400, `${name} 必须是 10 位草稿 id`)
  return v
}

function textOrUndefined(v: unknown, name: string): string | undefined {
  if (v == null) return undefined
  if (typeof v !== 'string') throw new ApiError(400, `${name} 必须是字符串`)
  return v
}

export type ConfirmResult =
  | { dryRun: true; draft: Draft; wouldCreate: { name: string; description: string | null; filter: PhotoFilter }; preview: ReturnType<typeof previewFilter> }
  | { draft: Draft; album: AlbumSummary }

/** 确认草稿：用草稿的筛选条件新建正式相册（记下来源预设），名称默认用建议名。{ draftId, name?, description?, coverPhotoId?, presetId?, overrides?, dryRun? } */
export function confirmDraft(input: unknown): ConfirmResult {
  const body = asBody(input)
  assertKeys(body, ['draftId', 'name', 'description', 'coverPhotoId', 'presetId', 'overrides', 'dryRun'])
  const id = checkDraftId(body.draftId)
  const name = textOrUndefined(body.name, 'name')
  if (name != null && !name.trim()) throw new ApiError(400, '相册名称不能为空')
  const description = textOrUndefined(body.description, 'description')
  const dryRun = checkBool(body.dryRun, 'dryRun')
  const { drafts } = findDrafts(body, [id])
  const draft = drafts[0]
  const albumBody = { name: name ?? draft.title, description: description ?? null, filter: draft.suggestedFilter }
  if (dryRun) {
    return { dryRun: true, draft, wouldCreate: { name: albumBody.name.trim(), description: albumBody.description, filter: draft.suggestedFilter }, preview: previewFilter({ filter: draft.suggestedFilter, limit: 0 }) }
  }
  return { draft, album: createAlbum({ ...albumBody, coverPhotoId: body.coverPhotoId }, [draft.presetId]) }
}

export type BatchConfirmItem = { draft: Draft; album: AlbumSummary }
export type BatchConfirmDryItem = {
  draft: Draft
  wouldCreate: { name: string; description: string | null; filter: PhotoFilter }
  preview: ReturnType<typeof previewFilter>
}
export type BatchConfirmResult =
  | { dryRun: true; items: BatchConfirmDryItem[] }
  | { items: BatchConfirmItem[] }

/**
 * 批量确认草稿：每条草稿各自按自己的建议名和筛选条件新建一本正式相册（记下来源预设）。
 * { items: [{ draftId, presetId?, overrides?, name?, description? }], dryRun? }
 * 所有项在一个事务里完成，任意一条失效则整批不写入。支持跨预设且各自带不同的临时覆盖参数。
 */
export function batchConfirmDrafts(input: unknown): BatchConfirmResult {
  const body = asBody(input)
  assertKeys(body, ['items', 'dryRun'])
  if (!Array.isArray(body.items) || !body.items.length) throw new ApiError(400, 'items 必须是非空数组')
  if (body.items.length > 200) throw new ApiError(400, '一次最多批量收入 200 条建议')
  const dryRun = checkBool(body.dryRun, 'dryRun')

  const ctx = new Context()
  const cache = new Map<string, Map<string, Draft>>()
  const lookup = (itemBody: Record<string, unknown>, id: string): Draft => {
    const scopeKey = JSON.stringify({ p: itemBody.presetId ?? null, o: itemBody.overrides ?? null })
    let map = cache.get(scopeKey)
    if (!map) {
      map = new Map()
      for (const run of resolveRuns(itemBody)) {
        for (const d of detect(run.preset, run.params, ctx).drafts) map.set(d.draftId, d)
      }
      cache.set(scopeKey, map)
    }
    const found = map.get(id)
    if (!found) {
      throw new ApiError(
        404,
        `找不到草稿：${id}。草稿是实时计算的，照片、常驻地或预设参数变了之后 id 会变；获取建议时用过 presetId / 临时覆盖参数的，确认时也要带上同样的参数`,
      )
    }
    return found
  }

  const seen = new Set<string>()
  const resolved: { draft: Draft; name: string; description: string | null }[] = []
  for (const raw of body.items) {
    const item = asBody(raw)
    assertKeys(item, ['draftId', 'presetId', 'overrides', 'name', 'description'])
    const id = checkDraftId(item.draftId)
    const name = textOrUndefined(item.name, 'name')
    if (name != null && !name.trim()) throw new ApiError(400, '相册名称不能为空')
    const description = textOrUndefined(item.description, 'description')
    const draft = lookup(item, id)
    const dedupKey = `${draft.presetId}:${draft.draftId}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    resolved.push({ draft, name: (name ?? draft.title).trim(), description: description ?? null })
  }

  if (dryRun) {
    return {
      dryRun: true,
      items: resolved.map(({ draft, name, description }) => ({
        draft,
        wouldCreate: { name, description, filter: draft.suggestedFilter },
        preview: previewFilter({ filter: draft.suggestedFilter, limit: 0 }),
      })),
    }
  }

  const items = getDB().transaction(() =>
    resolved.map(({ draft, name, description }) => ({
      draft,
      album: createAlbum({ name, description, filter: draft.suggestedFilter }, [draft.presetId]),
    })),
  )()
  return { items }
}

/** 合并几条草稿为一本相册（来源预设记这几条草稿预设的并集）：{ draftIds（至少 2 个）, name, description?, presetId?, overrides?, dryRun? } */
export function mergeDrafts(input: unknown) {
  const body = asBody(input)
  assertKeys(body, ['draftIds', 'name', 'description', 'presetId', 'overrides', 'dryRun'])
  if (!Array.isArray(body.draftIds) || body.draftIds.length < 2) throw new ApiError(400, 'draftIds 至少要有 2 个草稿 id')
  const ids = [...new Set(body.draftIds.map((x) => checkDraftId(x, 'draftIds 的每一项')))]
  if (ids.length < 2) throw new ApiError(400, 'draftIds 至少要有 2 个不同的草稿 id')
  if (typeof body.name !== 'string' || !body.name.trim()) throw new ApiError(400, '合并需要给出相册名称（name）')
  const description = textOrUndefined(body.description, 'description')
  const dryRun = checkBool(body.dryRun, 'dryRun')
  const { drafts, ctx } = findDrafts(body, ids)

  const inDrafts = new Set(drafts.flatMap((d) => ctx.matched(d.suggestedFilter)))
  const merged = ctx.photos.filter((p) => inDrafts.has(p))
  const total = merged.length
  const editedCount = merged.filter((p) => p.edited).length
  const dateFrom = merged[0]?.day ?? null
  const dateTo = merged[merged.length - 1]?.day ?? null
  const albumName = body.name.trim()
  const albumDescription = description?.trim() || null

  if (dryRun) {
    return {
      dryRun: true as const,
      drafts,
      wouldCreate: { name: albumName, description: albumDescription, filter: null as PhotoFilter | null, photoCount: total },
      preview: { total, editedCount, dateFrom, dateTo, sample: [] },
    }
  }

  const photoIds = merged.map((p) => p.id)
  const album = getDB().transaction(() => {
    const created = createAlbum({ name: albumName, description: albumDescription, filter: null }, drafts.map((d) => d.presetId))
    for (let i = 0; i < photoIds.length; i += 20000) {
      addPhotos(created.id, { ids: photoIds.slice(i, i + 20000) })
    }
    return getAlbum(created.id)
  })()
  return { drafts, album }
}

export type DismissedSuggestion = { id: number; presetId: string; title: string; dateFrom: string; dateTo: string; filter: PhotoFilter; dismissedAt: string }

function toDismissed(r: DismissedRow): DismissedSuggestion {
  let filter: PhotoFilter = {}
  try {
    filter = validateFilter(JSON.parse(r.filter))
  } catch {
    // 记录损坏时给空条件
  }
  return { id: r.id, presetId: r.presetId, title: r.title, dateFrom: r.dateFrom, dateTo: r.dateTo, filter, dismissedAt: r.dismissedAt }
}

/** 忽略草稿：记下它的范围，之后同一预设下与它的照片大部分重合的草稿默认不再出现。{ draftId, presetId?, overrides? } */
export function dismissDraft(input: unknown): { dismissed: DismissedSuggestion; draft: Draft } {
  const body = asBody(input)
  assertKeys(body, ['draftId', 'presetId', 'overrides'])
  const id = checkDraftId(body.draftId)
  const { drafts } = findDrafts(body, [id])
  const d = drafts[0]
  const db = getDB()
  if (d.dismissed) {
    const row = db.prepare('SELECT * FROM dismissed_suggestions WHERE id = ?').get(d.dismissed.id) as DismissedRow
    return { dismissed: toDismissed(row), draft: d }
  }
  const r = db
    .prepare('INSERT INTO dismissed_suggestions (presetId, title, dateFrom, dateTo, filter, dismissedAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(d.presetId, d.title, d.dateFrom, d.dateTo, JSON.stringify(d.suggestedFilter), new Date().toISOString())
  const row = db.prepare('SELECT * FROM dismissed_suggestions WHERE id = ?').get(r.lastInsertRowid) as DismissedRow
  return { dismissed: toDismissed(row), draft: d }
}

/** 已忽略的草稿，新的在前；可按预设筛选 */
export function listDismissed(presetId?: string): DismissedSuggestion[] {
  const db = getDB()
  const rows = (presetId
    ? db.prepare('SELECT * FROM dismissed_suggestions WHERE presetId = ? ORDER BY id DESC').all(presetId)
    : db.prepare('SELECT * FROM dismissed_suggestions ORDER BY id DESC').all()) as DismissedRow[]
  return rows.map(toDismissed)
}

/** 取消忽略：删掉这条记录，对应的草稿重新出现 */
export function restoreDismissed(id: number): { restored: true; dismissed: DismissedSuggestion } {
  const db = getDB()
  const row = db.prepare('SELECT * FROM dismissed_suggestions WHERE id = ?').get(id) as DismissedRow | undefined
  if (!row) throw new ApiError(404, '这条忽略记录不存在')
  db.prepare('DELETE FROM dismissed_suggestions WHERE id = ?').run(id)
  return { restored: true, dismissed: toDismissed(row) }
}
