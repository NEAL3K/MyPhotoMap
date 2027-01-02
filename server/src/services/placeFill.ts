import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { withAlbumFilterRewrites } from './albumMoves'
import { ApiError } from '../utils/apiError'
import { distanceMeters } from '../utils/gcj02'
import { takenMs } from './days'
import { assertCoords } from './favoritePlaces'
import { UNPLACED_SQL } from './placeSuggest'
import { settlePlaces, geocodeOf, MAX_NAME_LENGTH, placePatches, resolvePhotos, setGeocode } from './places'
import { moveGroupFilters, restoreGroupFilters } from './placeGroupFilters'
import { rememberFill, takeFill } from './placeFillUndo'
import type { PhotoPlacePatch } from './websocket'

/**
 * 补填或修正照片地点：确认推荐、选一个地点，或只写名字。
 * 填的内容存在照片的 manual* 列（只写名字的存 placeOverride），不碰照片自带的 latitude / longitude，也不写原图。
 */

export type FillPlace = {
  name: string | null
  lat: number | null // 只写名字的没有坐标
  lng: number | null
  city: string | null
  country: string | null
  /** 这个地点来自哪个已有的地点组：查过的地名、候选直接沿用，不再请求地图服务 */
  groupId: number | null
}

/** place 为 null = 清除已填的地点 */
export type FillItem = { photoIds: string[]; place: FillPlace | null }

/** 填之前的样子，撤销时原样放回 */
export type FillState = {
  id: string
  placeOverride: string | null
  placeNameMode: string | null
  gpsArea: string | null
  // 整批撤销的校验信息只随第一张返回。
  filterSignatures?: string[]
  manualRevision?: string
  area?: string | null
  groupName?: string | null
  manualLat: number | null
  manualLng: number | null
  manualName: string | null
  manualCity: string | null
  manualCountry: string | null
  placeGroupId: number | null
}

export type FillResult = { updated: PhotoPlacePatch[]; previous: FillState[]; albumsChanged: boolean; othersChanged: boolean }

const STATE_COLUMNS = ['placeOverride', 'placeNameMode', 'gpsArea', 'manualLat', 'manualLng', 'manualName', 'manualCity', 'manualCountry', 'placeGroupId'] as const
const SAME_PLACE = 200 // 米：离原来的地点组不超过这个距离，才算还在那里
const SAME_VISIT = 24 * 3600 * 1000 // 与地点组的时间相差不到一天才直接并进去，否则会把那个组的时间范围拉长

const optionalText = (v: unknown, label: string): string | null => {
  if (v == null) return null
  if (typeof v !== 'string') throw new ApiError(400, `${label} 必须是字符串`)
  const s = v.trim()
  if (s.length > MAX_NAME_LENGTH) throw new ApiError(400, `地名不能超过 ${MAX_NAME_LENGTH} 个字符`)
  return s || null
}

function readPlace(raw: unknown): FillPlace | null {
  if (raw === null) return null
  if (typeof raw !== 'object' || raw === undefined) throw new ApiError(400, 'place 必须是对象或 null')
  const o = raw as Record<string, unknown>
  const name = optionalText(o.name, 'name')
  const located = o.lat != null || o.lng != null
  if (located) assertCoords(o.lat, o.lng)
  else if (!name) throw new ApiError(400, '地名不能为空')
  if (o.groupId != null && !Number.isInteger(o.groupId)) throw new ApiError(400, 'groupId 必须是整数')
  return {
    name,
    lat: located ? (o.lat as number) : null,
    lng: located ? (o.lng as number) : null,
    city: optionalText(o.city, 'city'),
    country: optionalText(o.country, 'country'),
    groupId: (o.groupId as number | null | undefined) ?? null,
  }
}

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')

export function validateFill(raw: unknown): FillItem[] {
  if (!Array.isArray(raw) || !raw.length) throw new ApiError(400, 'items 必须是非空数组')
  const seen = new Set<string>()
  return raw.map((x) => {
    if (!isIdList(x?.photoIds)) throw new ApiError(400, 'photoIds 必须是非空字符串数组')
    for (const id of x.photoIds) {
      if (seen.has(id)) throw new ApiError(400, '同一张照片不能填两次')
      seen.add(id)
    }
    return { photoIds: x.photoIds, place: readPlace(x.place) }
  })
}

