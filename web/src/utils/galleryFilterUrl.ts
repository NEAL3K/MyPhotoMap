/**
 * 画廊筛选条件的网址查询参数编解码（纯函数，无 Vue 依赖，便于直接单测）。
 * - 全部使用重复参数键表达数组，路径、地名、镜头名含逗号、斜杠、冒号、空格也能无损往返。
 * - 一般忽略非法值。地点组收录范围或焦距条件损坏时中止解析，避免扩大筛选范围。
 */
import { checkPlaceScopes, cleanFilter, InvalidPlaceScopeError } from './filterSummary'
import { InvalidFocalRangeError, parseRangeQuery } from './focalRanges'
import { pathCompareKey } from './folderPath'
import { uniqueTags } from './photoTags'
import type { CameraLens, DateRange, FocalBandKey, LightSlotKey, OrientationKey, PhotoFilter } from './suggestionsApi'

type QueryValue = string | null | undefined
export type QueryRecord = Record<string, QueryValue | QueryValue[]>

export const FILTER_QUERY_KEYS = [
  'folder',
  'date',
  'dateFrom',
  'dateTo',
  'country',
  'city',
  'place',
  'pg',
  'pgs',
  'brand',
  'cam',
  'cl',
  'lens',
  'focal',
  'fmin',
  'fmax',
  'frange',
  'slot',
  'ori',
  'edited',
  'star',
  'tag',
  'raw',
  'file',
  'name',
] as const

const FOCAL_BAND_SET = new Set<FocalBandKey>(['ultra', 'wide', 'standard', 'mid-tele', 'tele'])
const SLOT_SET = new Set<LightSlotKey>(['dawn', 'morning', 'afternoon', 'dusk', 'night'])
const ORIENT_SET = new Set<OrientationKey>(['landscape', 'portrait', 'square'])
const FILTER_KEY_SET = new Set<string>(FILTER_QUERY_KEYS)

function toStrings(v: QueryValue | QueryValue[] | undefined): string[] {
  if (v == null) return []
  const arr = Array.isArray(v) ? v : [v]
  const out: string[] = []
  for (const x of arr) {
    if (typeof x === 'string') {
      const t = x.trim()
      if (t) out.push(t)
    }
  }
  return out
}

