import { ApiError } from '../utils/apiError'

/**
 * 照片筛选条件：照片查询、统计、相册规则共用的唯一定义。
 * 不同字段之间是“并且”，同一字段里的多个值是“或者”；没有任何条件（空对象 / 未提供）= 不限制。
 */
export type PhotoFilter = {
  dateFrom?: string // YYYY-MM-DD，含当天；按“一天”规则（拍摄地当地日期，见 days.ts）
  dateTo?: string // YYYY-MM-DD，含当天
  placeGroupIds?: number[] // 地点组 id
  placeNames?: string[] // 最终地名（locationName）完全匹配
  cities?: string[] // 城市
  edited?: boolean // true = 只要成片，false = 只要未识别为成片的
  cameras?: string[] // EXIF 相机型号（Model）完全匹配
  lenses?: string[] // EXIF 镜头型号（LensModel）完全匹配
}

const KEYS = ['dateFrom', 'dateTo', 'placeGroupIds', 'placeNames', 'cities', 'edited', 'cameras', 'lenses'] as const
const MAX_VALUES = 500 // 单个字段最多多少个取值，防止误传超大数组
const MAX_TEXT = 200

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

function textList(field: string, v: unknown): string[] | undefined {
  const list = asList(field, v)
  if (!list) return undefined
  const out: string[] = []
  for (const x of list) {
    if (typeof x !== 'string') return bad(`${field} 的每一项都必须是字符串`)
    const t = x.trim()
    if (!t) return bad(`${field} 里不能有空字符串`)
    if (t.length > MAX_TEXT) return bad(`${field} 里的单项不能超过 ${MAX_TEXT} 个字符`)
    if (!out.includes(t)) out.push(t)
  }
  return out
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

  const ids = asList('placeGroupIds', raw.placeGroupIds)
  if (ids) {
    const out: number[] = []
    for (const x of ids) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x <= 0) return bad('placeGroupIds 的每一项都必须是正整数')
      if (!out.includes(x)) out.push(x)
    }
    f.placeGroupIds = out
  }
  const placeNames = textList('placeNames', raw.placeNames)
  if (placeNames) f.placeNames = placeNames
  const cities = textList('cities', raw.cities)
  if (cities) f.cities = cities

  if (raw.edited != null) {
    if (typeof raw.edited !== 'boolean') bad('edited 必须是 true 或 false')
    f.edited = raw.edited as boolean
  }

  const cameras = textList('cameras', raw.cameras)
  if (cameras) f.cameras = cameras
  const lenses = textList('lenses', raw.lenses)
  if (lenses) f.lenses = lenses
  return f
}

/** 没有任何条件（不限制） */
export function isEmptyFilter(f: PhotoFilter | null | undefined): boolean {
  return !f || Object.keys(f).length === 0
}

// EXIF 是 JSON 文本，个别损坏的值会让 json_extract 报错，所以先判断是否合法
export const CAMERA_SQL = (a = 'p') => `(CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.Model') END)`
export const LENS_SQL = (a = 'p') => `(CASE WHEN json_valid(${a}.exif) THEN json_extract(${a}.exif, '$.LensModel') END)`
/** 照片所属的“一天”（SQL 函数 local_day 在 db.ts 注册，实现是 days.ts 的同一个函数） */
export const DAY_SQL = (a = 'p') => `local_day(${a}.dateTaken, ${a}.exif)`

/**
 * 把筛选条件转成参数化的 WHERE 片段（作用于 photos 表，别名默认 p）。传入应是 validateFilter 的结果。
 * 无条件时返回恒真的 1=1。照片查询、统计、相册成员规则都用它，是筛选语义的唯一实现
 */
export function filterToSql(filter: PhotoFilter | null | undefined, alias = 'p'): { where: string; params: unknown[] } {
  const f = filter ?? {}
  const conds: string[] = []
  const params: unknown[] = []
  const inList = (expr: string, values: unknown[]) => {
    conds.push(`${expr} IN (${values.map(() => '?').join(',')})`)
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
  if (f.placeGroupIds?.length) inList(`${alias}.placeGroupId`, f.placeGroupIds)
  if (f.placeNames?.length) inList(`${alias}.locationName`, f.placeNames)
  if (f.cities?.length) inList(`${alias}.city`, f.cities)
  if (f.edited === true) conds.push(`${alias}.isEdited = 1`)
  else if (f.edited === false) conds.push(`COALESCE(${alias}.isEdited, 0) = 0`)
  if (f.cameras?.length) inList(CAMERA_SQL(alias), f.cameras)
  if (f.lenses?.length) inList(LENS_SQL(alias), f.lenses)

  return { where: conds.length ? conds.join(' AND ') : '1=1', params }
}
