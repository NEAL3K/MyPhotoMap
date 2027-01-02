import { dataVersion, replaceSlot, resolveSlots, retryCovers, savedCovers, saveMissing } from './autoCovers'
import { getMissingThumbIds } from './libraryStorage'
import { beginRemoval, signAlbumChange } from './albumMoves'
import { movePhotoVersion } from './albumMoveSchema'
import { getDB, getSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { BRIEF_COLUMNS, FROM_PHOTOS, briefRows, orderLimitSql, type BriefPhoto, type PageOptions } from './photoQuery'
import { DAY_SQL, filterToSql, isEmptyFilter, validateFilter, type PhotoFilter, TAKEN_SQL } from './photoFilter'
import { diagnoseZeroFilter, type ZeroHint } from './albumFacets'

/**
 * 相册成员规则（唯一定义处）：
 *   成员 = 手动加入(+1)
 *        ∪ （筛选条件非空 且 符合条件 且 没有被手动移出(-1)）
 * 没有筛选条件的相册只含手动加入的照片。成员在查询时实时计算，不落表：
 * 新扫描进来、重算成片、改地名之后自动生效，而手动记录（album_photos）从不被这些流程改写。
 */

const MAX_NAME = 100
const MAX_DESCRIPTION = 500
export const MAX_IDS = 20000
const COVER_HISTORY_LIMIT = 128

type AlbumRow = {
  id: number
  name: string
  description: string | null
  coverPhotoId: string | null
  filter: string | null
  sourcePresetIds: string | null
  position: number | null
  createdAt: string
  updatedAt: string
}

export type AlbumSummary = {
  id: number
  name: string
  description: string | null
  filter: PhotoFilter | null // null = 没有筛选条件
  sourcePresetIds: string[] | null // 确认建议时记下的来源预设；null = 手动建的、拆分复制的或老相册。只用来判断建议是否已收，接口不能直接改
  position: number | null
  coverPhotoId: string | null // 实际封面：设定的封面仍是成员就用它，否则自动选（见 albumCovers）；相册为空时 null
  coverChosen: boolean // 封面是否是手动设定的
  coverSelectedId: string | null // 库里存的手动选择：照片暂时不在相册里时仍保留（此时 coverChosen 为 false），回到相册后恢复
  createdAt: string
  updatedAt: string
  photoCount: number
  editedCount: number
  dateFrom: string | null // 成员中最早 / 最晚的一天（按“一天”规则）
  dateTo: string | null
  topCities: { city: string; count: number }[]
  previewPhotoIds: string[] // 相册墙上叠放的“相纸”：最多 3 张，第一张是封面，其余两张在时间跨度上均匀取（见 pickPreviewIds）
  manualAddedCount: number
  manualRemovedCount: number
}

// ---------- 成员 SQL ----------

export const DAMAGED_ALBUM_FILTER = '相册里保存的筛选条件已损坏'

/** 解析库里存的筛选条件；空对象视为没有条件 */
export function parseStoredFilter(json: string | null): PhotoFilter | null {
  if (!json) return null
  try {
    const f = validateFilter(JSON.parse(json))
    return isEmptyFilter(f) ? null : f
  } catch (e) {
    throw new Error(`${DAMAGED_ALBUM_FILTER}：${(e as Error).message}`)
  }
}

// 按编号查成员时保留关联查询，整本汇总和建议从相册索引出发。散页排除任一本的手动加入。
export function manualMemberSql(scope: 'album' | 'photo' | 'anyAlbum', mode: 1 | -1 = 1) {
  const album = scope === 'anyAlbum' ? '' : 'ap.albumId = ? AND '
  const photo = scope === 'album' ? '' : 'ap.photoId = p.id AND '
  return `SELECT ${scope === 'album' ? 'ap.photoId' : '1'} FROM album_photos ap WHERE ${album}${photo}ap.mode = ${mode}`
}

/**
 * 成员判定的 SQL 片段（作用于别名 p 的 photos）：列表、计数、相册照片查询都用它。
 * filter 为 null / 空时只剩“手动加入”
 */
export function membershipSql(albumId: number, filter: PhotoFilter | null): { where: string; params: unknown[] } {
  const manual = (mode: 1 | -1) => `EXISTS (${manualMemberSql('photo', mode)})`
  if (isEmptyFilter(filter)) return { where: manual(1), params: [albumId] }
  const f = filterToSql(filter)
  return {
    where: `(${manual(1)} OR (${f.where} AND NOT ${manual(-1)}))`,
    params: [albumId, ...f.params, albumId],
  }
}

/** 解析库里存的来源预设；空、损坏或空数组都当作没有来源（按「盖住任何预设的建议」处理） */
export function parseSourcePresetIds(json: string | null): string[] | null {
  if (!json) return null
  try {
    const v = JSON.parse(json)
    if (!Array.isArray(v)) return null
    const ids = v.filter((x): x is string => typeof x === 'string' && x !== '')
    return ids.length ? ids : null
  } catch {
    return null
  }
}

export function getRow(id: number): AlbumRow {
  const row = getDB().prepare('SELECT * FROM albums WHERE id = ?').get(id) as AlbumRow | undefined
  if (!row) throw new ApiError(404, '相册不存在')
  return row
}

/** 从有序列表里均匀取 k 张（取 1/(k+1)、2/(k+1)… 位置，去重）；不足 k 张就有几张取几张 */
function spread<T>(list: T[], k: number): T[] {
  return spreadPositions(list.length, k).map(i => list[i])
}
function spreadPositions(length: number, k: number): number[] {
  const out: number[] = []
  const seen = new Set<number>()
  for (let i = 1; i <= k; i++) {
    const idx = Math.min(length - 1, Math.floor((i * length) / (k + 1)))
    if (idx >= 0 && !seen.has(idx)) {
      seen.add(idx)
      out.push(idx)
    }
  }
  return out
}

type Scope = { where: string; params: unknown[] }

// 设置预览和实际显示共用同一套规则，只有缺位和主动重选才查候选。
function albumCovers(albumId: number | undefined, { where, params }: Scope, selected: string | null,
  count = 3, save = false, exclude?: string[], requested?: string, restore = false): { photos: string[]; cover: string | null; chosen: boolean; restarted?: boolean } {
  const db = getDB()
  const version = dataVersion()
  const owner = String(albumId)
  if (save) retryCovers('album', owner)
  const rows = albumId ? savedCovers('album', owner) : []
  const member = `(${where}) AND p.id NOT IN (SELECT photoId FROM trash)`
  const previous = (exclude || restore || requested) && albumId ? getRow(albumId).coverPhotoId : null
  const ids = [...rows.map(r => r.photoId), selected, requested, previous].filter(Boolean)
  const valid = new Set(db.prepare(`SELECT p.id FROM photos p WHERE p.id IN (SELECT value FROM json_each(?)) AND ${member}`)
    .pluck().all(JSON.stringify(ids), ...params) as string[])
  const chosen = !!selected && valid.has(selected)
  const { slots, changes } = resolveSlots(3, rows, valid, chosen ? new Map([[0, selected!]]) : new Map())
  const legacy = albumId && !rows.length && !exclude && !requested && !restore && getRow(albumId).createdAt < (getSetting('autoCoversSince') ?? '')
  const order = legacy ? 'p.isFinal DESC' : 'CASE WHEN p.rating=5 THEN 0 WHEN p.isFinal=1 THEN 1 WHEN p.rating=4 THEN 2 ELSE 3 END'
  const candidates = (skip: string[], limit: number) => db.prepare(`
    SELECT p.id FROM photos p WHERE ${member} AND p.id NOT IN (SELECT value FROM json_each(?))
    ORDER BY ${order},
      (p.dateTaken IS NULL), ${TAKEN_SQL()} ASC, p.id LIMIT ?`)
    .pluck().all(...params, JSON.stringify([...getMissingThumbIds(false), ...skip]), limit) as string[]
  function assign(slot: number, photoId: string, force = false) {
    const primary = rows.find(r => r.slot === slot && !r.priority)
    const priority = !force && primary && !valid.has(primary.photoId) ? 1 : 0
    changes.push({ slot, priority, photoId })
    slots.set(slot, photoId)
  }
  if (requested && !valid.has(requested)) throw new ApiError(409, '这张照片已不在相册里')
  const front = slots.get(0)
  // 相册统计含垃圾桶和缺图记录。格数不足时只探测是否还有可用照片，避免反复排序。
  if (slots.size < Math.min(count, 3) && !exclude && !requested) {
    const unavailable = [...getMissingThumbIds(false), ...slots.values()]
    if (!db.prepare(`SELECT 1 FROM photos p WHERE ${member} AND p.id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`)
      .get(...params, JSON.stringify(unavailable))) count = slots.size
  }
  let restarted = false
  const pick = () => {
    if (exclude) {
      const unused = candidates(exclude, 1)[0]
      if (unused) return unused
      restarted = true
      const current = exclude.at(-1)
      return candidates(current ? [current] : [], 1)[0] ?? candidates([], 1)[0]
    }
    if (front) return front
    if (restore) return candidates([], 1)[0]
    return count > slots.size ? candidates([...slots.values()], 1)[0] : null
  }
  const next = chosen ? selected : requested ?? pick()
  if (next && (next !== front || requested)) {
    const collision = [1, 2].find(i => slots.get(i) === next)
    if (collision) {
      slots.delete(collision)
      const displaced = previous && valid.has(previous) ? previous : front
      if (displaced && displaced !== next) assign(collision, displaced)
    }
    if (chosen) slots.set(0, next)
    else assign(0, next, !!requested)
  }
  if (slots.size < Math.min(3, count) && slots.has(0)) {
    const free = [1, 2].filter(i => !slots.has(i))
    const pool = !rows.length && free.length === 2
      ? pickPreviewIds(`${member} AND p.id NOT IN (SELECT value FROM json_each(?))`, [...params, JSON.stringify(getMissingThumbIds(false))], slots.get(0)!).slice(1)
      : candidates([...slots.values()], free.length)
    for (const [i, id] of pool.entries()) assign(free[i], id)
  }
  if (save && !saveMissing('album', owner, changes, version)) return albumCovers(albumId, { where, params }, selected, count)
  const photos = [0, 1, 2].map(i => slots.get(i)).filter((id): id is string => !!id)
  return { photos, cover: photos[0] ?? null, chosen, restarted }
}

/**
 * 相册墙上叠放的相纸（最多 3 张）：第一张是封面，再从其余成员里按拍摄时间均匀取 2 张。
 * 相册里有成片时只从成片里取（成片不够 2 张才用其余照片补）；cover 为 null（空相册）时返回 []。
 * 一次查询取出候选 id，不读整行
 */
function pickPreviewIds(where: string, params: unknown[], cover: string | null): string[] {
  if (!cover) return []
  const db = getDB()
  const ids = (extra: string) =>
    (db
      .prepare(`SELECT p.id AS id FROM photos p WHERE ${where} AND p.id != ?${extra} ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} ASC, p.id ASC`)
      .all(...params, cover) as { id: string }[]).map((r) => r.id)
  let pool = ids(' AND p.isFinal = 1')
  if (pool.length < 2) pool = ids('')
  // 先取跨度里靠前的、再取靠后的，叠放时靠后的压在靠前的上面
  return [cover, ...spread(pool, 2)]
}

type AlbumStats = {
  n: number; edited: number; dFrom: string | null; dTo: string | null
  cities: { city: string; count: number }[]
}

// 只缓存派生统计，封面仍由 albumCovers 按有效性读取。事务内不发布未提交的结果。
type WallStats = { version: unknown; albums: Map<number, AlbumStats>; loose?: LooseSummary }
const wallStats = new WeakMap<ReturnType<typeof getDB>, WallStats>()
function currentStats() {
  const db = getDB()
  if (db.inTransaction) return
  let cache = wallStats.get(db)
  if (!cache) {
    // 本连接的 data_version 不跟随自己的写操作。只记录相关表有无改变，回滚时标记一同回滚。
    db.exec('CREATE TEMP TABLE IF NOT EXISTS album_stats_dirty (id INTEGER PRIMARY KEY)')
    for (const table of ['photos', 'albums', 'album_photos']) {
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS album_stats_${table}_${op} AFTER ${op} ON main.${table}
          BEGIN INSERT INTO album_stats_dirty VALUES(1) ON CONFLICT DO NOTHING; END`)
      }
    }
    cache = { version: dataVersion(), albums: new Map() }
    wallStats.set(db, cache)
  }
  const version = dataVersion()
  if (cache.version !== version || db.prepare('SELECT 1 FROM album_stats_dirty').get()) {
    db.exec('DELETE FROM album_stats_dirty')
    cache.albums.clear()
    cache.loose = undefined
    cache.version = version
  }
  return cache
}

function albumStats(id: number, scope: Scope, manual: boolean): AlbumStats {
  const cache = currentStats()
  const hit = cache?.albums.get(id)
  if (hit) return hit
  // 先按城市汇总一次，无城市的组也计入总数、成片数和日期范围。
  const rows = getDB().prepare(`
    WITH cities AS (
      SELECT p.city, COUNT(*) AS n, SUM(p.isFinal) AS edited, MIN(${DAY_SQL()}) AS dFrom, MAX(${DAY_SQL()}) AS dTo
      FROM photos p ${manual ? 'INDEXED BY idx_photos_album' : ''} WHERE ${scope.where} GROUP BY p.city
    )
    SELECT city, n AS count, SUM(n) OVER () AS n, SUM(edited) OVER () AS edited,
      MIN(dFrom) OVER () AS dFrom, MAX(dTo) OVER () AS dTo FROM cities
    ORDER BY NULLIF(city, '') IS NULL, count DESC, city LIMIT 3
  `).all(...scope.params) as (Omit<AlbumStats, 'cities'> & {city: string | null; count: number})[]
  const { n, edited, dFrom, dTo } = rows[0] ?? { n: 0, edited: 0, dFrom: null, dTo: null }
  const cities = rows.flatMap(({ city, count }) => city ? [{ city, count }] : [])
  const result = { n, edited, dFrom, dTo, cities }
  cache?.albums.set(id, result)
  return result
}

function summarize(row: AlbumRow, save = true): AlbumSummary {
  const db = getDB()
  const filter = parseStoredFilter(row.filter)
  const m = membershipSql(row.id, filter)
  const stat = albumStats(row.id, isEmptyFilter(filter) ? {
    where: `p.id IN (${manualMemberSql('album')})`, params: [row.id],
  } : m, isEmptyFilter(filter))
  const topCities = stat.cities.map(c => ({ ...c }))

  const { cover, chosen: coverChosen, photos } = albumCovers(row.id, m, row.coverPhotoId, stat.n, save)
  const manual = db
    .prepare('SELECT COALESCE(SUM(mode = 1), 0) AS added, COALESCE(SUM(mode = -1), 0) AS removed FROM album_photos WHERE albumId = ?')
    .get(row.id) as { added: number; removed: number }

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    filter,
    sourcePresetIds: parseSourcePresetIds(row.sourcePresetIds),
    position: row.position,
    coverPhotoId: cover,
    coverChosen,
    coverSelectedId: row.coverPhotoId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    photoCount: stat.n,
    editedCount: stat.edited,
    dateFrom: stat.dFrom,
    dateTo: stat.dTo,
    topCities,
    previewPhotoIds: photos,
    manualAddedCount: manual.added,
    manualRemovedCount: manual.removed,
  }
}

// ---------- 相册 CRUD ----------

/** 全部相册：有手动顺序的在前（按 position），其余按成员的拍摄日期，新的在前；没有成员的排最后 */
export function listAlbums(): AlbumSummary[] {
  const rows = getDB().prepare('SELECT * FROM albums').all() as AlbumRow[]
  const list = rows.map(row => summarize(row))
  const cmpStr = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? 1 : -1) // 新的在前，null 最后
  return list.sort((a, b) => {
    if (a.position != null || b.position != null) {
      if (a.position == null) return 1
      if (b.position == null) return -1
      if (a.position !== b.position) return a.position - b.position
    }
    return cmpStr(a.dateTo, b.dateTo) || cmpStr(a.dateFrom, b.dateFrom) || a.id - b.id
  })
}

export function getAlbum(id: number, save = true): AlbumSummary {
  return summarize(getRow(id), save)
}

export function checkName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new ApiError(400, '相册名称不能为空')
  const t = v.trim()
  if (t.length > MAX_NAME) throw new ApiError(400, `相册名称不能超过 ${MAX_NAME} 个字符`)
  return t
}

function checkDescription(v: unknown): string | null {
  if (v == null) return null
  if (typeof v !== 'string') throw new ApiError(400, '说明必须是字符串或 null')
  const t = v.trim()
  if (t.length > MAX_DESCRIPTION) throw new ApiError(400, `说明不能超过 ${MAX_DESCRIPTION} 个字符`)
  return t || null
}

function checkCover(v: unknown): string | null {
  if (v == null) return null
  if (typeof v !== 'string' || !v) throw new ApiError(400, 'coverPhotoId 必须是照片 id 或 null')
  if (!getDB().prepare('SELECT 1 FROM photos WHERE id = ?').get(v)) throw new ApiError(400, `封面照片不存在：${v}`)
  return v
}

function checkPosition(v: unknown): number | null {
  if (v == null) return null
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new ApiError(400, 'position 必须是整数或 null')
  return v
}

/** 筛选条件入库：校验 + 规范化，没有任何条件存 NULL */
function filterToStored(v: unknown): string | null {
  const f = validateFilter(v)
  return isEmptyFilter(f) ? null : JSON.stringify(f)
}

function assertKeys(body: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new ApiError(400, `不认识的字段：${k}`)
}

const ALBUM_FIELDS = ['name', 'description', 'filter', 'coverPhotoId', 'position']

export function asBody(v: unknown): Record<string, unknown> {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, '请求体必须是 JSON 对象')
  return v as Record<string, unknown>
}

/**
 * 新建相册。sourcePresetIds 只给“确认建议”的内部调用用（记下来源预设，去重排序后存 JSON，空则不存）；
 * 请求体里不能带它：手动建的、拆分复制出来的相册来源为空。之后改相册（updateAlbum）从不动它
 */
export function createAlbum(input: unknown, sourcePresetIds?: string[]): AlbumSummary {
  const body = asBody(input)
  assertKeys(body, ALBUM_FIELDS)
  const name = checkName(body.name)
  const now = new Date().toISOString()
  const sources = [...new Set(sourcePresetIds ?? [])].sort()
  const r = getDB()
    .prepare('INSERT INTO albums (name, description, coverPhotoId, filter, sourcePresetIds, position, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(name, checkDescription(body.description), checkCover(body.coverPhotoId), filterToStored(body.filter), sources.length ? JSON.stringify(sources) : null, checkPosition(body.position), now, now)
  return getAlbum(Number(r.lastInsertRowid))
}

/** 只改请求里带了的字段；filter / description / coverPhotoId / position 传 null 表示清除 */
export function updateAlbum(id: number, input: unknown): AlbumSummary {
  const row = getRow(id)
  const body = asBody(input)
  assertKeys(body, [...ALBUM_FIELDS, 'autoCoverId'])
  const sets: string[] = []
  const vals: unknown[] = []
  const set = (col: string, v: unknown) => {
    sets.push(`${col} = ?`)
    vals.push(v)
  }
  if ('name' in body) set('name', checkName(body.name))
  if ('description' in body) set('description', checkDescription(body.description))
  if ('filter' in body) set('filter', filterToStored(body.filter))
  if ('coverPhotoId' in body) set('coverPhotoId', checkCover(body.coverPhotoId))
  if ('position' in body) set('position', checkPosition(body.position))
  const automatic = checkCover(body.autoCoverId)
  if (automatic) set('coverPhotoId', null)
  if (!sets.length) throw new ApiError(400, `没有要修改的内容（可改：${ALBUM_FIELDS.join('、')}）`)
  set('updatedAt', new Date().toISOString())
  const db = getDB()
  return db.transaction(() => {
    if (automatic) {
      const filter = 'filter' in body ? parseStoredFilter(filterToStored(body.filter)) : parseStoredFilter(row.filter)
      albumCovers(id, membershipSql(id, filter), null, 3, true, undefined, automatic)
    }
    db.prepare(`UPDATE albums SET ${sets.join(', ')} WHERE id = ?`).run(...vals, row.id)
    if (!automatic && body.coverPhotoId === null) {
      const current = getRow(id)
      const scope = membershipSql(id, parseStoredFilter(current.filter))
      const pick = row.coverPhotoId
        ? albumCovers(id, scope, null, 3, false, undefined, undefined, true).cover
        : albumCovers(undefined, scope, null).cover
      if (pick) albumCovers(id, scope, null, 3, true, undefined, pick)
      else replaceSlot('album', String(id), 0, [])
    }
    return getAlbum(id)
  })()
}

/** 删除相册：只删相册本身和它的手动记录，不碰照片 */
export function deleteAlbum(id: number): { deleted: true; manualRecordsRemoved: number } {
  getRow(id)
  const db = getDB()
  return db.transaction(() => {
    // 外键级联本身会删，这里先显式删一次，既不依赖 PRAGMA 又能报出条数
    const n = db.prepare('DELETE FROM album_photos WHERE albumId = ?').run(id).changes
    db.prepare('DELETE FROM album_moves WHERE fromAlbumId = ?').run(id) // 删除以它为来源的记录。以它为目标的记录保留，按次撤销时整次停用
    db.prepare('DELETE FROM albums WHERE id = ?').run(id)
    return { deleted: true as const, manualRecordsRemoved: n }
  })()
}

// ---------- 手动成员 ----------

export function checkIds(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length) throw new ApiError(400, 'ids 必须是非空的照片 id 数组')
  if (v.length > MAX_IDS) throw new ApiError(400, `一次最多 ${MAX_IDS} 张`)
  const out = new Set<string>()
  for (const x of v) {
    if (typeof x !== 'string' || !x) throw new ApiError(400, 'ids 的每一项都必须是非空字符串')
    out.add(x)
  }
  return [...out]
}

/** 拆成“库里存在”和“不存在”的照片 id（不存在的忽略并报告） */
export function splitKnown(ids: string[]): { known: string[]; unknown: string[] } {
  const db = getDB()
  const has = db.prepare('SELECT 1 FROM photos WHERE id = ?')
  const known: string[] = []
  const unknown: string[] = []
  for (const id of ids) (has.get(id) ? known : unknown).push(id)
  return { known, unknown }
}

// 移动记录用 addedAt 识别后续改动。同一次启动内，连续写入即使落在同一毫秒也不能复用时间戳。
let lastWrite = 0
export function albumWriteTime(): string {
  lastWrite = Math.max(Date.now(), lastWrite + 1)
  return new Date(lastWrite).toISOString()
}

function setManual(albumId: number, input: unknown, mode: 1 | -1): { changed: number; unknown: string[] } {
  const db = getDB()
  const up = db.prepare(
    'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt WHERE excluded.mode=1 OR album_photos.mode<>-1',
  )
  return db.transaction(() => {
    getRow(albumId)
    const { known, unknown } = splitKnown(checkIds(asBody(input).ids))
    const now = albumWriteTime()
    const finish = mode === -1 ? beginRemoval(albumId, known, now) : null
    for (const id of known) up.run(albumId, id, mode, now)
    finish?.()
    db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?').run(now, albumId)
    return { changed: known.length, unknown }
  }).immediate()
}

/** 手动加入：一定在相册里（即使不符合筛选条件，或筛选条件之后改了）。库里不存在的 id 忽略并报告 */
export function addPhotos(albumId: number, input: unknown) {
  return setManual(albumId, input, 1)
}

/** 手动移出：一定不在相册里（筛选条件也拉不回来） */
export function removePhotos(albumId: number, input: unknown) {
  return setManual(albumId, input, -1)
}

/** 恢复自动：删掉这些照片的手动记录，是否在相册里重新由筛选条件决定。id 不要求在库里（照片被移出图库后也能清掉记录） */
export function resetPhotos(albumId: number, input: unknown): { reset: number } {
  getRow(albumId)
  const ids = checkIds(asBody(input).ids)
  const db = getDB()
  const del = db.prepare('DELETE FROM album_photos WHERE albumId = ? AND photoId = ?')
  const n = db.transaction(() => {
    let c = 0
    for (const id of ids) c += del.run(albumId, id).changes
    db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?').run(new Date().toISOString(), albumId)
    return c
  })()
  return { reset: n }
}

// ---------- 相册里的照片 ----------

export type AlbumPhoto = BriefPhoto & { source: 'manual' | 'filter' } // manual = 手动加入的；filter = 由筛选条件归入

/** 相册里的照片，按拍摄时间排序；editedOnly = 只看成片 */
export function listAlbumPhotos(albumId: number, opts: PageOptions & { editedOnly?: boolean } = {}): { total: number; photos: AlbumPhoto[] } {
  const row = getRow(albumId)
  const m = membershipSql(albumId, parseStoredFilter(row.filter))
  const where = `${m.where}${opts.editedOnly ? ' AND p.isFinal = 1' : ''}`
  const db = getDB()
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${FROM_PHOTOS} WHERE ${where}`).get(...m.params) as { n: number }).n
  const tail = orderLimitSql(opts)
  const photos = db
    .prepare(
      `SELECT ${BRIEF_COLUMNS},
         (CASE WHEN EXISTS (SELECT 1 FROM album_photos ap WHERE ap.albumId = ? AND ap.photoId = p.id AND ap.mode = 1) THEN 'manual' ELSE 'filter' END) AS source
       FROM ${FROM_PHOTOS} WHERE ${where}${tail.sql}`,
    )
    .all(albumId, ...m.params, ...tail.params) as AlbumPhoto[]
  return { total, photos: briefRows(photos) }
}

// ---------- 散页：不属于任何相册的成片 ----------

/** 散页 = 成片（isFinal = 1）中，不是任何一本相册成员的；成员按各相册的成员规则算，所以与相册内页永远一致 */
export function looseSql(): { where: string; params: unknown[] } {
  const rows = getDB().prepare('SELECT id, filter FROM albums').all() as { id: number; filter: string | null }[]
  if (!rows.length) return { where: 'p.isFinal = 1', params: [] }
  // 任一本的手动加入都排除这张，只需一次按照片编号的索引探测。
  const parts = [`EXISTS (${manualMemberSql('anyAlbum')})`]
  const params: unknown[] = []
  for (const r of rows) {
    const filter = parseStoredFilter(r.filter)
    if (isEmptyFilter(filter)) continue
    const m = membershipSql(r.id, filter)
    parts.push(m.where)
    params.push(...m.params)
  }
  return { where: `p.isFinal = 1 AND NOT (${parts.join(' OR ')})`, params }
}

export type LooseSummary = {
  photoCount: number
  dateFrom: string | null
  dateTo: string | null
  previewPhotoIds: string[] // 与相册同样的取法：第一张是时间最早的，其余均匀取
}

/** 背景只取各组分到的相纸。按拍摄时间等距取成片，不足时再补其他照片。 */
export function backdropSample(targets: { id: number | 'loose'; count: number }[], total: number) {
  const db = getDB()
  const seen = new Set<string>()
  function sample({ where, params }: ReturnType<typeof membershipSql>, count: number) {
    const source = `FROM photos p INDEXED BY idx_photos_backdrop WHERE (${where}) AND p.thumbnailUrl IS NOT NULL AND p.thumbnailUrl != ''`
    const finals = source + ' AND p.isFinal=1'
    const edited = db.prepare(`SELECT COUNT(*) ${finals}`).pluck().get(...params) as number
    const n = edited >= count ? edited : db.prepare(`SELECT COUNT(*) ${source}`).pluck().get(...params) as number
    const positions: number[] = []
    function spreadRows(size: number, take: number, offset: number) {
      for (let i = 0; i < take; i++) positions.push(offset + 1 + Math.floor((i + 0.5) * size / take))
    }
    spreadRows(edited, Math.min(edited, count), 0)
    if (edited < count) spreadRows(n - edited, Math.min(n, count) - edited, edited)
    if (!positions.length) return
    // 成片已经足够时，所有采样位都在成片区间内，其他照片无需计算时刻或参与窗口排序。
    const candidates = edited >= count ? finals : source
    const rows = db.prepare(`SELECT id FROM (
      SELECT p.id, ROW_NUMBER() OVER (ORDER BY p.isFinal DESC, ${TAKEN_SQL()}, p.id) AS rn ${candidates}
    ) WHERE rn IN (SELECT value FROM json_each(?)) ORDER BY rn`).all(...params, JSON.stringify(positions)) as { id: string }[]
    for (const row of rows) seen.add(row.id)
  }
  for (const { id, count } of targets) {
    const scope = id === 'loose' ? looseSql() : membershipSql(id, parseStoredFilter(getRow(id).filter))
    sample(scope, count)
  }
  // 同一照片在多本相册中只展示一次，缺口从全库补。
  if (seen.size < total) sample({ where: 'p.id NOT IN (SELECT value FROM json_each(?))', params: [JSON.stringify([...seen])] }, total - seen.size)
  return wallThumbnails([...seen])
}

export function wallThumbnails(ids: string[]) {
  return getDB().prepare(`SELECT p.id, p.thumbnailUrl, COALESCE(NULLIF(p.aspectRatio, 0), 1.0 * p.width / NULLIF(p.height, 0)) AS aspectRatio
    FROM json_each(?) j JOIN photos p ON p.id = j.value WHERE p.thumbnailUrl IS NOT NULL ORDER BY j.key`).all(JSON.stringify(ids))
}


export function getLoose(): LooseSummary {
  const cache = currentStats()
  if (cache?.loose) return { ...cache.loose, previewPhotoIds: [...cache.loose.previewPhotoIds] }
  const db = getDB()
  const { where, params } = looseSql()
  const stat = db
    .prepare(`SELECT COUNT(*) AS n, MIN(${DAY_SQL()}) AS dFrom, MAX(${DAY_SQL()}) AS dTo FROM photos p WHERE ${where}`)
    .get(...params) as { n: number; dFrom: string | null; dTo: string | null }
  // 散页都是成片。首张作封面，剩余照片的两个位置与 pickPreviewIds 相同。
  const positions = stat.n ? [1, ...spreadPositions(stat.n - 1, 2).map(i => i + 2)] : []
  const previewPhotoIds = positions.length ? db.prepare(`
    SELECT id FROM (SELECT p.id, ROW_NUMBER() OVER (ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()}, p.id) AS rn
      FROM photos p WHERE ${where}) WHERE rn IN (SELECT value FROM json_each(?)) ORDER BY rn
  `).pluck().all(...params, JSON.stringify(positions)) as string[] : []
  const result = { photoCount: stat.n, dateFrom: stat.dFrom, dateTo: stat.dTo, previewPhotoIds }
  if (cache) cache.loose = { ...result, previewPhotoIds: [...previewPhotoIds] }
  return result
}

/** 散页里的照片，按拍摄时间排序 */
export function listLoosePhotos(opts: PageOptions = {}): { total: number; photos: BriefPhoto[] } {
  const { where, params } = looseSql()
  const db = getDB()
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${FROM_PHOTOS} WHERE ${where}`).get(...params) as { n: number }).n
  const tail = orderLimitSql(opts)
  const photos = db.prepare(`SELECT ${BRIEF_COLUMNS} FROM ${FROM_PHOTOS} WHERE ${where}${tail.sql}`).all(...params, ...tail.params) as BriefPhoto[]
  return { total, photos: briefRows(photos) }
}

// ---------- 预览（只读，不改任何数据） ----------

/**
 * 预览要看哪些照片。给了 albumId 就是这本相册换成 filter 后的实际成员（含手动加入、不含手动移出）；
 * 没给（还没建的相册）就是按条件收进的照片，没有条件时返回 null
 */
function previewScope(albumId: unknown, filter: PhotoFilter): { where: string; params: unknown[] } | null {
  if (albumId == null) return isEmptyFilter(filter) ? null : filterToSql(filter)
  if (typeof albumId !== 'number' || !Number.isInteger(albumId) || albumId <= 0) throw new ApiError(400, 'albumId 必须是正整数')
  getRow(albumId)
  return membershipSql(albumId, filter)
}

/**
 * 保存前的封面预览（只读）：{ filter?, albumId?, coverPhotoId? }。返回实际封面和相册墙上会叠放的几张（取法与相册墙相同），
 * 以及所选封面暂时用不上的原因：removed = 已被手动移出这本相册，outside = 不在当前收纳范围内
 */
export function previewCover(input: unknown): {
  restarted?: boolean
  historyLimit?: number
  coverPhotoId: string | null
  reason: 'removed' | 'outside' | null
  photos: { id: string; thumbnailUrl: string | null }[]
} {
  const body = asBody(input)
  assertKeys(body, ['filter', 'albumId', 'coverPhotoId', 'excludeCoverIds', 'restoreAuto'])
  const skip = body.excludeCoverIds
  if (skip !== undefined && (!Array.isArray(skip) || skip.length > COVER_HISTORY_LIMIT ||
      skip.some(id => typeof id !== 'string' || !id || id.length > 128))) {
    throw new ApiError(400, '封面预览记录无效')
  }
  const scope = previewScope(body.albumId, validateFilter(body.filter))
  const selected = typeof body.coverPhotoId === 'string' && body.coverPhotoId ? body.coverPhotoId : null
  if (!scope) return { coverPhotoId: null, reason: null, photos: [] }
  const db = getDB()
  const { cover, chosen, photos: ids, restarted } = albumCovers(body.albumId as number | undefined, scope, selected,
    undefined, false, skip, undefined, body.restoreAuto === true)
  let reason: 'removed' | 'outside' | null = null
  if (selected && !chosen) {
    const removed = body.albumId != null && db.prepare('SELECT 1 FROM album_photos WHERE albumId = ? AND photoId = ? AND mode = -1').get(body.albumId, selected)
    reason = removed ? 'removed' : 'outside'
  }
  const thumb = db.prepare('SELECT thumbnailUrl FROM photos WHERE id = ?')
  const photos = ids.map((id) => ({
    id,
    thumbnailUrl: (thumb.get(id) as { thumbnailUrl: string | null }).thumbnailUrl,
  }))
  return { coverPhotoId: cover, reason, photos, ...(cover ? { historyLimit: COVER_HISTORY_LIMIT } : {}), ...(restarted ? { restarted } : {}) }
}

/** 新建相册会收进哪些照片：给定筛选条件，返回数量、成片数、日期范围、按时间均匀取样的若干张和零匹配诊断 */
export function previewFilter(input: unknown): {
  total: number
  editedCount: number
  dateFrom: string | null
  dateTo: string | null
  sample: BriefPhoto[]
  zeroHint: ZeroHint | null
} {
  const body = asBody(input)
  assertKeys(body, ['filter', 'limit', 'albumId'])
  const filter = validateFilter(body.filter)
  const scope = previewScope(body.albumId, filter)
  if (!scope) return { total: 0, editedCount: 0, dateFrom: null, dateTo: null, sample: [], zeroHint: null } // 没有条件的相册只含手动加入的照片
  const limit = body.limit == null ? 12 : body.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0 || limit > 1000) throw new ApiError(400, 'limit 必须是 0 到 1000 之间的整数')
  const { where, params } = scope
  const db = getDB()
  const stat = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(p.isFinal), 0) AS edited, MIN(${DAY_SQL()}) AS dFrom, MAX(${DAY_SQL()}) AS dTo FROM photos p WHERE ${where}`)
    .get(...params) as { n: number; edited: number; dFrom: string | null; dTo: string | null }

  let sample: BriefPhoto[] = []
  if (limit > 0 && stat.n > 0) {
    if (stat.n <= limit) {
      const tail = orderLimitSql({ limit })
      sample = briefRows(db.prepare(`SELECT ${BRIEF_COLUMNS} FROM ${FROM_PHOTOS} WHERE ${where}${tail.sql}`).all(...params, ...tail.params) as BriefPhoto[])
    } else {
      // 按时间均匀取样：取出有序 id 列表后均匀抽 limit 个，避免在 SQL 里反复 OFFSET
      const orderedIds = db
        .prepare(`SELECT p.id FROM photos p WHERE ${where} ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} ASC, p.id ASC`)
        .all(...params) as { id: string }[]
      const picked: string[] = []
      const seen = new Set<number>()
      for (let i = 0; i < limit; i++) {
        const idx = limit === 1 ? 0 : Math.min(orderedIds.length - 1, Math.floor((i * (orderedIds.length - 1)) / (limit - 1)))
        if (seen.has(idx)) continue
        seen.add(idx)
        picked.push(orderedIds[idx].id)
      }
      if (picked.length) {
        const rows = db
          .prepare(`SELECT ${BRIEF_COLUMNS} FROM ${FROM_PHOTOS} WHERE p.id IN (${picked.map(() => '?').join(',')})`)
          .all(...picked) as BriefPhoto[]
        const byId = new Map(briefRows(rows).map((r) => [r.id, r]))
        sample = picked.map((id) => byId.get(id)).filter((r): r is BriefPhoto => !!r)
      }
    }
  }

  const zeroHint = stat.n === 0 && !isEmptyFilter(filter) ? diagnoseZeroFilter(filter) : null
  return { total: stat.n, editedCount: stat.edited, dateFrom: stat.dFrom, dateTo: stat.dTo, sample, zeroHint }
}

