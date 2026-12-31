import { ApiError } from '../utils/apiError'
import { folderCompareKey, folderPrefixOf, normalizeFolderPath } from '../utils/folderPath'
import {
  FOCAL_BAND_KEYS,
  LIGHT_SLOT_KEYS,
  ORIENTATION_KEYS,
  tagKey,
  uniqueTags,
  type FocalBandKey,
  type LightSlotKey,
  type OrientationKey,
} from './filterDefs'

/**
 * 照片筛选条件：照片查询、统计、相册规则共用的唯一定义。
 * 不同维度之间是“并且”，同一维度内的多个值是“或者”（fileNames、pathNames 例外：几个都要符合）。
 * 地点维度（countries / cities / placeNames / placeGroupIds）内部各层级之间也是“或者”；
 * 器材维度：cameraBrands / cameras / cameraLenses 之间是“或者”（品牌下的全部相机、整台相机、相机配某些镜头），
 * 旧条件 lenses 与它们是“并且”（所以旧的 cameras + lenses 仍表示“这些相机配这些镜头”）；
 * 没有任何条件（空对象 / 未提供）= 不限制。
 */
export type DateRange = { from: string; to: string }
export type FocalRange = { min?: number; max?: number }

/** 相机 + 镜头组合：lenses 与 noLens 至少有一项；noLens = 这台相机没有镜头信息的照片 */
export type CameraLens = { camera: string; lenses?: string[]; noLens?: boolean }

export type PhotoFilter = {
  dateFrom?: string // YYYY-MM-DD，含当天；按“一天”规则（拍摄地当地日期，见 days.ts）
  dateTo?: string // YYYY-MM-DD，含当天
  dateRanges?: DateRange[] // 多段日期区间（每段含起止当天；单天写 from === to）
  countries?: string[] // 国家，完全匹配
  placeGroupIds?: number[] // 地点组 id
  placeGroupScopes?: Record<number, string[] | { exclude: string[] }> // 数组只收指定照片；目标组只排除迁入的旧照
  placeNames?: string[] // 地名完全匹配：显示的名字，或被常用地点替换掉的原地名
  cities?: string[] // 城市
  edited?: boolean // true = 只要成片，false = 只要未识别为成片的
  rating?: number // 1～5 = 这么多星及以上，0 = 没打星
  tags?: string[] // 主人加的标签，完全匹配，有其中任意一个就算
  cameraBrands?: string[] // 相机品牌（EXIF Make 归一化后的显示名，如 Sony）：该品牌的所有相机
  cameras?: string[] // EXIF 相机型号（Model）完全匹配：这台相机的所有照片
  cameraLenses?: CameraLens[] // 相机 + 镜头组合：这台相机配这些镜头拍的照片
  lenses?: string[] // EXIF 镜头型号（LensModel）完全匹配；不限相机，与上面三项是“并且”（旧条件，界面不再写入）
  focalBands?: FocalBandKey[] // 旧五档、单段、多段三种写法互斥
  focalRanges?: FocalRange[]
  focalMin?: number // 最小焦距（mm，四舍五入整数比较，含）
  focalMax?: number // 最大焦距（mm，四舍五入整数比较，含）
  timeSlots?: LightSlotKey[] // 光线时段（拍摄地当地时间）
  orientations?: OrientationKey[] // 构图（按已转正的宽高比）
  folders?: string[] // 文件夹路径前缀（规范化绝对路径，含子文件夹，按目录边界匹配，多个之间为「或者」）
  hasRaw?: true // 有 RAW 文件的照片（同时有 JPG 的也算），不看是哪种后缀；不需要时不写这一项
  fileNames?: string[] // 文件名包含的文字（含扩展名，不分大小写，多个之间为「并且」，先后顺序不影响；JPG 和同名 RAW 的文件名都查；规则在 utils/fileName.ts）
  // 文件名或所在文件夹（从图库自己的那一层算起）的名字里包含的文字，其余同 fileNames。单独一个字段：已存的 fileNames 条件不会因此多出照片
  pathNames?: string[]
}