/** 界面算位置时照片的拍摄时间；写入前要求照片仍然没有地点、时间也没变 */
export type FillExpect = { id: string; dateTaken: string; tzOffset: string | null; tzInferred: number | null }

/** items 里的每张照片都要有一条，缺了或多了都拒绝。没传返回 undefined（不核对） */
export function validateExpect(raw: unknown, items: FillItem[]): FillExpect[] | undefined {
  if (raw === undefined) return undefined
  const wanted = new Set(items.flatMap((i) => i.photoIds))
  if (!Array.isArray(raw) || raw.length !== wanted.size) throw new ApiError(400, 'expected 必须与照片一一对应')
  return raw.map((x) => {
    if (!wanted.delete(x?.id) || typeof x.dateTaken !== 'string' || (x.tzOffset !== null && typeof x.tzOffset !== 'string')
      || ![null, 0, 1].includes(x.tzInferred)) throw new ApiError(400, 'expected 必须与照片一一对应')
    return { id: x.id, dateTaken: x.dateTaken, tzOffset: x.tzOffset, tzInferred: x.tzInferred }
  })
}

// 预览之后别处填了地点、重新扫描改了时间，或同一次保存又提交了一遍：整批不写
function assertUnchanged(expected: FillExpect[]) {
  const same = getDB()
    .prepare(`SELECT COUNT(*) FROM json_each(?) j JOIN photos p ON p.id = json_extract(j.value, '$.id')
      WHERE ${UNPLACED_SQL()} AND p.dateTaken = json_extract(j.value, '$.dateTaken') AND p.tzOffset IS json_extract(j.value, '$.tzOffset')
        AND p.tzInferred IS json_extract(j.value, '$.tzInferred')
        AND COALESCE(p.timeFromFile, 0) = 0 AND COALESCE(p.timePending, 0) = 0`)
    .pluck().get(JSON.stringify(expected))
  if (same !== expected.length) throw new ApiError(409, '照片的地点或拍摄时间已改变')
}

type PhotoRow = FillState & { latitude: number | null; longitude: number | null; dateTaken: string | null; tzOffset: string | null }

function load(ids: string[]): Map<string, PhotoRow> {
  const rows = getDB()
    .prepare(`SELECT p.id, p.latitude, p.longitude, p.dateTaken, p.tzOffset,
      json_object('autoName', g.autoName, 'city', g.city, 'country', g.country) AS area, g.overrideName AS groupName,
      ${STATE_COLUMNS.map((c) => `p.${c}`).join(', ')} FROM json_each(?) j JOIN photos p ON p.id = j.value LEFT JOIN place_groups g ON g.id = p.placeGroupId`)
    .all(JSON.stringify(ids)) as PhotoRow[]
  const map = new Map(rows.map((r) => [r.id, r]))
  if (ids.some((id) => !map.has(id))) throw new ApiError(404, '照片不存在')
  return map
}

const stateOf = (r: PhotoRow): FillState => ({ id: r.id, area: r.area, groupName: r.groupName, ...(Object.fromEntries(STATE_COLUMNS.map((c) => [c, r[c]])) as Pick<FillState, typeof STATE_COLUMNS[number]>) })

// 只核对手动内容。重扫、自动地名更新或重建组编号不会使撤销失效。
function manualRevision(rows: Map<string, PhotoRow>) {
  const data = [...rows.values()].map(p => [p.id, p.placeOverride, p.placeNameMode, p.groupName, p.manualLat, p.manualLng, p.manualName, p.manualCity, p.manualCountry])
  return createHash('sha256').update(JSON.stringify(data)).digest('base64url')
}

function write(states: FillState[]) {
  const stmt = getDB().prepare(`UPDATE photos SET ${STATE_COLUMNS.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`)
  for (const s of states) stmt.run(s)
}

type SourceGroup = { id: number; lat: number; lng: number; startTime: string | null; endTime: string | null; city: string | null; country: string | null }