/**
 * 新建相册预览里的照片网格：按拍摄时间顺序分批取出命中的照片（只含网格要用的轻量字段），
 * 前端在网格内滚动到底时再取下一批。没有条件时返回空
 */
export function previewFilterPage(input: unknown): { photos: { id: string; thumbnailUrl: string | null; miniThumbnailUrl: string | null; isFinal: number; localDay: string | null }[] } {
  const body = asBody(input)
  assertKeys(body, ['filter', 'offset', 'limit', 'albumId'])
  const scope = previewScope(body.albumId, validateFilter(body.filter))
  if (!scope) return { photos: [] }
  const limit = body.limit == null ? 60 : body.limit
  const offset = body.offset == null ? 0 : body.offset
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new ApiError(400, 'limit 必须是 1 到 500 之间的整数')
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) throw new ApiError(400, 'offset 必须是不小于 0 的整数')
  const { where, params } = scope
  const photos = getDB()
    .prepare(
      `SELECT p.id, p.thumbnailUrl, p.miniThumbnailUrl, p.isFinal, ${DAY_SQL()} AS localDay FROM photos p WHERE ${where}
       ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} ASC, p.id ASC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as { id: string; thumbnailUrl: string | null; miniThumbnailUrl: string | null; isFinal: number; localDay: string | null }[]
  return { photos }
}

/**
 * 对一批照片 id 做“加入 / 移出”前的预览：哪些现在已是成员、哪些不是、哪些库里不存在。
 * 加入只会改变 nonMembers，移出只会改变 currentMembers
 */
export function previewPhotos(albumId: number, input: unknown): { unknown: string[]; currentMembers: string[]; nonMembers: string[] } {
  const row = getRow(albumId)
  const { known, unknown } = splitKnown(checkIds(asBody(input).ids))
  const m = membershipSql(albumId, parseStoredFilter(row.filter))
  const is = getDB().prepare(`SELECT 1 FROM photos p WHERE ${m.where} AND p.id = ?`)
  const currentMembers: string[] = []
  const nonMembers: string[] = []
  for (const id of known) (is.get(...m.params, id) ? currentMembers : nonMembers).push(id)
  return { unknown, currentMembers, nonMembers }
}

/**
 * 一批照片分别在哪些相册里（只读）：对每本相册返回这批 id 里属于它成员的那些。
 * 按成员规则逐本相册查询，id 分块以避开 SQLite 的参数个数上限；没有任何成员的相册也会返回（memberIds 为空）
 */
export function membershipOf(input: unknown): { albumId: number; memberIds: string[] }[] {
  const ids = checkIds(asBody(input).ids)
  const db = getDB()
  const CHUNK = 500
  const rows = db.prepare('SELECT id, filter FROM albums ORDER BY id').all() as { id: number; filter: string | null }[]
  return rows.map((r) => {
    const m = membershipSql(r.id, parseStoredFilter(r.filter))
    const memberIds: string[] = []
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK)
      const found = db
        .prepare(`SELECT p.id AS id FROM photos p WHERE ${m.where} AND p.id IN (${part.map(() => '?').join(',')})`)
        .all(...m.params, ...part) as { id: string }[]
      for (const f of found) memberIds.push(f.id)
    }
    return { albumId: r.id, memberIds }
  })
}

// ---------- 手动移出的照片 ----------

// 即使明细损坏，也不能把新版移动当成早期记录单独加回。
const RECORDED = `(EXISTS (SELECT 1 FROM album_moves m WHERE m.fromAlbumId=ap.albumId
  AND m.photoId=ap.photoId AND m.movedAt=ap.addedAt AND m.batchId IS NOT NULL)
  OR EXISTS (SELECT 1 FROM album_move_items i JOIN album_move_batches b ON b.firstId=i.batchId
  WHERE i.photoId=ap.photoId AND b.fromAlbumId=ap.albumId AND b.movedAt=ap.addedAt))`

// 早期记录只能恢复当前原册。避免换库、换图或改条件后，旧页面仍能用原来的按钮加回。
const VERSION = `json_array(${movePhotoVersion.map(c => 'p.' + c).join(',')})`
function earlyReceipt(albumId: number, filter: string | null, id: string, at: string | null, version: string, match: number) {
  return signAlbumChange(['early', albumId, filter, id, at, version, match])
}

export function restoreEarlyRemoval(albumId: number, input: unknown) {
  const { id, removedAt, restoreKey } = asBody(input)
  if (typeof id !== 'string' || typeof removedAt !== 'string') throw new ApiError(400, '无效的移出记录')
  const db = getDB()
  return db.transaction(() => {
    const source = getRow(albumId)
    const filter = parseStoredFilter(source.filter)
    const f = isEmptyFilter(filter) ? null : filterToSql(filter)
    const old = db.prepare(`SELECT ${VERSION} AS version, CASE WHEN ${f?.where || '0'} THEN 1 ELSE 0 END AS matched
      FROM album_photos ap JOIN photos p ON p.id=ap.photoId
      WHERE ap.albumId=? AND ap.photoId=? AND ap.mode=-1 AND ap.addedAt=? AND NOT ${RECORDED}`)
      .get(...(f?.params ?? []), albumId, id, removedAt) as { version: string; matched: number } | undefined
    if (!old || restoreKey !== earlyReceipt(albumId, source.filter, id, removedAt, old.version, old.matched)) {
      throw new ApiError(409, '移出记录已更改')
    }
    if (filter) resetPhotos(albumId, { ids: [id] })
    else addPhotos(albumId, { ids: [id] })
    const m = membershipSql(albumId, filter)
    return { returned: !!db.prepare(`SELECT 1 FROM photos p WHERE p.id=? AND ${m.where}`).get(id, ...m.params) }
  }).immediate()
}

export type RemovedPhoto = BriefPhoto & {
  recorded: boolean
  restoreKey?: string
  removedAt: string | null // album_photos.addedAt（移出时间）
  matchesFilter: boolean // 当前筛选条件下是否会被自动收进（无筛选条件的相册恒为 false）
}

/**
 * 列出相册里手动移出（mode = -1）的照片，支持分页和按拍摄时间排序（无日期排最后）。
 * 同时返回 removedAt（移出时间）与 matchesFilter（清除移出记录后是否符合当前筛选条件），
 * 不改已有 previewPhotos（它走 membershipSql，会把 mode = -1 全部算作 nonMembers）。
 */
export function listRemovedPhotos(albumId: number, opts: PageOptions = {}): { total: number; photos: RemovedPhoto[] } {
  const row = getRow(albumId)
  const filter = parseStoredFilter(row.filter)
  const f = isEmptyFilter(filter) ? null : filterToSql(filter)
  const matchExpr = f ? `(CASE WHEN (${f.where}) THEN 1 ELSE 0 END)` : '0'
  const matchParams = f ? f.params : []
  const db = getDB()
  const total = (
    db
      .prepare('SELECT COUNT(*) AS n FROM album_photos ap JOIN photos p ON p.id = ap.photoId WHERE ap.albumId = ? AND ap.mode = -1')
      .get(albumId) as { n: number }
  ).n
  const tail = orderLimitSql(opts)
  const raw = db
    .prepare(
      `SELECT ${BRIEF_COLUMNS}, ap.addedAt AS removedAt, ${RECORDED} AS recorded, ${VERSION} AS version, ${matchExpr} AS matchesFilter
       FROM album_photos ap
       JOIN photos p ON p.id = ap.photoId
       LEFT JOIN place_groups g ON g.id = p.placeGroupId
       WHERE ap.albumId = ? AND ap.mode = -1${tail.sql}`,
    )
    .all(...matchParams, albumId, ...tail.params) as (BriefPhoto & { removedAt: string | null; recorded: number; version: string; matchesFilter: number })[]
  return {
    total,
    photos: briefRows(raw).map(({ version, ...r }) => ({
      ...r, recorded: !!r.recorded, matchesFilter: r.matchesFilter === 1,
      ...(!r.recorded && { restoreKey: earlyReceipt(albumId, row.filter, r.id, r.removedAt, version, r.matchesFilter) }),
    })),
  }
}