const KEYS = [
  'dateFrom',
  'dateTo',
  'dateRanges',
  'countries',
  'placeGroupIds',
  'placeGroupScopes',
  'placeNames',
  'cities',
  'edited',
  'rating',
  'tags',
  'cameraBrands',
  'cameras',
  'cameraLenses',
  'lenses',
  'focalBands',
  'focalRanges',
  'focalMin',
  'focalMax',
  'timeSlots',
  'orientations',
  'folders',
  'hasRaw',
  'fileNames',
  'pathNames',
] as const
const MAX_VALUES = 500 // 单个字段最多多少个取值，防止误传超大数组
const MAX_DATE_RANGES = 400
const MAX_TEXT = 200
const MAX_PATH_TEXT = 1000
const MAX_FILE_NAME_TEXT = 255 // 文件名的常见长度上限

const bad = (msg: string): never => {
  throw new ApiError(400, msg)
}

function checkDate(field: string, v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad(`${field} 必须是 YYYY-MM-DD 格式的日期`)
  const [y, m, d] = v.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return bad(`${field} 不是有效的日期：${v}`)
  return v
}

// 单个值也接受（等同只有一个元素的数组），方便命令行；空数组 / null 视为没有这项条件
function asList(field: string, v: unknown): unknown[] | undefined {
  if (v == null) return undefined
  const list = Array.isArray(v) ? v : [v]
  if (list.length > MAX_VALUES) bad(`${field} 最多 ${MAX_VALUES} 项`)
  return list.length ? list : undefined
}

function textList(field: string, v: unknown, maxLength = MAX_TEXT): string[] | undefined {
  const list = asList(field, v)
  if (!list) return undefined
  const out: string[] = []
  for (const x of list) {
    if (typeof x !== 'string') return bad(`${field} 的每一项都必须是字符串`)
    const t = x.trim()
    if (!t) return bad(`${field} 里不能有空字符串`)
    if (t.length > maxLength) return bad(`${field} 里的单项不能超过 ${maxLength} 个字符`)
    if (!out.includes(t)) out.push(t)
  }
  return out
}

/** 匹配不分大小写，只在大小写上不同的两项算同一项 */
function nameList(field: 'fileNames' | 'pathNames', v: unknown): string[] | undefined {
  const list = textList(field, v, MAX_FILE_NAME_TEXT)
  return list?.filter((x, i) => list.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
}

function folderList(v: unknown): string[] | undefined {
  const list = asList('folders', v)
  if (!list) return undefined
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of list) {
    if (typeof x !== 'string') return bad('folders 的每一项都必须是字符串')
    const norm = normalizeFolderPath(x)
    if (!norm) return bad('folders 里不能有空路径')
    if (norm.length > MAX_PATH_TEXT) return bad(`folders 里的单项不能超过 ${MAX_PATH_TEXT} 个字符`)
    const key = folderCompareKey(norm)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(norm)
    }
  }
  return out
}

function enumList<T extends string>(field: string, v: unknown, allowed: readonly T[]): T[] | undefined {
  const list = asList(field, v)
  if (!list) return undefined
  const out: T[] = []
  for (const x of list) {
    if (typeof x !== 'string' || !allowed.includes(x as T)) return bad(`${field} 的取值必须是 ${allowed.join(' / ')} 之一：${String(x)}`)
    if (!out.includes(x as T)) out.push(x as T)
  }
  return out
}

