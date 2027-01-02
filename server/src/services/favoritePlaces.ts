import { latitudeMargin } from '../utils/gcj02'
import { getDB } from '../db'
import { withAlbumFilterRewrites, rewriteAlbumFilter } from './albumMoves'
import { ApiError } from '../utils/apiError'
import { TAKEN_SQL } from './photoFilter'
import { ORIGINAL_SQL, PHOTO_PLACE_NAMES_SQL } from './placeName'
import { favoriteIdSql, placePatches } from './places'
import type { PhotoPlacePatch } from './websocket'

/**
 * 常用地点：主人给一个圆形范围起的名字（如「家」）。范围内的照片显示这个名字，原地名一起保留（见 placeName.ts）。
 * 照片归哪个常用地点由 places.ts 的 favoriteIdSql 判断。增删改时只更新受影响的照片。
 */

// 前端 web/src/utils/placesApi.ts 的同名常量用于拖动范围时即时限制滑块。
export const FAVORITE_RADIUS = { min: 50, max: 500, default: 200 }
const MAX_NAME = 30

export type FavoritePlace = {
  id: number
  name: string
  lat: number
  lng: number
  radius: number
  photoCount: number
  coverThumbnailUrl: string | null
  /** 范围内的照片原来叫什么，张数多的在前 */
  originalNames: string[]
  excludedNames: string[]
}

export type FavoriteChange = {
  favorite: FavoritePlace | null
  /** 名字有变化的照片 */
  updated: PhotoPlacePatch[]
  /** 地点条件里的旧名字换成了新名字的相册数 */
  albumsRenamed: number
  /** 移除后，地点条件仍写着这个名字、但已经没有照片叫它的相册 */
  albumsAffected: string[]
}

type FavoriteRow = { id: number; name: string; lat: number; lng: number; radius: number; excludedNames: string }

// 列表封面和调整范围时的预览共用顺序，拍摄时刻相同时按 id 固定下来。
const newestFirst = `${TAKEN_SQL('p')} DESC, p.id`

export function listFavorites(): FavoritePlace[] {
  const db = getDB()
  const rows = db.prepare('SELECT id, name, lat, lng, radius, excludedNames FROM favorite_places ORDER BY id').all() as FavoriteRow[]
  const names = db
    .prepare(
      `WITH ranked AS (
         SELECT favoritePlaceId AS id, placeOriginalName AS name, thumbnailUrl,
           ROW_NUMBER() OVER (PARTITION BY favoritePlaceId ORDER BY ${newestFirst}) AS rn
         FROM photos p WHERE favoritePlaceId IS NOT NULL
       )
       SELECT id, name, COUNT(*) AS n, MAX(CASE WHEN rn = 1 THEN thumbnailUrl END) AS cover
       FROM ranked GROUP BY id, name ORDER BY n DESC, name`,
    )
    .all() as { id: number; name: string | null; n: number; cover: string | null }[]
  return rows.map((f) => {
    const mine = names.filter((x) => x.id === f.id)
    return {
      ...f, excludedNames: JSON.parse(f.excludedNames),
      photoCount: mine.reduce((sum, x) => sum + x.n, 0),
      coverThumbnailUrl: mine.find(x => x.cover)?.cover ?? null,
      originalNames: mine.flatMap((x) => (x.name ? [x.name] : [])),
    }
  })
}

// 预览拖动范围：除当前正在编辑的圆以外，其他圆的归属与保存时共用同一个查询。
export function favoritePhotos(skip: number | null) {
  return getDB().prepare(`SELECT p.id, p.geoLat AS lat, p.geoLng AS lng, p.thumbnailUrl,
    ${ORIGINAL_SQL('p')} AS original, ${favoriteIdSql('?')} AS otherId
    FROM photos p WHERE p.geoLat IS NOT NULL AND p.geoLng IS NOT NULL ORDER BY ${newestFirst}`).all(skip)
}

const one = (id: number) => listFavorites().find((f) => f.id === id) ?? null

export type FavoriteInput = { name?: unknown; lat?: unknown; lng?: unknown; radius?: unknown; excludedNames?: unknown }

function readInput(input: FavoriteInput, old: FavoriteRow | null): Omit<FavoriteRow, 'id'> {
  const name = input.name === undefined && old ? old.name : typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw new ApiError(400, '名字不能为空')
  if (name.length > MAX_NAME) throw new ApiError(400, `名字不能超过 ${MAX_NAME} 个字符`)
  const lat = input.lat === undefined && old ? old.lat : input.lat
  const lng = input.lng === undefined && old ? old.lng : input.lng
  assertCoords(lat, lng)
  const radius = input.radius === undefined ? (old?.radius ?? FAVORITE_RADIUS.default) : input.radius
  if (typeof radius !== 'number' || !(radius >= FAVORITE_RADIUS.min && radius <= FAVORITE_RADIUS.max)) {
    throw new ApiError(400, `范围必须在 ${FAVORITE_RADIUS.min} 到 ${FAVORITE_RADIUS.max} 米之间`)
  }
  const same = getDB().prepare('SELECT id FROM favorite_places WHERE name = ?').get(name) as { id: number } | undefined
  if (same) {
    const mine = old && (old as FavoriteRow).id === same.id
    if (!mine) throw new ApiError(409, '已有同名的常用地点')
  }
  const excluded = input.excludedNames === undefined ? JSON.parse(old?.excludedNames ?? '[]') : input.excludedNames
  if (!Array.isArray(excluded) || excluded.some(n => typeof n !== 'string')) throw new ApiError(400, '移出的原地名不正确')
  return { name, excludedNames: JSON.stringify([...new Set(excluded)].sort()), lat: lat as number, lng: lng as number, radius: Math.round(radius) }
}

