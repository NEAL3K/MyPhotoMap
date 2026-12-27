import { getDB } from '../db'
import { matchedFileName } from '../utils/fileName'
import { ApiError } from '../utils/apiError'
import { photoPreviewUrl } from './screenPreview'
import { PLACE_SOURCE_SQL, type PlaceSource } from './placeName'
import { CAMERA_SQL, DAY_SQL, LENS_SQL, filterToSql, validateFilter, type PhotoFilter, TAKEN_SQL } from './photoFilter'

// 查询结果里的照片：常用的轻量字段，不含整段 EXIF
export const BRIEF_COLUMNS = `p.id, p.title, p.dateTaken, p.tzOffset, p.tzInferred, ${DAY_SQL()} AS localDay, p.width, p.height, p.aspectRatio,
  p.thumbnailUrl, p.miniThumbnailUrl, p.originalUrl, p.previewUrl, p.mimeType, p.scanRoot, p.storageKey, p.geoLat AS latitude, p.geoLng AS longitude, p.country, p.city, p.locationName, p.placeOriginalName,
  p.placeGroupId, ${PLACE_SOURCE_SQL} AS placeSource, p.isFinal, p.originalPhotoId,
  ${CAMERA_SQL()} AS camera, ${LENS_SQL()} AS lens`

export type BriefPhoto = {
  id: string
  title: string | null
  dateTaken: string | null
  tzOffset: string | null
  tzInferred: number | null
  localDay: string | null
  width: number | null
  height: number | null
  aspectRatio: number | null
  thumbnailUrl: string | null
  miniThumbnailUrl: string | null
  originalUrl: string | null
  previewUrl: string | null // 屏幕尺寸预览；不需要预览的照片为 null
  storageKey: string | null
  latitude: number | null // 有效坐标：手动优先，回退到自带 GPS
  longitude: number | null
  country: string | null
  city: string | null
  locationName: string | null
  placeOriginalName: string | null // 显示常用地点的名字时，原来的地名
  placeGroupId: number | null
  placeSource: PlaceSource | null
  isFinal: number // 是不是成片（含手动标记）
  originalPhotoId: string | null
  camera: string | null
  lens: string | null
}

/** BRIEF_COLUMNS 查出来的行都经过它：补上 previewUrl，去掉只为算它取的 mimeType */
export function briefRows<T extends BriefPhoto>(rows: T[]): T[] {
  return rows.map((r) => {
    const { mimeType, ...rest } = r as T & { mimeType?: string | null; scanRoot?: string | null }
    return { ...rest, previewUrl: photoPreviewUrl({ ...rest, mimeType }) } as unknown as T
  })
}

export const FROM_PHOTOS = 'photos p LEFT JOIN place_groups g ON g.id = p.placeGroupId'

export type PageOptions = { limit?: number; offset?: number; order?: 'asc' | 'desc' }

/** 校验分页参数；返回规范化结果 */
export function validatePage(input: { limit?: unknown; offset?: unknown; order?: unknown }): PageOptions {
  const out: PageOptions = {}
  if (input.limit != null) {
    if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100000) throw new ApiError(400, 'limit 必须是 1 到 100000 之间的整数')
    out.limit = input.limit
  }
  if (input.offset != null) {
    if (typeof input.offset !== 'number' || !Number.isInteger(input.offset) || input.offset < 0) throw new ApiError(400, 'offset 必须是不小于 0 的整数')
    out.offset = input.offset
  }
  if (input.order != null) {
    if (input.order !== 'asc' && input.order !== 'desc') throw new ApiError(400, 'order 必须是 asc 或 desc')
    out.order = input.order
  }
  return out
}

/** 按拍摄时间排序 + 分页的尾部 SQL；没有日期的照片排最后 */
export function orderLimitSql(page: PageOptions): { sql: string; params: unknown[] } {
  const dir = page.order === 'desc' ? 'DESC' : 'ASC'
  let sql = ` ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} ${dir}, p.id ${dir}`
  const params: unknown[] = []
  if (page.limit != null) {
    sql += ' LIMIT ?'
    params.push(page.limit)
    if (page.offset) {
      sql += ' OFFSET ?'
      params.push(page.offset)
    }
  } else if (page.offset) {
    sql += ' LIMIT -1 OFFSET ?'
    params.push(page.offset)
  }
  return { sql, params }
}

/** 按筛选条件查询照片 id（轻量模式，按拍摄时间排序；无分页时跳过额外的 COUNT 查询） */
export function queryPhotoIds(filter: PhotoFilter, page: PageOptions = {}): { total: number; ids: string[] } {
  const db = getDB()
  const { where, params } = filterToSql(filter)
  const tail = orderLimitSql(page)
  const ids = (
    db
      .prepare(`SELECT p.id AS id FROM ${FROM_PHOTOS} WHERE ${where}${tail.sql}`)
      .all(...params, ...tail.params) as { id: string }[]
  ).map((r) => r.id)
  if (page.limit == null && !page.offset) return { total: ids.length, ids }
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${FROM_PHOTOS} WHERE ${where}`).get(...params) as { n: number }).n
  return { total, ids }
}

/** 按筛选条件查询照片（按拍摄时间排序），每张带 localDay（所属的一天）和 placeSource（地名来源） */
export function queryPhotos(filter: PhotoFilter, page: PageOptions = {}): { total: number; photos: BriefPhoto[] } {
  const db = getDB()
  const { where, params } = filterToSql(filter)
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${FROM_PHOTOS} WHERE ${where}`).get(...params) as { n: number }).n
  const tail = orderLimitSql(page)
  const photos = briefRows(
    db
      .prepare(`SELECT ${BRIEF_COLUMNS} FROM ${FROM_PHOTOS} WHERE ${where}${tail.sql}`)
      .all(...params, ...tail.params) as (BriefPhoto & { scanRoot?: string | null })[],
  ).map((p) => {
    const { scanRoot: _sr, ...rest } = p
    return rest
  })
  return { total, photos }
}