/** 相机 + 镜头组合：同一台相机的多条合并，镜头去重；至少要有镜头或 noLens 之一 */
function checkCameraLenses(v: unknown): CameraLens[] | undefined {
  const list = asList('cameraLenses', v)
  if (!list) return undefined
  const out: CameraLens[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return bad('cameraLenses 的每一项都必须是 { camera, lenses?, noLens? } 对象')
    const r = item as Record<string, unknown>
    for (const k of Object.keys(r)) if (!['camera', 'lenses', 'noLens'].includes(k)) bad(`cameraLenses 里有不认识的字段：${k}`)
    if (typeof r.camera !== 'string' || !r.camera.trim()) return bad('cameraLenses[].camera 必须是非空字符串')
    const camera = r.camera.trim()
    if (camera.length > MAX_TEXT) return bad(`cameraLenses[].camera 不能超过 ${MAX_TEXT} 个字符`)
    const lenses = textList('cameraLenses[].lenses', r.lenses)
    if (r.noLens != null && typeof r.noLens !== 'boolean') return bad('cameraLenses[].noLens 必须是 true 或 false')
    const noLens = r.noLens === true
    if (!lenses && !noLens) return bad(`cameraLenses 里的相机「${camera}」需要给出 lenses 或 noLens: true；要这台相机的全部照片请用 cameras`)
    let cur = out.find((x) => x.camera === camera)
    if (!cur) {
      cur = { camera }
      out.push(cur)
    }
    for (const l of lenses ?? []) {
      cur.lenses ??= []
      if (!cur.lenses.includes(l)) cur.lenses.push(l)
    }
    if (noLens) cur.noLens = true
  }
  return out
}

function checkFocalNumber(field: string, v: unknown): number | undefined {
  if (v == null || v === '') return undefined
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10000) return bad(`${field} 必须是 0 到 10000 之间的数字`)
  return Math.round(v)
}

// 与 web/src/utils/focalRanges.ts 的本地编辑和网址校验保持一致。
function checkFocalRanges(v: unknown): FocalRange[] {
  if (!Array.isArray(v) || !v.length || v.length > MAX_VALUES) return bad(`焦距范围应为 1 到 ${MAX_VALUES} 段`)
  const ranges: FocalRange[] = []
  for (const r of v) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => k !== 'min' && k !== 'max')) {
      return bad('焦距范围只能填写 min 和 max')
    }
    if (('min' in r && !Number.isInteger(r.min)) || ('max' in r && !Number.isInteger(r.max))) return bad('焦距范围请填写整数')
    let min = checkFocalNumber('min', r.min)
    let max = checkFocalNumber('max', r.max)
    if (min == null && max == null) return bad('每段焦距至少填写一端')
    if (min != null && max != null && min > max) [min, max] = [max, min]
    if (!ranges.some(x => x.min === min && x.max === max)) {
      ranges.push({ ...(min != null && { min }), ...(max != null && { max }) })
    }
  }
  return ranges
}

function checkDateRanges(v: unknown): DateRange[] | undefined {
  if (v == null) return undefined
  if (!Array.isArray(v)) return bad('dateRanges 必须是 { from, to } 对象数组')
  if (!v.length) return undefined
  if (v.length > MAX_DATE_RANGES) bad(`dateRanges 最多 ${MAX_DATE_RANGES} 段`)
  const out: DateRange[] = []
  for (const item of v) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return bad('dateRanges 的每一项都必须是 { from, to } 对象')
    const r = item as Record<string, unknown>
    const from = checkDate('dateRanges[].from', r.from)
    const to = checkDate('dateRanges[].to', r.to)
    if (from > to) bad(`dateRanges 的起始（${from}）不能晚于结束（${to}）`)
    out.push({ from, to })
  }
  // 排序并合并重叠或相邻的区间，保持入库规范、简洁
  out.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  const merged: DateRange[] = []
  for (const cur of out) {
    const prev = merged[merged.length - 1]
    if (!prev) {
      merged.push({ ...cur })
      continue
    }
    if (cur.from <= nextDay(prev.to)) {
      if (cur.to > prev.to) prev.to = cur.to
    } else {
      merged.push({ ...cur })
    }
  }
  return merged
}

function nextDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