export function assertCoords(lat: unknown, lng: unknown): asserts lat is number {
  const ok = typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  if (!ok) throw new ApiError(400, '坐标不正确')
}

// 只有原来归这个圆的照片、或落入新圆的照片可能换归属。重叠、排除名单仍由 favoriteIdSql 决定。
// 单张手填名可能遮住归属变化；变化清单只返回最终地名或原地名有差异的照片。
function change(write: () => number | null, albums: () => Partial<FavoriteChange> = () => ({}), removedId?: number): FavoriteChange {
  return withAlbumFilterRewrites(() => {
    const db = getDB()
    const id = write()
    const circle = id == null ? null : rowOf(id)
    // 同时查两种纬度，最后只按有效坐标算距离，覆盖手动纠偏、跨日期变更线和极区。
    const ids = db.prepare(`SELECT id FROM photos WHERE favoritePlaceId = @id
      UNION SELECT id FROM photos WHERE (latitude BETWEEN @lat-@margin AND @lat+@margin
        OR manualLat BETWEEN @lat-@margin AND @lat+@margin)
        AND dist_m(@lat,@lng,geoLat,geoLng) <= @radius`).pluck().all({
      id: id ?? removedId, lat: circle?.lat ?? null, lng: circle?.lng ?? null,
      radius: circle?.radius ?? null, margin: circle ? latitudeMargin(circle.radius) : null,
    })
    const json = JSON.stringify(ids)
    db.prepare(`WITH choices AS MATERIALIZED (
        SELECT p.id, ${favoriteIdSql()} AS chosen FROM photos p WHERE p.id IN (SELECT value FROM json_each(?))
      ) UPDATE photos AS p SET favoritePlaceId=c.chosen FROM choices c
      WHERE p.id=c.id AND p.favoritePlaceId IS NOT c.chosen`).run(json)
    const names = PHOTO_PLACE_NAMES_SQL('p')
    const changed = db.prepare(`UPDATE photos AS p SET (locationName, placeOriginalName) = (${names})
      WHERE p.id IN (SELECT value FROM json_each(?)) AND (locationName, placeOriginalName) IS NOT (${names})
      RETURNING id, rowid AS pos`).all(json) as { id: string; pos: number }[]
    changed.sort((a, b) => a.pos - b.pos)
    return { favorite: id == null ? null : one(id), updated: placePatches(changed.map(p => p.id)), albumsRenamed: 0, albumsAffected: [], ...albums() }
  })
}

/** id：撤销移除时用原来的编号放回去 */
export function createFavorite(input: FavoriteInput & { id?: unknown }): FavoriteChange {
  const v = readInput(input, null)
  const db = getDB()
  const free = typeof input.id === 'number' && Number.isInteger(input.id) && !db.prepare('SELECT 1 FROM favorite_places WHERE id = ?').get(input.id)
  const now = new Date().toISOString()
  return change(() =>
    Number(
      db
        .prepare('INSERT INTO favorite_places (id, name, lat, lng, radius, excludedNames, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(free ? input.id : null, v.name, v.lat, v.lng, v.radius, v.excludedNames, now, now).lastInsertRowid,
    ),
  )
}

const rowOf = (id: number) => {
  const row = getDB().prepare('SELECT id, name, lat, lng, radius, excludedNames FROM favorite_places WHERE id = ?').get(id) as FavoriteRow | undefined
  if (!row) throw new ApiError(404, '常用地点不存在')
  return row
}

export function updateFavorite(id: number, input: FavoriteInput): FavoriteChange {
  const old = rowOf(id)
  const v = readInput(input, old)
  return change(
    () => {
      getDB().prepare('UPDATE favorite_places SET name = ?, lat = ?, lng = ?, radius = ?, excludedNames = ?, updatedAt = ? WHERE id = ?').run(v.name, v.lat, v.lng, v.radius, v.excludedNames, new Date().toISOString(), id)
      return id
    },
    () => ({ albumsRenamed: v.name === old.name ? 0 : renameInAlbums(old.name, v.name) }),
  )
}

export function deleteFavorite(id: number): FavoriteChange {
  const old = rowOf(id)
  return change(
    () => {
      getDB().prepare('DELETE FROM favorite_places WHERE id = ?').run(id)
      return null
    },
    () => ({ albumsAffected: stillUsed(old.name) ? [] : albumsUsing(old.name).map((a) => a.name) }),
    id,
  )
}

// ---------- 相册的地点条件 ----------

const stillUsed = (name: string) => !!getDB().prepare('SELECT 1 FROM photos WHERE locationName = ? OR placeOriginalName = ? LIMIT 1').get(name, name)

function albumsUsing(name: string): { id: number; name: string; filter: { placeNames: string[] } }[] {
  const rows = getDB().prepare('SELECT id, name, filter FROM albums WHERE filter IS NOT NULL').all() as { id: number; name: string; filter: string }[]
  return rows.flatMap((r) => {
    try {
      const filter = JSON.parse(r.filter)
      return Array.isArray(filter?.placeNames) && filter.placeNames.includes(name) ? [{ id: r.id, name: r.name, filter }] : []
    } catch {
      return [] // 条件损坏的相册不动
    }
  })
}

/** 改名后，相册地点条件里的旧名字跟着换，相册不会因为改名少照片；还有别的照片叫旧名字时两个都留 */
function renameInAlbums(from: string, to: string): number {
  const keep = stillUsed(from)
  const list = albumsUsing(from)
  for (const a of list) {
    const next = a.filter.placeNames.flatMap((n) => (n !== from ? [n] : keep ? [n, to] : [to]))
    rewriteAlbumFilter(a.id, JSON.stringify({ ...a.filter, placeNames: [...new Set(next)] }), true)
  }
  return list.length
}