function uniqueStrings(list: string[]): string[] | undefined {
  const out: string[] = []
  for (const x of list) if (!out.includes(x)) out.push(x)
  return out.length ? out : undefined
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

function parseDateRanges(list: string[]): DateRange[] | undefined {
  const out: DateRange[] = []
  for (const raw of list) {
    if (raw.includes('..')) {
      const [a, b] = raw.split('..')
      if (isValidIsoDate(a) && isValidIsoDate(b)) {
        out.push(a <= b ? { from: a, to: b } : { from: b, to: a })
      }
    } else if (isValidIsoDate(raw)) {
      out.push({ from: raw, to: raw })
    }
  }
  return out.length ? out : undefined
}

function parseCameraLenses(list: string[]): CameraLens[] | undefined {
  const out: CameraLens[] = []
  for (const raw of list) {
    try {
      const obj = JSON.parse(raw)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue
      const camera = typeof obj.camera === 'string' ? obj.camera.trim() : ''
      if (!camera) continue
      const lenses = Array.isArray(obj.lenses)
        ? uniqueStrings(obj.lenses.filter((x: unknown): x is string => typeof x === 'string' && !!x.trim()).map((x: string) => x.trim()))
        : undefined
      const noLens = obj.noLens === true
      if (!lenses && !noLens) continue
      out.push({
        camera,
        ...(lenses ? { lenses } : {}),
        ...(noLens ? { noLens: true } : {}),
      })
    } catch {
      /* 忽略损坏的参数 */
    }
  }
  return out.length ? out : undefined
}

function parseFocalNum(v: QueryValue | QueryValue[] | undefined): number | undefined {
  const first = toStrings(v)[0]
  if (first == null) return undefined
  const n = Number(first)
  if (!Number.isFinite(n) || n < 0 || n > 10000) return undefined
  return Math.round(n)
}

/** 把 PhotoFilter 编码为查询参数对象（空条件返回空对象） */
export function encodeFilterQuery(filter: PhotoFilter | null | undefined): Record<string, string | string[]> {
  const f = cleanFilter(filter)
  const q: Record<string, string | string[]> = {}
  const putList = (key: string, vals: string[] | undefined) => {
    if (!vals?.length) return
    q[key] = vals.length === 1 ? vals[0] : [...vals]
  }

  putList('folder', f.folders)
  if (f.dateRanges?.length) {
    putList('date', f.dateRanges.map((r) => (r.from === r.to ? r.from : `${r.from}..${r.to}`)))
  }
  if (f.dateFrom) q.dateFrom = f.dateFrom
  if (f.dateTo) q.dateTo = f.dateTo
  putList('country', f.countries)
  putList('city', f.cities)
  putList('place', f.placeNames)
  if (f.placeGroupIds?.length) putList('pg', f.placeGroupIds.map(String))
  if (f.placeGroupScopes) q.pgs = JSON.stringify(f.placeGroupScopes)
  putList('brand', f.cameraBrands)
  putList('cam', f.cameras)
  if (f.cameraLenses?.length) {
    putList('cl', f.cameraLenses.map((c) => JSON.stringify(c)))
  }
  putList('lens', f.lenses)
  putList('focal', f.focalBands)
  if (f.focalRanges?.length) {
    putList('frange', f.focalRanges.map(r => `${r.min ?? ''}..${r.max ?? ''}`))
  } else if (!f.focalBands?.length) {
    if (f.focalMin != null) q.fmin = String(f.focalMin)
    if (f.focalMax != null) q.fmax = String(f.focalMax)
  }
  putList('slot', f.timeSlots)
  putList('ori', f.orientations)
  if (f.edited === true) q.edited = '1'
  else if (f.edited === false) q.edited = '0'
  if (f.rating != null) q.star = String(f.rating)
  putList('tag', f.tags)
  if (f.hasRaw) q.raw = '1'
  putList('file', f.fileNames)
  putList('name', f.pathNames)
  return q
}

export { InvalidPlaceScopeError }

// 组号和收录范围都只属于原库，后退时也不能把旧组号解释成新地点。
export function withoutPlaceGroups(filter: PhotoFilter): PhotoFilter {
  const { placeGroupIds, placeGroupScopes, ...rest } = filter
  return rest
}

/** 画廊与离开草稿前的判断共用同一份解析结果类型；不能把损坏的范围当成空条件。 */
export function readGalleryFilter(query: QueryRecord, database?: string | null, source?: unknown): PhotoFilter | InvalidPlaceScopeError | InvalidFocalRangeError {
  try {
    const filter = decodeFilterQuery(query)
    return database && source && source !== database ? withoutPlaceGroups(filter) : filter
  } catch (e) {
    if (e instanceof InvalidPlaceScopeError || e instanceof InvalidFocalRangeError) return e
    throw e
  }
}

// pg 可以同时选整组和受限组，只有 pgs 中列出的组才受限。不能跳过损坏的条目，
// 否则同一个 pg 就会从只选几张变成全选。旧网址没有 pgs，仍按原来的整组处理。
function parsePlaceScopes(value: QueryRecord[string], groups: number[]): PhotoFilter['placeGroupScopes'] {
  if (typeof value !== 'string') throw new InvalidPlaceScopeError()
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new InvalidPlaceScopeError()
  }
  return checkPlaceScopes(parsed, groups)
}