/** 校验并规范化筛选条件；未知字段、非法取值抛出 400 的 ApiError。输出只含有取值的字段，顺序固定 */
export function validateFilter(input: unknown): PhotoFilter {
  if (input == null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) return bad('筛选条件必须是一个对象')
  const raw = input as Record<string, unknown>
  for (const k of Object.keys(raw)) {
    if (!(KEYS as readonly string[]).includes(k)) bad(`筛选条件里有不认识的字段：${k}（可用：${KEYS.join('、')}）`)
  }
  const f: PhotoFilter = {}

  const dateFrom = raw.dateFrom == null || raw.dateFrom === '' ? undefined : checkDate('dateFrom', raw.dateFrom)
  const dateTo = raw.dateTo == null || raw.dateTo === '' ? undefined : checkDate('dateTo', raw.dateTo)
  if (dateFrom && dateTo && dateFrom > dateTo) bad(`dateFrom（${dateFrom}）不能晚于 dateTo（${dateTo}）`)
  if (dateFrom) f.dateFrom = dateFrom
  if (dateTo) f.dateTo = dateTo

  const dateRanges = checkDateRanges(raw.dateRanges)
  if (dateRanges) f.dateRanges = dateRanges

  const countries = textList('countries', raw.countries)
  if (countries) f.countries = countries

  const ids = asList('placeGroupIds', raw.placeGroupIds)
  if (ids) {
    const out: number[] = []
    for (const x of ids) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x <= 0) return bad('placeGroupIds 的每一项都必须是正整数')
      if (!out.includes(x)) out.push(x)
    }
    f.placeGroupIds = out
  }
  // 画廊必须在发请求前拦截损坏的网址，镜像校验见 web/src/utils/filterSummary.ts。
  const scopes = raw.placeGroupScopes
  if (scopes !== undefined) {
    if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes) || !Object.keys(scopes).length) return bad('地点组的收录范围无效')
    for (const [key, scope] of Object.entries(scopes)) {
      const group = Number(key)
      if (String(group) !== key || !f.placeGroupIds?.includes(group)) return bad('地点组的收录范围无效')
      const include = Array.isArray(scope)
      const ids = include ? scope : scope && typeof scope === 'object' && Object.keys(scope).length === 1 && scope.exclude
      if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim())) return bad('地点组的照片编号无效')
      const unique = [...new Set<string>(ids)]
      f.placeGroupScopes ??= {}
      f.placeGroupScopes[group] = include ? unique : { exclude: unique }
    }
  }
  const placeNames = textList('placeNames', raw.placeNames)
  if (placeNames) f.placeNames = placeNames
  const cities = textList('cities', raw.cities)
  if (cities) f.cities = cities

  if (raw.edited != null) {
    if (typeof raw.edited !== 'boolean') bad('edited 必须是 true 或 false')
    f.edited = raw.edited as boolean
  }

  if (raw.rating != null) {
    if (!Number.isInteger(raw.rating) || (raw.rating as number) < 0 || (raw.rating as number) > 5) bad('rating 必须是 0 到 5 的整数，0 表示没打星')
    f.rating = raw.rating as number
  }

  const tags = textList('tags', raw.tags)
  if (tags) f.tags = uniqueTags(tags)

  const cameraBrands = textList('cameraBrands', raw.cameraBrands)
  if (cameraBrands) f.cameraBrands = cameraBrands
  const cameras = textList('cameras', raw.cameras)
  if (cameras) f.cameras = cameras
  const cameraLenses = checkCameraLenses(raw.cameraLenses)
  if (cameraLenses) f.cameraLenses = cameraLenses
  const lenses = textList('lenses', raw.lenses)
  if (lenses) f.lenses = lenses

  const focalBands = enumList('focalBands', raw.focalBands, FOCAL_BAND_KEYS)
  let focalMin = checkFocalNumber('focalMin', raw.focalMin)
  let focalMax = checkFocalNumber('focalMax', raw.focalMax)
  if (raw.focalRanges !== undefined) {
    if (focalBands || focalMin != null || focalMax != null) bad('多段焦距不能与焦段区间或单段范围混用')
    const ranges = checkFocalRanges(raw.focalRanges)
    if (ranges.length === 1) {
      focalMin = ranges[0].min
      focalMax = ranges[0].max
    } else f.focalRanges = ranges
  }
  if (focalMin != null && focalMax != null && focalMin > focalMax) {
    ;[focalMin, focalMax] = [focalMax, focalMin]
  }
  if (focalBands && (focalMin != null || focalMax != null)) {
    bad('focalBands 与 focalMin/focalMax 不能同时使用，请二选一')
  }
  if (focalBands) f.focalBands = focalBands
  if (focalMin != null) f.focalMin = focalMin
  if (focalMax != null) f.focalMax = focalMax

  const timeSlots = enumList('timeSlots', raw.timeSlots, LIGHT_SLOT_KEYS)
  if (timeSlots) f.timeSlots = timeSlots

  const orientations = enumList('orientations', raw.orientations, ORIENTATION_KEYS)
  if (orientations) f.orientations = orientations

  const folders = folderList(raw.folders)
  if (folders) f.folders = folders

  if (raw.hasRaw != null) {
    if (raw.hasRaw !== true) bad('hasRaw 只能是 true')
    f.hasRaw = true
  }

  for (const field of ['fileNames', 'pathNames'] as const) {
    const names = nameList(field, raw[field])
    if (names) f[field] = names
  }
  return f
}