export type FileNameMatch = { count: number; examples: string[] }

/**
 * 搜索建议里的「文件名」一行：在当前条件（含已有的文件名条件）上再加「文件名含 text」后还剩几张，并给两个文件名例子（按路径倒序取，不重名；不按拍摄时间排，
 * 是为了只有文件名条件时能只走文件名索引 idx_photos_fileNames（所以也不带地点组联表），大图库里边输边查不用读整行）。
 * 例子用符合 text 的那个文件名：只有 RAW 的文件名符合时就是 RAW 的。张数和例子都来自加上之后的结果，和选中后实际筛出的一致
 */
export function matchFileName(filter: PhotoFilter, text: string): FileNameMatch {
  if (!text.trim()) return { count: 0, examples: [] }
  const { where, params } = filterToSql(validateFilter({ ...filter, fileNames: [...(filter.fileNames ?? []), text] }))
  const rows = getDB()
    .prepare(`SELECT p.storageKey, p.rawKey, COUNT(*) OVER () AS n FROM photos p WHERE ${where} ORDER BY p.storageKey DESC LIMIT 50`)
    .all(...params) as { storageKey: string; rawKey: string | null; n: number }[]
  const needle = text.trim().toLowerCase()
  const names = rows.flatMap((r) => matchedFileName(r.storageKey, r.rawKey, needle) ?? [])
  return { count: rows[0]?.n ?? 0, examples: [...new Set(names)].slice(0, 2) }
}

export type StatsBy = 'place' | 'day' | 'city' | 'country' | 'camera' | 'lens' | 'edited'
export const STATS_BY: StatsBy[] = ['place', 'day', 'city', 'country', 'camera', 'lens', 'edited']

export type StatsItem = {
  key: string | boolean | null // 取值；没有该信息（无地名、无日期等）的照片归在 null
  count: number
  placeGroupIds?: number[] // 仅 by=place：这个地名涉及的地点组
}

const KEY_SQL: Record<StatsBy, string> = {
  place: 'p.locationName',
  day: DAY_SQL(),
  city: 'p.city',
  country: 'p.country',
  camera: CAMERA_SQL(),
  lens: LENS_SQL(),
  edited: 'p.isFinal',
}

function groupedStats(key: string, filter: PhotoFilter, extra = '') {
  const { where, params } = filterToSql(filter)
  return { sql: `SELECT ${key} AS k, COUNT(*) AS n${extra} FROM ${FROM_PHOTOS} WHERE ${where} GROUP BY k`, params }
}

/** 助手按拍摄日逐层查看。先在数据库分组、分页，避免把每个城市或镜头都传给调用方。 */
export function overviewPage(by: 'year' | 'month' | 'day' | 'country' | 'city' | 'camera' | 'lens', filter: PhotoFilter, limit: number, offset: number) {
  const key = by === 'year' || by === 'month' ? `substr(${KEY_SQL.day}, 1, ${by === 'year' ? 4 : 7})` : KEY_SQL[by]
  const order = ['year', 'month', 'day'].includes(by) ? 'k' : 'n DESC, k'
  const { sql: grouped, params } = groupedStats(key, filter)
  const db = getDB()
  const rows = db.prepare(`SELECT *, COUNT(*) OVER () AS groupsTotal FROM (${grouped})
    ORDER BY k IS NULL, ${order} LIMIT ? OFFSET ?`).all(...params, limit, offset) as { k: string | null; n: number; groupsTotal: number }[]
  const total = rows[0]?.groupsTotal ?? (offset ? (db.prepare(`SELECT COUNT(*) AS n FROM (${grouped})`).get(...params) as { n: number }).n : 0)
  return { total, rows }
}

/** 按某个维度分组计数（可先用筛选条件缩小范围）。日期升序，其余按张数降序；null 组排最后 */
export function photoStats(by: StatsBy, filter: PhotoFilter): StatsItem[] {
  if (!STATS_BY.includes(by)) throw new ApiError(400, `by 必须是 ${STATS_BY.join(' / ')} 之一`)
  const extra = by === 'place' ? ", group_concat(DISTINCT p.placeGroupId) AS groupIds" : ''
  const { sql, params } = groupedStats(KEY_SQL[by], filter, extra)
  const rows = getDB()
    .prepare(sql)
    .all(...params) as { k: string | number | null; n: number; groupIds?: string | null }[]
  const items: StatsItem[] = rows.map((r) => {
    const item: StatsItem = { key: by === 'edited' ? r.k === 1 : (r.k as string | null), count: r.n }
    if (by === 'place') item.placeGroupIds = r.groupIds ? r.groupIds.split(',').map(Number).sort((a, b) => a - b) : []
    return item
  })
  const nullLast = (a: StatsItem, b: StatsItem) => (a.key === null ? 1 : 0) - (b.key === null ? 1 : 0)
  const byKey = (a: StatsItem, b: StatsItem) => String(a.key).localeCompare(String(b.key), 'zh-CN')
  if (by === 'day') items.sort((a, b) => nullLast(a, b) || (a.key as string).localeCompare(b.key as string))
  else items.sort((a, b) => nullLast(a, b) || b.count - a.count || byKey(a, b))
  return items
}