/** 把查询参数对象解码为 PhotoFilter。地点组范围或焦距条件损坏时抛出相应错误。 */
export function decodeFilterQuery(query: QueryRecord): PhotoFilter {
  const f: PhotoFilter = {}
  const folderRaw = toStrings(query.folder)
  const folders: string[] = []
  const seenFolders = new Set<string>()
  for (const raw of folderRaw) {
    const k = pathCompareKey(raw)
    if (!k || seenFolders.has(k)) continue
    seenFolders.add(k)
    folders.push(raw)
  }
  if (folders.length) f.folders = folders

  const dateRanges = parseDateRanges(toStrings(query.date))
  if (dateRanges) f.dateRanges = dateRanges
  const dateFrom = toStrings(query.dateFrom).find(isValidIsoDate)
  const dateTo = toStrings(query.dateTo).find(isValidIsoDate)
  if (dateFrom && dateTo && dateFrom > dateTo) {
    f.dateFrom = dateTo
    f.dateTo = dateFrom
  } else {
    if (dateFrom) f.dateFrom = dateFrom
    if (dateTo) f.dateTo = dateTo
  }

  const countries = uniqueStrings(toStrings(query.country))
  if (countries) f.countries = countries
  const cities = uniqueStrings(toStrings(query.city))
  if (cities) f.cities = cities
  const placeNames = uniqueStrings(toStrings(query.place))
  if (placeNames) f.placeNames = placeNames
  const pgIds: number[] = []
  for (const s of toStrings(query.pg)) {
    const n = Number(s)
    if (Number.isInteger(n) && n > 0 && !pgIds.includes(n)) pgIds.push(n)
  }
  if (pgIds.length) f.placeGroupIds = pgIds
  if ('pgs' in query) f.placeGroupScopes = parsePlaceScopes(query.pgs, pgIds)

  const brands = uniqueStrings(toStrings(query.brand))
  if (brands) f.cameraBrands = brands
  const cams = uniqueStrings(toStrings(query.cam))
  if (cams) f.cameras = cams
  const cl = parseCameraLenses(toStrings(query.cl))
  if (cl) f.cameraLenses = cl
  const lenses = uniqueStrings(toStrings(query.lens))
  if (lenses) f.lenses = lenses

  const focalBands = uniqueStrings(toStrings(query.focal).filter((x): x is FocalBandKey => FOCAL_BAND_SET.has(x as FocalBandKey))) as FocalBandKey[] | undefined
  if (query.frange !== undefined) {
    if (query.focal !== undefined || query.fmin !== undefined || query.fmax !== undefined) throw new InvalidFocalRangeError('网址中的焦段条件冲突')
    Object.assign(f, parseRangeQuery(Array.isArray(query.frange) ? query.frange : [query.frange]))
  } else if (focalBands) {
    f.focalBands = focalBands
  } else {
    let fmin = parseFocalNum(query.fmin)
    let fmax = parseFocalNum(query.fmax)
    if ((query.fmin !== undefined && fmin == null) || (query.fmax !== undefined && fmax == null) ||
        (query.focal !== undefined && fmin == null && fmax == null)) throw new InvalidFocalRangeError()
    if (fmin != null && fmax != null && fmin > fmax) {
      ;[fmin, fmax] = [fmax, fmin]
    }
    if (fmin != null) f.focalMin = fmin
    if (fmax != null) f.focalMax = fmax
  }

  const slots = uniqueStrings(toStrings(query.slot).filter((x): x is LightSlotKey => SLOT_SET.has(x as LightSlotKey))) as LightSlotKey[] | undefined
  if (slots) f.timeSlots = slots

  const orients = uniqueStrings(toStrings(query.ori).filter((x): x is OrientationKey => ORIENT_SET.has(x as OrientationKey))) as OrientationKey[] | undefined
  if (orients) f.orientations = orients

  const edited = toStrings(query.edited)[0]
  if (edited === '1' || edited === 'true') f.edited = true
  else if (edited === '0' || edited === 'false') f.edited = false

  const star = toStrings(query.star)[0]
  if (star && /^[0-5]$/.test(star)) f.rating = Number(star)

  const tags = uniqueTags(toStrings(query.tag))
  if (tags.length) f.tags = tags

  if (toStrings(query.raw)[0] === '1') f.hasRaw = true

  // 超过服务端长度上限的值忽略；只差大小写的算同一项（与服务端一致）
  for (const [key, field] of [['file', 'fileNames'], ['name', 'pathNames']] as const) {
    const all = toStrings(query[key]).filter((x) => x.length <= 255)
    const names = all.filter((x, i) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
    if (names.length) f[field] = names
  }

  return f
}

/** 将新的筛选条件合并到当前路由查询参数里，保留无关的非筛选参数 */
export function mergeFilterIntoQuery(currentQuery: QueryRecord, filter: PhotoFilter): Record<string, string | string[]> {
  const next: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(currentQuery)) {
    if (FILTER_KEY_SET.has(k) || v == null) continue
    if (Array.isArray(v)) {
      const strs = v.filter((x): x is string => typeof x === 'string')
      if (strs.length === 1) next[k] = strs[0]
      else if (strs.length > 1) next[k] = strs
    } else {
      next[k] = v
    }
  }
  return { ...next, ...encodeFilterQuery(filter) }
}