/** 没有任何条件（不限制） */
export function isEmptyFilter(f: PhotoFilter | null | undefined): boolean {
  return !f || Object.keys(f).length === 0
}

// EXIF 是 JSON 文本，个别损坏的值会让 json_extract 报错，所以先判断是否合法
// 相机型号、镜头型号只从这两处取（去了首尾空格；条件里的值由 validateFilter 同样去掉，已存的条件带空格也对得上）
export const CAMERA_SQL = (a = 'p') => `gear_text(CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.Model') END)`
export const LENS_SQL = (a = 'p') => `gear_text(CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.LensModel') END)`
/** 相机品牌（Make 归一化后的显示名；SQL 函数 camera_brand 在 db.ts 注册，实现在 filterDefs.ts） */
export const BRAND_SQL = (a = 'p') => `camera_brand((CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.Make') END), ${CAMERA_SQL(a)})`
/** 「未记录镜头」：没有镜头型号这个字段，或只有空格 */
export const NO_LENS_SQL = (a = 'p') => `${LENS_SQL(a)} IS NULL`
/** 照片所属的“一天”（SQL 函数 local_day 在 db.ts 注册，实现是 days.ts 的同一个函数） */
export const DAY_SQL = (a = 'p') => `local_day(${a}.dateTaken)`
/** 比较先后用的时刻（SQL 函数 taken_ms 在 db.ts 注册，实现是 days.ts 的 takenMs）。按时间排序一律用它，不直接排钟点 */
export const TAKEN_SQL = (a = 'p') => `taken_ms(${a}.dateTaken, ${a}.tzOffset)`
const FOCAL_LENGTH_SQL = (a: string) => `(CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.FocalLength') END)`
export const FOCAL_MM_SQL = (a = 'p') => `focal_mm(${FOCAL_LENGTH_SQL(a)})`
export const FOCAL_BAND_SQL = (a = 'p') => `focal_band(${FOCAL_LENGTH_SQL(a)})`
/** 有没有 RAW 文件（SQL 函数 has_raw 在 db.ts 注册，实现在 utils/rawFile.ts） */
export const HAS_RAW_SQL = (a = 'p') => `has_raw(${a}.storageKey, ${a}.rawKey)`
export const LIGHT_SLOT_SQL = (a = 'p') => `light_slot(${a}.dateTaken)`
export const ORIENTATION_SQL = (a = 'p') => `photo_orientation(${a}.width, ${a}.height, ${a}.aspectRatio)`

export type FilterDim = 'date' | 'place' | 'gear' | 'focal' | 'slot' | 'orientation' | 'edited' | 'rating' | 'tag' | 'folder' | 'raw' | 'name' | 'path'