export function fillPlaces(items: FillItem[], expected?: FillExpect[]): FillResult {
  const db = getDB()
  return withAlbumFilterRewrites(() => {
    const ids = items.flatMap((i) => i.photoIds)
    const rows = load(ids)
    if (expected) assertUnchanged(expected)
    const previous = ids.map((id) => stateOf(rows.get(id)!))
    const cloneFrom = new Map<string, number>()
    const favorites = new Map<string, string>()
    const next = items.flatMap(({ photoIds, place }) => {
      const located = place?.lat != null && place.lng != null
      const source =
        located && place.groupId != null
          ? (db.prepare('SELECT id, lat, lng, startTime, endTime, city, country FROM place_groups WHERE id = ?').get(place.groupId) as SourceGroup | undefined)
          : undefined
      const near = !!source && distanceMeters(source.lat, source.lng, place!.lat!, place!.lng!) <= SAME_PLACE
      // 选的是常用地点、坐标又在它的范围里：名字由常用地点给，不另记一份，以后改名、移除才会跟着变
      const favorite =
        located &&
        !!db.prepare('SELECT 1 FROM favorite_places WHERE name = ? AND dist_m(lat, lng, ?, ?) <= radius').get(place.name, place.lat, place.lng)
      return photoIds.map((id): FillState => {
        if (favorite && place?.name) favorites.set(id, place.name)
        const p = rows.get(id)!
        // 只移动位置时保留已有的手动名，自动名和常用地点由新位置决定。
        const keepName = located && !place.name
          ? p.placeOverride ?? (p.placeNameMode !== 'auto' ? p.groupName : null) ?? p.manualName
          : null
        const t = takenMs(p.dateTaken, p.tzOffset)
        const joins = near && t != null && !!source!.startTime && !!source!.endTime && t >= Date.parse(source!.startTime) - SAME_VISIT && t <= Date.parse(source!.endTime) + SAME_VISIT
        if (near) cloneFrom.set(id, source!.id)
        return {
          id,
          gpsArea: located && p.latitude != null && p.longitude != null ? p.gpsArea ?? (p.manualLat == null ? p.area ?? null : null) : null,
          placeNameMode: null,
          placeOverride: keepName ?? (place && (!located || (p.latitude != null && !favorite)) ? place.name : null),
          manualLat: located ? place.lat : null,
          manualLng: located ? place.lng : null,
          manualName: located && !favorite && p.latitude == null ? place.name : null,
          manualCity: located ? (place.city ?? (near ? source!.city : null)) : null,
          manualCountry: located ? (place.country ?? (near ? source!.country : null)) : null,
          placeGroupId: joins ? source!.id : null,
        }
      })
    })
    const fresh = lastGroupId()
    write(next)
    const othersChanged = regroup(ids, cloneFrom, () => {
      // 先把新组的地名接回，再统一写回，包括本轮重新分配到这里的其他照片。
      const auto = db.prepare("UPDATE photos SET placeNameMode = 'auto' WHERE id = ? AND placeGroupId IN (SELECT id FROM place_groups WHERE overrideName IS NOT NULL)")
      for (const { photoIds, place } of items) {
        if (place) continue
        for (const id of photoIds) {
          auto.run(id)
          restoreArea(id, rows.get(id)!.gpsArea, null, fresh)
        }
      }
    })
    // 确认的名字被移出或被更近的圆盖住时，保留这次明确选择。
    if (favorites.size) {
      const keep = db.prepare("UPDATE photos SET placeOverride = ? WHERE id = ? AND locationName IS NOT ?")
      const changed = [...favorites].filter(([id, name]) => keep.run(name, id, name).changes).map(([id]) => id)
      if (changed.length) resolvePhotos({ ids: changed })
    }
    const updated = placePatches(ids)
    const { undo, albumsChanged } = moveGroupFilters(rows, updated, fresh)
    previous[0].manualRevision = manualRevision(load(ids))
    rememberFill(previous, undo)
    return { updated, previous, albumsChanged, othersChanged }
  })
}