/** 一个维度的条件；fileNames、pathNames 几个都要符合，所以每个单独一项（value 是那一个文字） */
export type FilterClause = { dim: FilterDim; where: string; params: unknown[]; value?: string }

/**
 * 把筛选条件按维度转成参数化的条件片段（作用于 photos 表，别名默认 p），项与项之间是“并且”。传入应是 validateFilter 的结果。
 * 这是“一张照片是否符合筛选条件”的唯一实现：照片查询、统计、相册成员规则（经 filterToSql）、分面计数、自动建议都用它。
 * 第二份只有相册内页的临时筛选（web/src/utils/albumFilter.ts 的 matchesFilter：对已读进来的照片当场判断，
 * 点一下不等请求），两边由 server/test/filter-single-source.test.ts 比对
 */
export function filterClauses(filter: PhotoFilter | null | undefined, alias = 'p'): FilterClause[] {
  const f = filter ?? {}
  const out: FilterClause[] = []
  let conds: string[] = []
  let params: unknown[] = []
  /** 把攒下的条件收成一项 */
  const end = (dim: FilterDim) => {
    if (conds.length) out.push({ dim, where: conds.length === 1 ? conds[0] : `(${conds.join(' AND ')})`, params })
    conds = []
    params = []
  }
  const inList = (expr: string, values: unknown[], target = conds) => {
    target.push(`${expr} IN (${values.map(() => '?').join(',')})`)
    params.push(...values)
  }

  const day = DAY_SQL(alias)
  if (f.dateFrom && f.dateTo) {
    conds.push(`${day} BETWEEN ? AND ?`)
    params.push(f.dateFrom, f.dateTo)
  } else if (f.dateFrom) {
    conds.push(`${day} >= ?`)
    params.push(f.dateFrom)
  } else if (f.dateTo) {
    conds.push(`${day} <= ?`)
    params.push(f.dateTo)
  }
  if (f.dateRanges?.length) {
    const parts: string[] = []
    for (const r of f.dateRanges) {
      if (r.from === r.to) {
        parts.push(`${day} = ?`)
        params.push(r.from)
      } else {
        parts.push(`${day} BETWEEN ? AND ?`)
        params.push(r.from, r.to)
      }
    }
    conds.push(parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`)
  }

  end('date')

  // 地点维度：国家 / 城市 / 地名 / 地点组之间是“或者”
  const placeParts: string[] = []
  if (f.countries?.length) inList(`${alias}.country`, f.countries, placeParts)
  if (f.cities?.length) inList(`${alias}.city`, f.cities, placeParts)
  if (f.placeNames?.length) {
    inList(`${alias}.locationName`, f.placeNames, placeParts)
    inList(`${alias}.placeOriginalName`, f.placeNames, placeParts)
  }
  if (f.placeGroupIds?.length) {
    const whole = f.placeGroupIds.filter(id => !f.placeGroupScopes?.[id])
    if (whole.length) inList(`${alias}.placeGroupId`, whole, placeParts)
    // 限定范围只约束相应的地点组，不能挡住同一地点维度的国家、城市、地名。
    for (const id of f.placeGroupIds) {
      const scope = f.placeGroupScopes?.[id]
      if (!scope) continue
      const include = Array.isArray(scope)
      placeParts.push(`(${alias}.placeGroupId = ? AND ${alias}.id ${include ? 'IN' : 'NOT IN'} (SELECT value FROM json_each(?)))`)
      params.push(id, JSON.stringify(include ? scope : scope.exclude))
    }
  }
  if (placeParts.length === 1) conds.push(placeParts[0])
  else if (placeParts.length > 1) conds.push(`(${placeParts.join(' OR ')})`)

  end('place')

  if (f.edited === true) conds.push(`${alias}.isFinal = 1`)
  else if (f.edited === false) conds.push(`${alias}.isFinal = 0`)
  end('edited')

  if (f.rating === 0) conds.push(`${alias}.rating IS NULL`)
  else if (f.rating != null) {
    conds.push(`${alias}.rating >= ?`)
    params.push(f.rating)
  }
  end('rating')

  if (f.tags?.length) {
    conds.push(`EXISTS (SELECT 1 FROM json_each(${alias}.userTags) WHERE tag_key(value) IN (${f.tags.map(() => '?').join(',')}))`)
    params.push(...f.tags.map(tagKey))
  }
  end('tag')

  // 器材维度：品牌 / 整台相机 / 相机配镜头 三者“或者”；旧条件 lenses 与它们“并且”
  const gearParts: string[] = []
  if (f.cameraBrands?.length) inList(BRAND_SQL(alias), f.cameraBrands, gearParts)
  if (f.cameras?.length) inList(CAMERA_SQL(alias), f.cameras, gearParts)
  for (const c of f.cameraLenses ?? []) {
    const lensConds: string[] = []
    if (c.lenses?.length) inList(LENS_SQL(alias), c.lenses, lensConds)
    if (c.noLens) lensConds.push(NO_LENS_SQL(alias))
    gearParts.push(`(${CAMERA_SQL(alias)} = ? AND ${lensConds.length === 1 ? lensConds[0] : `(${lensConds.join(' OR ')})`})`)
    // 参数顺序：先镜头条件里的占位符，再相机；这里按 SQL 文本出现顺序调整
    params.splice(params.length - (c.lenses?.length ?? 0), 0, c.camera)
  }
  if (gearParts.length === 1) conds.push(gearParts[0])
  else if (gearParts.length > 1) conds.push(`(${gearParts.join(' OR ')})`)
  if (f.lenses?.length) inList(LENS_SQL(alias), f.lenses)
  end('gear')

  if (f.focalBands?.length) inList(FOCAL_BAND_SQL(alias), f.focalBands)
  else if (f.focalRanges?.length || f.focalMin != null || f.focalMax != null) {
    const fm = FOCAL_MM_SQL(alias)
    const ranges = f.focalRanges ?? [{ min: f.focalMin, max: f.focalMax }]
    const parts = ranges.map(({ min, max }) => {
      if (min != null && max != null) {
        params.push(min, max)
        return `${fm} BETWEEN ? AND ?`
      }
      params.push(min ?? max)
      return `${fm} ${min != null ? '>=' : '<='} ?`
    })
    conds.push(`(${parts.join(' OR ')})`)
  }

  end('focal')

  if (f.timeSlots?.length) inList(LIGHT_SLOT_SQL(alias), f.timeSlots)
  end('slot')
  if (f.orientations?.length) inList(ORIENTATION_SQL(alias), f.orientations)
  end('orientation')

  if (f.folders?.length) {
    const parts: string[] = []
    for (const raw of f.folders) {
      const { prefix, caseInsensitive } = folderPrefixOf(raw)
      parts.push(`in_folder_prefix(${alias}.storageKey, ?, ?) = 1`)
      params.push(prefix, caseInsensitive ? 1 : 0)
    }
    conds.push(parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`)
  }

  end('folder')

  if (f.hasRaw) conds.push(`${HAS_RAW_SQL(alias)} = 1`)
  end('raw')

  for (const x of f.fileNames ?? []) {
    out.push({ dim: 'name', where: `file_name_contains(${alias}.storageKey, ${alias}.rawKey, ?) = 1`, params: [x.toLowerCase()], value: x })
  }
  for (const x of f.pathNames ?? []) {
    out.push({ dim: 'path', where: `name_or_folder_contains(${alias}.storageKey, ${alias}.rawKey, ${alias}.scanRoot, ?) = 1`, params: [x.toLowerCase()], value: x })
  }
  return out
}

/** 整个条件的 WHERE 片段；无条件时返回恒真的 1=1 */
export function filterToSql(filter: PhotoFilter | null | undefined, alias = 'p'): { where: string; params: unknown[] } {
  const clauses = filterClauses(filter, alias)
  return { where: clauses.length ? clauses.map((c) => c.where).join(' AND ') : '1=1', params: clauses.flatMap((c) => c.params) }
}