/** 撤销：按 fillPlaces 返回的 previous 原样放回 */
export function restoreFills(raw: unknown): { updated: PhotoPlacePatch[]; albumsChanged: boolean; othersChanged: boolean } {
  if (!Array.isArray(raw) || !raw.length) throw new ApiError(400, 'previous 必须是非空数组')
  const states = raw.map((x): FillState => {
    if (typeof x?.id !== 'string') throw new ApiError(400, 'previous 里缺少照片 id')
    const located = x.manualLat != null || x.manualLng != null
    if (located) assertCoords(x.manualLat, x.manualLng)
    if (x.placeGroupId != null && !Number.isInteger(x.placeGroupId)) throw new ApiError(400, 'placeGroupId 必须是整数')
    return {
      id: x.id,
      gpsArea: readArea(x.gpsArea),
      area: readArea(x.area),
      groupName: optionalText(x.groupName, 'groupName'),
      placeNameMode: x.placeNameMode === 'group' || x.placeNameMode === 'auto' ? x.placeNameMode : null,
      placeOverride: optionalText(x.placeOverride, 'placeOverride'),
      manualLat: located ? x.manualLat : null,
      manualLng: located ? x.manualLng : null,
      manualName: optionalText(x.manualName, 'manualName'),
      manualCity: optionalText(x.manualCity, 'manualCity'),
      manualCountry: optionalText(x.manualCountry, 'manualCountry'),
      placeGroupId: x.placeGroupId ?? null,
    }
  })
  return withAlbumFilterRewrites(() => {
    const { undo, pending } = takeFill(raw)
    const ids = states.map((s) => s.id)
    const rows = load(ids)
    if (raw[0].manualRevision !== manualRevision(rows)) {
      throw new ApiError(409, '照片的地点已修改，无法撤销')
    }
    const fresh = lastGroupId()
    write(states)
    const createdBy = new Map<number, string>()
    const othersChanged = regroup(ids, new Map(), () => {
      const mode = getDB().prepare('UPDATE photos SET placeNameMode = ? WHERE id = ?')
      for (const s of states) {
        restoreArea(s.id, s.area, s.groupName, fresh)
        mode.run(s.placeNameMode, s.id)
      }
    }, createdBy)
    const updated = placePatches(ids)
    const albumsChanged = restoreGroupFilters(undo, rows, states, updated, createdBy, pending)
    return { updated, albumsChanged, othersChanged }
  })
}

function readArea(raw: unknown): string | null {
  if (raw == null) return null
  if (typeof raw !== 'string' || raw.length > 4096) throw new ApiError(400, '区域格式错误')
  let a
  try { a = JSON.parse(raw) } catch { throw new ApiError(400, '区域格式错误') }
  return JSON.stringify({ autoName: optionalText(a?.autoName, 'autoName'), city: optionalText(a?.city, 'city'), country: optionalText(a?.country, 'country') })
}

const lastGroupId = () => getDB().prepare('SELECT COALESCE(MAX(id), 0) FROM place_groups').pluck().get() as number

function restoreArea(id: string, area: string | null | undefined, groupName: string | null | undefined, before: number) {
  if (!area) return
  getDB().prepare(`UPDATE place_groups SET autoName = json_extract(@area, '$.autoName'), city = json_extract(@area, '$.city'),
    country = json_extract(@area, '$.country'), overrideName = @groupName
    WHERE id > @before AND id = (SELECT placeGroupId FROM photos WHERE id = @id)`).run({ area, groupName: groupName ?? null, id, before })
}

// 坐标变了：重新分组。新建的组如果来自已有的地点，沿用那边查过的地名和候选
function regroup(ids: string[], cloneFrom: Map<string, number>, restore: () => void, createdBy?: Map<number, string>) {
  const db = getDB()
  // 原来的组可能在分组时变空删掉，先把要沿用的内容取出来
  const sources = new Map<number, Record<string, unknown>>()
  for (const gid of new Set(cloneFrom.values())) {
    const row = geocodeOf(gid)
    if (row) sources.set(gid, row)
  }
  const { changed } = settlePlaces(() => {
    const groupOf = db.prepare('SELECT placeGroupId FROM photos WHERE id = ?').pluck()
    for (const [id, gid] of cloneFrom) {
      const row = sources.get(gid)
      const target = groupOf.get(id) as number | null
      if (row && target != null && target !== gid) setGeocode(target, row)
    }
    restore()
  }, createdBy)
  for (const id of ids) changed.delete(id)
  return changed.size > 0
}
