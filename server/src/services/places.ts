import { REASSIGN_DISTANCE } from './placePending'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { distanceMeters } from '../utils/gcj02'
import { restoreCandidatePoints, geocodePlace, googleNearby, fetchAmapFar, dedupe, pickAutoName, newGeoContext, RULES_VERSION, type GeoContext, type PlaceCandidate, type RawRecord } from './geo'
import { GeoError, groupGeocodeError } from './geoErrors'
import { DAY_SQL, TAKEN_SQL } from './photoFilter'
import { takenMs } from './days'
import { usesAmap } from './region'
import { GROUP_BASE_NAME_SQL, GROUP_FAVORITE_SQL, GROUP_NAME_SQL, HAND_NAME_SQL, ORIGINAL_SQL, PHOTO_PLACE_NAMES_SQL, PLACE_SOURCE_SQL, type PlaceSource } from './placeName'
import type { PhotoPlacePatch } from './websocket'

/**
 * 地点组：把相邻拍摄的照片归成一组，每组只请求一次地理编码。
 * photos.country / city / locationName 是“最终解析结果”，由 resolvePhotos 写入。
 * 名字的优先级见 placeName.ts。坐标一律读 geoLat / geoLng（手动优先，回退到自带 GPS，见 db.ts）
 */

export type { PlaceCandidate }

const JOIN_DISTANCE = 200 // 米：与组锚点的最大距离
const TIME_MARGIN = 6 * 3600 * 1000 // 6 小时：入组时间窗口
export const MAX_NAME_LENGTH = 100

export class PlaceError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

// ---------- 分组（纯 DB） ----------

type PhotoPoint = { id: string; latitude: number; longitude: number; dateTaken: string | null; tzOffset: string | null; placeGroupId: number | null }
type GroupState = { id: number; lat: number; lng: number; anchorLat: number; anchorLng: number; start: number | null; end: number | null }

// place_groups 的 startTime / endTime 只用来比较先后，存时刻（UTC）
const toIso = (t: number | null) => (t == null ? null : new Date(t).toISOString())

const toMs = (s: string | null | undefined): number | null => {
  if (!s) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

function canJoin(g: GroupState, p: PhotoPoint, t: number | null): number | null {
  const d = distanceMeters(g.anchorLat, g.anchorLng, p.latitude, p.longitude)
  if (d > JOIN_DISTANCE) return null
  if (t == null || g.start == null || g.end == null) {
    // 任一方缺日期：只有双方都缺才并入
    return t == null && g.start == null ? d : null
  }
  return t >= g.start - TIME_MARGIN && t <= g.end + TIME_MARGIN ? d : null
}

// 用编号索引取得行号，再按表顺序读取照片，避免旧库首次整理按随机编号反复读大行。
const pendingRows = 'SELECT p.rowid FROM place_pending q CROSS JOIN photos p ON p.id=q.id'

export function assignPlaceGroups(createdBy?: Map<number, string>) {
  return assign(createdBy)
}

function assign(createdBy?: Map<number, string>, finish?: () => void, changed?: Set<string>): { created: number; assigned: number; removed: number } {
  const db = getDB()
  const targeted = !!finish
  let created = 0
  let assigned = 0
  let removed = 0

  const run = db.transaction(() => {
    const photos = db
      .prepare(
        `SELECT id, geoLat AS latitude, geoLng AS longitude, dateTaken, tzOffset, placeGroupId FROM photos
         WHERE geoLat IS NOT NULL AND geoLng IS NOT NULL
         ${targeted ? `AND rowid IN (${pendingRows})` : ''}
         ORDER BY dateTaken IS NULL, ${TAKEN_SQL('photos')} ASC, id ASC`,
      )
      .all() as PhotoPoint[]
    const groups = new Map<number, GroupState>()
    // 只有要分配照片时才需要全体候选组。单纯删除只取成员变化的组。
    const scope = targeted && !photos.length ? 'WHERE id IN (SELECT id FROM place_pending_groups)' : ''
    for (const g of db.prepare(`SELECT id, lat, lng, anchorLat, anchorLng, startTime, endTime FROM place_groups ${scope} ORDER BY id`).all() as any[]) {
      groups.set(g.id, { id: g.id, lat: g.lat, lng: g.lng, anchorLat: g.anchorLat, anchorLng: g.anchorLng, start: toMs(g.startTime), end: toMs(g.endTime) })
    }

    const setGroup = db.prepare('UPDATE photos SET placeGroupId = ?, placeNameMode = NULL WHERE id = ?')
    const insertGroup = db.prepare(
      `INSERT INTO place_groups (lat, lng, anchorLat, anchorLng, startTime, endTime) VALUES (@lat, @lng, @lat, @lng, @startTime, @endTime)`,
    )

    // 1. 已入组但组不存在，或 GPS 改了离组中心太远的，清空重分配（placeOverride 保留）
    const pending: PhotoPoint[] = []
    for (const p of photos) {
      if (p.placeGroupId != null) {
        const g = groups.get(p.placeGroupId)
        if (g && distanceMeters(g.lat, g.lng, p.latitude, p.longitude) <= REASSIGN_DISTANCE) continue
        setGroup.run(null, p.id)
      }
      pending.push(p)
    }

    // 2. 未分组的先并入现有组（取最近），否则按顺序新建
    for (const p of pending) {
      const t = takenMs(p.dateTaken, p.tzOffset)
      let best: GroupState | null = null
      let bestD = Infinity
      for (const g of groups.values()) {
        const d = canJoin(g, p, t)
        if (d != null && d < bestD) {
          best = g
          bestD = d
        }
      }
      if (!best) {
        const r = insertGroup.run({ lat: p.latitude, lng: p.longitude, startTime: toIso(t), endTime: toIso(t) })
        best = { id: Number(r.lastInsertRowid), lat: p.latitude, lng: p.longitude, anchorLat: p.latitude, anchorLng: p.longitude, start: t, end: t }
        groups.set(best.id, best)
        createdBy?.set(best.id, p.id)
        created++
      } else if (t != null) {
        best.start = best.start == null ? t : Math.min(best.start, t)
        best.end = best.end == null ? t : Math.max(best.end, t)
      }
      setGroup.run(best.id, p.id)
      if (p.placeGroupId !== best.id) changed?.add(p.id)
      assigned++
    }

    // 3. 重算每组的中心与时间范围，空组删除
    const stats = db
      .prepare(
        `SELECT placeGroupId AS id, AVG(geoLat) AS lat, AVG(geoLng) AS lng, MIN(${TAKEN_SQL('photos')}) AS startMs, MAX(${TAKEN_SQL('photos')}) AS endMs
         FROM photos WHERE placeGroupId IS NOT NULL AND geoLat IS NOT NULL
           ${targeted ? 'AND placeGroupId IN (SELECT id FROM place_pending_groups)' : ''} GROUP BY placeGroupId`,
      )
      .all() as { id: number; lat: number; lng: number; startMs: number | null; endMs: number | null }[]
    const alive = new Set(stats.map((s) => s.id))
    const upd = db.prepare('UPDATE place_groups SET lat=@lat, lng=@lng, startTime=@startTime, endTime=@endTime WHERE id=@id')
    for (const { startMs, endMs, ...s } of stats) upd.run({ ...s, startTime: toIso(startMs), endTime: toIso(endMs) })
    const del = db.prepare('DELETE FROM place_groups WHERE id = ?')
    const delRaw = db.prepare('DELETE FROM place_raw WHERE groupId = ?')
    const touched = targeted ? db.prepare('SELECT id FROM place_pending_groups').pluck().all() as number[] : groups.keys()
    for (const id of touched) {
      if (!alive.has(id)) {
        removed += del.run(id).changes
        delRaw.run(id)
      }
    }
    // 指向已不存在的组、或已没有坐标的照片：清掉分组
    const cleared = db.prepare(`UPDATE photos SET placeGroupId = NULL, placeNameMode = NULL WHERE placeGroupId IS NOT NULL
      ${targeted ? `AND rowid IN (${pendingRows})` : ''}
      AND (geoLat IS NULL OR geoLng IS NULL OR placeGroupId NOT IN (SELECT id FROM place_groups))
      RETURNING id`).pluck().all() as string[]
    for (const id of cleared) changed?.add(id)

    finish?.()
    // 用本轮开始时的组中心判断分配。重算后才越界的成员留到下一轮，全量入口也一样。
    const check = db.prepare(`INSERT OR IGNORE INTO place_pending SELECT id FROM photos
      WHERE placeGroupId=@id AND dist_m(@lat,@lng,geoLat,geoLng) > ${REASSIGN_DISTANCE}`)
    for (const s of stats) {
      const old = groups.get(s.id)
      if (old?.lat !== s.lat || old.lng !== s.lng) check.run(s)
    }
  })
  run()
  return { created, assigned, removed }
}

// 还原整组地名可能影响同组其他照片，在读写回名单之前完成。清待办与写回一起提交。
export function settlePlaces(afterAssign?: () => void, createdBy?: Map<number, string>) {
  const db = getDB()
  return db.transaction(() => {
    const changed = new Set<string>()
    if (!afterAssign && !db.prepare('SELECT 1 FROM place_pending UNION ALL SELECT 1 FROM place_pending_groups LIMIT 1').get()) return { removed: 0, changed }
    const { removed } = assign(createdBy, () => {
      afterAssign?.()
      resolvePhotos({ pending: changed })
      db.exec('DELETE FROM place_pending; DELETE FROM place_pending_groups')
    }, changed)
    return { removed, changed }
  }).immediate()
}

// ---------- 解析写回 ----------

/** 坐标落在哪个常用地点的范围里；重叠时取圆心最近的 */
export const favoriteIdSql = (skip = 'NULL') => `(SELECT id FROM (
  SELECT f.id, f.radius, f.excludedNames, dist_m(f.lat, f.lng, p.geoLat, p.geoLng) AS d
  FROM favorite_places f WHERE f.id IS NOT ${skip})
  WHERE d <= radius AND NOT EXISTS (SELECT 1 FROM json_each(excludedNames) e WHERE e.value = ${ORIGINAL_SQL('p')})
  ORDER BY d, id LIMIT 1)`

function placeResolution() {
  const area = (column: string, manual: string) =>
    `CASE WHEN p.geoLat IS NOT NULL THEN COALESCE((SELECT g.${column} FROM place_groups g WHERE g.id = p.placeGroupId), p.${manual}) END`
  const names = PHOTO_PLACE_NAMES_SQL('p')
  const city = area('city', 'manualCity')
  const country = area('country', 'manualCountry')
  const differs = `(p.locationName, p.placeOriginalName) IS NOT (${names})
    OR p.city IS NOT ${city} OR p.country IS NOT ${country}`
  return { names, city, country, differs }
}

// 旧库首次升级把每张照片都登记为待办。只提前核销分组和地名均无需改写的记录。
// 组的待办全部保留，中心移动后的越界复查、空组清理和实际写回仍在 settlePlaces 的事务内。
export async function checkUnchangedPlaces() {
  const db = getDB()
  const page = db.prepare('SELECT rowid FROM place_pending WHERE rowid > ? ORDER BY rowid LIMIT 1024').pluck()
  const { differs } = placeResolution()
  const unchanged = db.prepare(`DELETE FROM place_pending WHERE rowid IN (
    SELECT q.rowid FROM place_pending q CROSS JOIN photos p ON p.id=q.id
    WHERE q.rowid>? AND q.rowid<=?
      AND (((p.geoLat IS NULL OR p.geoLng IS NULL) AND p.placeGroupId IS NULL)
        OR EXISTS (SELECT 1 FROM place_groups g WHERE g.id=p.placeGroupId
          AND dist_m(g.lat,g.lng,p.geoLat,p.geoLng)<=${REASSIGN_DISTANCE}))
      AND p.favoritePlaceId IS ${favoriteIdSql()}
      AND NOT (${differs})
  )`)
  let after = 0
  for (;;) {
    if (!db.open) return
    const ids = page.all(after) as number[]
    if (ids.length < 1024) return
    const end = ids[ids.length - 1]
    unchanged.run(after, end)
    after = end
    await new Promise(resolve => setImmediate(resolve))
  }
}

// 地名的取法见 placeName.ts；city / country 取自组，组里还没有时用填地点时记下的。
// 只写了名字的照片没有组，只有地名
export function resolvePhotos(scope?: number | { ids: string[] } | { pending: Set<string> }) {
  const db = getDB()
  const pending = typeof scope === 'object' && 'pending' in scope ? scope.pending : null
  const where = scope == null ? '' : typeof scope === 'number' ? 'WHERE p.placeGroupId = ?'
    : 'ids' in scope ? 'WHERE p.id IN (SELECT value FROM json_each(?))' : `WHERE p.rowid IN (${pendingRows})`
  const args = typeof scope === 'number' ? [scope] : scope && 'ids' in scope ? [JSON.stringify(scope.ids)] : []
  const { names, city, country, differs } = placeResolution()
  db.transaction(() => {
    if (!pending || db.prepare('SELECT 1 FROM favorite_places UNION ALL SELECT 1 FROM photos WHERE favoritePlaceId IS NOT NULL LIMIT 1').get()) {
      db.prepare(`UPDATE photos AS p SET favoritePlaceId = ${favoriteIdSql()} ${where}
        ${pending ? `AND favoritePlaceId IS NOT ${favoriteIdSql()}` : ''}`).run(...args)
    }
    const update = `UPDATE photos AS p SET (locationName, placeOriginalName) = (${names}), city = ${city}, country = ${country} ${where}`
    if (!pending) {
      db.prepare(update).run(...args)
      return
    }
    // 首次升级可能有整库待办。只改写真的变化，避免空扫描也通知所有窗口。
    const ids = db.prepare(`${update} AND (${differs}) RETURNING id`).pluck().all() as string[]
    for (const id of ids) pending.add(id)
  })()
}

const GEOCODE_COLUMNS = ['countryCode', 'provider', 'country', 'city', 'district', 'candidates', 'autoName', 'autoSource', 'geocodedAt', 'rulesVersion', 'farFetchedAt']

/** 地点组查到的地名和候选；还没查过返回 null */
export const geocodeOf = (id: number) =>
  (getDB().prepare(`SELECT ${GEOCODE_COLUMNS.join(', ')} FROM place_groups WHERE id = ? AND geocodedAt IS NOT NULL`).get(id) as Record<string, unknown> | undefined) ?? null

/** 把别的组查到的内容给一个还没查过的组（两组是同一个地点时用，省一次请求） */
export const setGeocode = (id: number, from: Record<string, unknown>) =>
  getDB().prepare(`UPDATE place_groups SET ${GEOCODE_COLUMNS.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id AND geocodedAt IS NULL`).run({ ...from, id })

/** 这些照片现在的地点，随接口返回并广播给已打开的界面 */
export function placePatches(ids: string[]): PhotoPlacePatch[] {
  return getDB()
    .prepare(
      `SELECT p.id, p.locationName, p.placeOriginalName, p.placeOverride, p.country, p.city, p.placeGroupId, p.geoLat, p.geoLng, p.manualLat, p.manualName
       FROM json_each(?) j JOIN photos p ON p.id = j.value`,
    )
    .all(JSON.stringify(ids)) as PhotoPlacePatch[]
}

// ---------- 地理编码 ----------

type GroupRow = {
  id: number
  lat: number
  lng: number
  startTime: string | null
  endTime: string | null
  countryCode: string | null
  provider: string | null
  country: string | null
  city: string | null
  district: string | null
  candidates: string | null
  autoName: string | null
  autoSource: string | null
  overrideName: string | null
  geocodedAt: string | null
  geocodeError: string | null
  farFetchedAt: string | null
}

// 原始响应：每组每个 provider/kind 只留最新一份
function saveRaw(groupId: number, records: RawRecord[]) {
  const stmt = getDB().prepare(
    `INSERT INTO place_raw (groupId, provider, kind, fetchedAt, request, response) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(groupId, provider, kind) DO UPDATE SET fetchedAt=excluded.fetchedAt, request=excluded.request, response=excluded.response`,
  )
  const now = new Date().toISOString()
  for (const r of records) stmt.run(groupId, r.provider, r.kind, now, JSON.stringify(r.request), r.response)
}

const parseCandidates = (json: string | null): PlaceCandidate[] => {
  try {
    return json ? JSON.parse(json) : []
  } catch {
    return [] // 候选损坏时当作空
  }
}

const isFar = (c: PlaceCandidate) => c.source.endsWith('-far')

export type GroupOutcome = { ok: boolean; error?: string; quota?: boolean; failure?: GeoError }

// 请求一个组并写回；失败时写 geocodeError、保持 geocodedAt 不变，返回错误信息。quota = 额度用完
export async function geocodeGroup(id: number, ctx?: GeoContext): Promise<GroupOutcome> {
  const db = getDB()
  const g = db.prepare('SELECT id, lat, lng, candidates FROM place_groups WHERE id = ?').get(id) as { id: number; lat: number; lng: number; candidates: string | null } | undefined
  if (!g) return { ok: false, error: '地点组不存在' }
  try {
    const r = await geocodePlace(g.lat, g.lng, ctx)
    if (!db.open) throw new ApiError(409, '图库已更改')
    // 重新获取只重算 near 部分，已有的远处候选（及 farFetchedAt）保留
    const keptFar = parseCandidates(g.candidates).filter(isFar)
    db.transaction(() => {
      db.prepare(
        `UPDATE place_groups SET countryCode=@countryCode, provider=@provider, country=@country, city=@city, district=@district,
           candidates=@candidates, autoName=@autoName, autoSource=@autoSource,
           geocodedAt=@geocodedAt, geocodeError=@geocodeError, rulesVersion=@rulesVersion WHERE id=@id`,
      ).run({
        id,
        countryCode: r.countryCode,
        provider: r.provider,
        country: r.country,
        city: r.city,
        district: r.district,
        candidates: JSON.stringify([...r.candidates, ...keptFar]),
        autoName: r.autoName,
        autoSource: r.autoSource,
        // partial：区域名先生效，geocodedAt 留空，下次再补景点
        geocodedAt: r.partial ? null : new Date().toISOString(),
        geocodeError: r.warning ?? null,
        rulesVersion: RULES_VERSION,
      })
      saveRaw(id, r.raw)
    })()
    resolvePhotos(id)
    return r.partial ? { ok: false, error: r.warning, quota: r.failure?.kind === 'quota', failure: r.failure } : { ok: true }
  } catch (e: any) {
    if (!db.open) throw new ApiError(409, '图库已更改')
    const failure = e instanceof GeoError ? e : undefined
    const msg = e?.message || String(e)
    db.prepare('UPDATE place_groups SET geocodeError = ? WHERE id = ?').run(msg, id)
    return { ok: false, error: msg, quota: failure?.kind === 'quota', failure }
  }
}

/**
 * 地点组是否“待取地名”的唯一规则：没查过（geocodedAt 为空），或最近一次请求出错（含已命名组重新获取失败）。
 * 界面读接口给出的 incomplete / pending，不自己判断
 */
export const PENDING_SQL = (a: string) => `(${a}.geocodedAt IS NULL OR ${a}.geocodeError IS NOT NULL)`

/** 查询分两队：高德一队，Mapbox + Google 一队。两队同时进行，队内一个查完再查下一个 */
export type GeocodeQueue = 'amap' | 'google'
export const queueOf = (g: { lat: number; lng: number }): GeocodeQueue => (usesAmap(g.lat, g.lng) ? 'amap' : 'google')

/** 一队里连续这么多个地点遇到临时故障就停下 */
const MAX_TEMPORARY_STREAK = 5

export type QueueResult = {
  done: number
  failed: number
  quotaExceeded: boolean
  firstError: string
  /** 第一个不只和单个地点有关的失败 */
  failure: GeoError | null
  /** 这一队为什么停下（密钥、额度、连续临时故障）；null 表示没有停 */
  stop: GeoError | null
}

/** 跨多次调用保留的状态：后台任务分轮查询时，连续失败数和被拒绝的密钥要接着算 */
export type GeocodeState = { ctx: GeoContext; streak: Record<GeocodeQueue, number> }
export const newGeocodeState = (): GeocodeState => ({ ctx: newGeoContext(), streak: { amap: 0, google: 0 } })

// 处理“待请求”的组（PENDING_SQL）。
// force 时全部；ids 指定时只处理这些组。某一队的密钥用不了、额度用完或连续临时故障，只停那一队
export async function geocodePendingGroups(
  opts: {
    force?: boolean
    ids?: number[]
    state?: GeocodeState
    // 每查一个组之前检查，返回 true 就停止（后台任务被取消）
    shouldStop?: () => boolean
    // index 是两队合计已查完的个数
    onProgress?: (info: { index: number; total: number; group: { id: number; lat: number; lng: number }; ok: boolean; autoName: string | null; provider: string | null; error?: string }) => void
  } = {},
): Promise<{ done: number; failed: number; quotaExceeded: boolean; queues: Record<GeocodeQueue, QueueResult> }> {
  const db = getDB()
  let groups = db
    .prepare(`SELECT id, lat, lng FROM place_groups ${opts.force || opts.ids ? '' : `WHERE ${PENDING_SQL('place_groups')}`} ORDER BY id`)
    .all() as { id: number; lat: number; lng: number }[]
  if (opts.ids) {
    const want = new Set(opts.ids)
    groups = groups.filter((g) => want.has(g.id))
  }
  let index = 0
  const state = opts.state ?? newGeocodeState()
  const run = async (queue: GeocodeQueue): Promise<QueueResult> => {
    const res: QueueResult = { done: 0, failed: 0, quotaExceeded: false, firstError: '', failure: null, stop: null }
    for (const g of groups.filter((x) => queueOf(x) === queue)) {
      if (opts.shouldStop?.()) break
      const r = await geocodeGroup(g.id, state.ctx)
      if (r.ok) {
        res.done++
        state.streak[queue] = 0
      } else {
        res.failed++
        res.firstError ||= r.error ?? ''
      }
      const row = db.prepare('SELECT autoName, provider FROM place_groups WHERE id = ?').get(g.id) as { autoName: string | null; provider: string | null }
      opts.onProgress?.({ index: ++index, total: groups.length, group: g, ok: r.ok, autoName: row.autoName, provider: row.provider, error: r.error })
      if (r.quota) res.quotaExceeded = true
      const f = r.failure
      if (f && f.kind !== 'item') res.failure ??= f
      if (f?.kind === 'temporary') state.streak[queue]++
      if (f && (f.kind === 'key' || f.kind === 'quota' || state.streak[queue] >= MAX_TEMPORARY_STREAK)) {
        res.stop = f
        break
      }
    }
    return res
  }
  // 等两队都停下再返回；其中一队意外抛错时，另一队不会在返回之后还在后台跑
  const settled = await Promise.allSettled([run('amap'), run('google')])
  const [amap, google] = settled.map((s) => {
    if (s.status === 'rejected') throw s.reason
    return s.value
  })
  return {
    done: amap.done + google.done,
    failed: amap.failed + google.failed,
    quotaExceeded: amap.quotaExceeded || google.quotaExceeded,
    queues: { amap, google },
  }
}

// 仅用已存候选按当前规则重算 autoName（不发请求）
export function recomputeAutoNames(): { total: number; changed: number } {
  const db = getDB()
  const rows = db.prepare('SELECT id, provider, city, district, candidates, autoName FROM place_groups WHERE candidates IS NOT NULL').all() as any[]
  const upd = db.prepare('UPDATE place_groups SET autoName=?, autoSource=?, rulesVersion=? WHERE id=?')
  let changed = 0
  db.transaction(() => {
    for (const g of rows) {
      let cands: PlaceCandidate[] = []
      try {
        cands = JSON.parse(g.candidates)
      } catch {
        continue
      }
      if (g.provider !== 'amap' && g.provider !== 'google') continue // 旧 osm 组原样跳过，需 --overseas 回填
      const pick = pickAutoName(g.provider, cands, { city: g.city, district: g.district })
      if (pick.name !== g.autoName) changed++
      upd.run(pick.name, pick.source, RULES_VERSION, g.id)
    }
  })()
  resolvePhotos()
  return { total: rows.length, changed }
}

// ---------- 手动改名与读取 ----------

// 组里最早那张照片的拍摄地当地日期（「地点」对话框按它分年月）
function groupStartDay(id: number): string | null {
  const row = getDB()
    .prepare(`SELECT ${DAY_SQL('photos')} AS day FROM photos WHERE placeGroupId = ? ORDER BY dateTaken IS NULL, ${TAKEN_SQL('photos')} ASC, id ASC LIMIT 1`)
    .get(id) as { day: string | null } | undefined
  return row?.day ?? null
}

// 组区间只用来缩小查询范围。往返拍摄时区间可能重叠，时间差要看最近的一对照片。
function captureReferences(g: GroupRow) {
  const start = toMs(g.startTime), end = toMs(g.endTime)
  if (start == null || end == null) return []
  const span = 2 * 60 * 60 * 1000
  const db = getDB()
  // 先筛组，再通过 photos.placeGroupId 索引取照片；仅对入围照片换算时区。
  const times = db.prepare(`SELECT r.id AS groupId, ${TAKEN_SQL('p')} AS ms
    FROM place_groups r CROSS JOIN photos p ON p.placeGroupId = r.id
    WHERE r.endTime >= ? AND r.startTime <= ?
      AND r.lat BETWEEN -90 AND 90 AND r.lng BETWEEN -180 AND 180
      AND p.geoLat IS NOT NULL AND p.geoLng IS NOT NULL
    ORDER BY ms`).all(toIso(start - span), toIso(end + span)) as { groupId: number; ms: number | null }[]
  const current = times.flatMap(t => t.groupId === g.id && t.ms != null ? [t.ms] : [])
  if (!current.length) return []

  // 两列时刻都已升序，最近的当前组照片只会向后移动。相同间隔优先取较早的当前组照片。
  const offsets = new Map<number, number>()
  let i = 0
  for (const { groupId, ms } of times) {
    if (groupId === g.id || ms == null) continue
    while (i + 1 < current.length && current[i + 1] <= ms) i++
    let offset = ms - current[i]
    if (i + 1 < current.length && Math.abs(ms - current[i + 1]) < Math.abs(offset)) offset = ms - current[i + 1]
    const previous = offsets.get(groupId)
    if (Math.abs(offset) <= span && (previous == null || Math.abs(offset) < Math.abs(previous))) offsets.set(groupId, offset)
  }

  // 只为入选的组读取地名和整组张数。组中心由 assignPlaceGroups 用有效坐标计算。
  const detail = db.prepare(`SELECT r.lat, r.lng, ${GROUP_NAME_SQL('r')} AS name,
    (SELECT COUNT(*) FROM photos WHERE placeGroupId = r.id) AS photoCount FROM place_groups r WHERE r.id = ?`)
  const references = []
  for (const [groupId, offsetMs] of [...offsets].sort(([a, x], [b, y]) => Math.abs(x) - Math.abs(y) || a - b)) {
    const row = detail.get(groupId) as { lat: number; lng: number; name: string | null; photoCount: number }
    if (row.name) references.push({ ...row, name: row.name, groupId, offsetMs })
    if (references.length === 3) break
  }
  return references
}

export function getPlaceGroup(id: number) {
  const db = getDB()
  const g = db.prepare(`SELECT *, ${GROUP_NAME_SQL('place_groups')} AS name, ${GROUP_BASE_NAME_SQL('place_groups')} AS baseName, ${GROUP_FAVORITE_SQL('place_groups')} AS favoriteName, ${PENDING_SQL('place_groups')} AS incomplete FROM place_groups WHERE id = ?`).get(id) as
    | (GroupRow & { name: string | null; baseName: string | null; favoriteName: string | null; incomplete: number })
    | undefined
  if (!g) return null
  const photos = db
    .prepare(`SELECT p.id, p.thumbnailUrl, p.dateTaken, p.locationName, p.placeOriginalName, p.placeOverride, p.geoLat, p.geoLng, p.latitude, p.longitude, p.manualLat, ${PLACE_SOURCE_SQL} AS placeSource, ${HAND_NAME_SQL('p')} AS handName
      FROM photos p JOIN place_groups g ON g.id = p.placeGroupId WHERE p.placeGroupId = ? ORDER BY p.dateTaken IS NULL, ${TAKEN_SQL('p')} ASC, p.id ASC`)
    .all(id) as { id: string; thumbnailUrl: string | null; dateTaken: string | null; locationName: string | null; placeOriginalName: string | null; placeSource: PlaceSource | null; handName: string | null; placeOverride: string | null; geoLat: number; geoLng: number; latitude: number | null; longitude: number | null; manualLat: number | null }[]
  const candidates = parseCandidates(g.candidates)
  if (candidates.some(c => c.source !== 'area' && (c.lat == null || c.lng == null || c.source === 'google' || c.source === 'google-far'))) {
    const records = db.prepare("SELECT provider, kind, response FROM place_raw WHERE groupId = ? AND provider IN ('google', 'amap')").all(id) as RawRecord[]
    for (const raw of records) restoreCandidatePoints(candidates, raw, g.lat, g.lng)
  }
  return {
    id: g.id,
    lat: g.lat,
    lng: g.lng,
    countryCode: g.countryCode,
    provider: g.provider,
    country: g.country,
    city: g.city,
    district: g.district,
    autoName: g.autoName,
    autoSource: g.autoSource,
    overrideName: g.overrideName,
    name: g.name,
    baseName: g.baseName,
    favoriteName: g.favoriteName,
    geocodedAt: g.geocodedAt,
    ...groupGeocodeError(g.geocodeError),
    incomplete: g.incomplete === 1,
    farFetchedAt: g.farFetchedAt,
    startTime: g.startTime,
    startDay: groupStartDay(id),
    endTime: g.endTime,
    photoCount: photos.length,
    candidates,
    references: captureReferences(g),
    namedRows: namedRows(photos),
    photos,
  }
}

type HandPhoto = { manualLat: number | null; locationName: string | null; placeOriginalName: string | null; handName: string | null; thumbnailUrl: string | null; dateTaken: string | null }

// 输入与看图顺序一致，所以每个名字的第一张就是封面。
function namedRows(photos: HandPhoto[]) {
  type Row = { moved: boolean; name: string; favoriteNames: string[]; photoCount: number; coverThumbnailUrl: string | null; startWall: string | null; endWall: string | null }
  const rows = new Map<string, Row>()
  for (const p of photos) {
    if (!p.handName && p.manualLat == null) continue
    const key = p.handName ?? '' // 无手动名的位置修改单独成行
    let row = rows.get(key)
    if (!row) {
      row = { name: key, moved: false, favoriteNames: [], photoCount: 0, coverThumbnailUrl: p.thumbnailUrl, startWall: p.dateTaken, endWall: null }
      rows.set(key, row)
    }
    if (p.manualLat != null) row.moved = true
    // 只记录实际覆盖这个手写名的常用地点，不能从组中心或附近的同名候选推断。
    if (p.handName && p.placeOriginalName === p.handName && p.locationName && !row.favoriteNames.includes(p.locationName)) {
      row.favoriteNames.push(p.locationName)
    }
    row.photoCount++
    if (p.dateTaken) row.endWall = p.dateTaken
  }
  return [...rows.values()]
}

// 只写了名字的照片没有地理分组，按同月同名列出。负编号仅用于左栏，不写进照片。
export function nameOnlyGroups() {
  type Row = { id: string; thumbnailUrl: string | null; dateTaken: string | null; day: string | null; name: string; ms: number | null }
  const photos = getDB().prepare(`SELECT p.id, p.thumbnailUrl, p.dateTaken, p.placeOverride AS name, ${DAY_SQL('p')} AS day, ${TAKEN_SQL('p')} AS ms
    FROM photos p WHERE p.geoLat IS NULL AND NULLIF(p.placeOverride, '') IS NOT NULL ORDER BY p.dateTaken IS NULL, ms, p.id`).iterate() as Iterable<Row>
  const byName = new Map<string, Row[]>()
  for (const photo of photos) {
    const key = JSON.stringify([photo.day?.slice(0, 7), photo.name])
    if (!byName.has(key)) byName.set(key, [])
    byName.get(key)!.push(photo)
  }
  return [...byName.values()].map((list, index) => {
    const first = list[0], last = list[list.length - 1]
    const row = { name: first.name, photoCount: list.length, startWall: first.dateTaken, endWall: last.dateTaken, coverThumbnailUrl: first.thumbnailUrl }
    return {
      ...row, id: -1 - index, firstPhotoId: first.id, startDay: first.day, startTime: toIso(first.ms), endTime: toIso(last.ms),
      namedRows: [{ ...row, favoriteNames: [], moved: false }], incomplete: false, overrideCount: list.length,
      nameOnly: list.map(({ id, thumbnailUrl, dateTaken }) => ({ id, thumbnailUrl, dateTaken })),
    }
  })
}

// 列出全部地点组的轻量信息（供「地点」对话框左栏）：不含候选和照片全量。
// 两个子查询各扫一遍 photos：聚合张数 / 单张手动数，以及每组排序第一的照片（与 getPlaceGroup 的排序一致）作封面
export function listPlaceGroups() {
  const named = new Map<number, HandPhoto[]>()
  const hand = HAND_NAME_SQL('p')
  const items = getDB().prepare(`SELECT p.placeGroupId, p.manualLat, p.thumbnailUrl, p.dateTaken, p.locationName, p.placeOriginalName, ${hand} AS handName
    FROM photos p JOIN place_groups g ON g.id = p.placeGroupId WHERE ${hand} IS NOT NULL OR p.manualLat IS NOT NULL
    ORDER BY p.dateTaken IS NULL, ${TAKEN_SQL('p')}, p.id`).iterate() as Iterable<HandPhoto & { placeGroupId: number }>
  for (const p of items) {
    const list = named.get(p.placeGroupId) ?? []
    list.push(p)
    named.set(p.placeGroupId, list)
  }
  const rows = getDB()
    .prepare(
      `SELECT g.id, g.overrideName, g.autoName, ${GROUP_NAME_SQL('g')} AS name, ${GROUP_BASE_NAME_SQL('g')} AS baseName, ${GROUP_FAVORITE_SQL('g')} AS favoriteName, g.lat, g.lng, g.city, g.country, g.district, g.startTime, g.endTime,
              ${PENDING_SQL('g')} AS incomplete,
              a.photoCount, a.overrideCount,
              f.id AS firstPhotoId, f.thumbnailUrl AS coverThumbnailUrl,
              ${DAY_SQL('fp')} AS startDay, fp.dateTaken AS startWall, a.endWall
         FROM place_groups g
         JOIN (SELECT placeGroupId,
                      COUNT(*) AS photoCount, MAX(dateTaken) AS endWall,
                      SUM(CASE WHEN placeOverride IS NOT NULL AND placeOverride <> '' THEN 1 ELSE 0 END) AS overrideCount
                 FROM photos WHERE placeGroupId IS NOT NULL GROUP BY placeGroupId) a ON a.placeGroupId = g.id
         JOIN (SELECT placeGroupId, id, thumbnailUrl,
                      ROW_NUMBER() OVER (PARTITION BY placeGroupId ORDER BY dateTaken IS NULL, ${TAKEN_SQL('photos')} ASC, id ASC) AS rn
                 FROM photos WHERE placeGroupId IS NOT NULL) f ON f.placeGroupId = g.id AND f.rn = 1
         JOIN photos fp ON fp.id = f.id
        ORDER BY g.startTime IS NULL, g.startTime DESC, g.id DESC`,
    )
    .all() as {
    id: number
    overrideName: string | null
    autoName: string | null
    name: string | null
    baseName: string | null
    favoriteName: string | null
    lat: number
    lng: number
    city: string | null
    country: string | null
    district: string | null
    startTime: string | null
    startDay: string | null
    startWall: string | null
    endWall: string | null
    endTime: string | null
    incomplete: number
    photoCount: number
    overrideCount: number
    firstPhotoId: string
    coverThumbnailUrl: string | null
  }[]
  return rows.map((r) => ({
    id: r.id,
    overrideName: r.overrideName,
    autoName: r.autoName,
    name: r.name,
    baseName: r.baseName,
    favoriteName: r.favoriteName,
    lat: r.lat,
    lng: r.lng,
    city: r.city,
    country: r.country,
    district: r.district,
    startTime: r.startTime,
    startDay: r.startDay,
    startWall: r.startWall,
    endWall: r.endWall,
    endTime: r.endTime,
    photoCount: r.photoCount,
    overrideCount: r.overrideCount,
    namedRows: namedRows(named.get(r.id) ?? []),
    coverThumbnailUrl: r.coverThumbnailUrl,
    firstPhotoId: r.firstPhotoId,
    incomplete: r.incomplete === 1,
  }))
}

// 按需获取远处知名景点（3 km）：结果追加进 candidates 并记 farFetchedAt，不参与自动挑选。已获取过则直接返回
export const farAt = (lat: number, lng: number) => usesAmap(lat, lng) ? fetchAmapFar(lat, lng) : googleNearby(lat, lng, 3000, 'far')

export async function fetchFarCandidates(id: number): Promise<{ ok: boolean; quota?: boolean; error?: string }> {
  const db = getDB()
  const g = db.prepare('SELECT id, lat, lng, provider, candidates, farFetchedAt FROM place_groups WHERE id = ?').get(id) as
    | { id: number; lat: number; lng: number; provider: string | null; candidates: string | null; farFetchedAt: string | null }
    | undefined
  if (!g) return { ok: false, error: '地点组不存在' }
  if (g.farFetchedAt) return { ok: true }
  if (g.provider !== 'amap' && g.provider !== 'google') return { ok: false, error: '这个地点组还没有完成地理编码' }
  try {
    // 按坐标选服务，和查询地名一致：旧版本用高德查过的港澳组，远处景点也走 Google
    const r = await farAt(g.lat, g.lng)
    if (!db.open) throw new ApiError(409, '图库已更改')
    const near = parseCandidates(g.candidates).filter((c) => !isFar(c))
    // 与已有近处候选重复的去掉（按 placeId 或同名）；远处结果里同名的（如一串同名小湖）只留最近的
    const nearIds = new Set(near.map((c) => c.placeId).filter(Boolean))
    const nearNames = new Set(near.map((c) => c.name))
    const far = dedupe(r.candidates.filter((c) => !(c.placeId && nearIds.has(c.placeId)) && !nearNames.has(c.name)))
    db.transaction(() => {
      db.prepare('UPDATE place_groups SET candidates = ?, farFetchedAt = ? WHERE id = ?').run(JSON.stringify([...near, ...far]), new Date().toISOString(), id)
      saveRaw(id, [r.raw])
    })()
    return { ok: true }
  } catch (e: any) {
    if (!db.open) throw new ApiError(409, '图库已更改')
    if (e instanceof GeoError && e.kind === 'quota') return { ok: false, quota: true, error: e.message }
    return { ok: false, error: e?.message || String(e) }
  }
}

/** 改名之前的样子。全选时同时记录整组和每张照片，旧版只改组名的请求仍只记录组名 */
export type NameState = { groupId: number; overrideName?: string | null; photos: { id: string; placeOverride: string | null; placeNameMode?: string | null }[] }

// scope = selection 按实际勾选范围替换；photo 改单张；group 改整组（overrideName）；photos 改 photoIds 指定的若干张（须都在同一组）。name 为 null / 空串 = 清除
export function setPlaceName(photoId: string, scope: 'photo' | 'group' | 'photos' | 'selection', name: string | null, photoIds?: string[]) {
  const db = getDB()
  const photo = db.prepare('SELECT id, placeGroupId FROM photos WHERE id = ?').get(photoId) as { id: string; placeGroupId: number | null } | undefined
  if (!photo) throw new PlaceError(404, 'Not found')
  if (photo.placeGroupId == null) throw new PlaceError(409, '这张照片没有地点组（没有坐标）')
  const value = name == null ? null : name.trim() || null
  if (value && value.length > MAX_NAME_LENGTH) throw new PlaceError(400, `地名不能超过 ${MAX_NAME_LENGTH} 个字符`)

  const previous: NameState = { groupId: photo.placeGroupId, photos: [] }
  let ids: string[]
  if (scope === 'selection') {
    // 地点窗口按实际勾选范围改名。只在勾齐整个组时更改组名，筛选后全选仍按真实组核对。
    return db.transaction(() => {
      const groupId = previous.groupId
      const ids = [...new Set(photoIds)]
      const json = JSON.stringify(ids)
      previous.photos = db.prepare(`SELECT p.id, p.placeOverride, p.placeNameMode
        FROM json_each(?) j JOIN photos p ON p.id = j.value WHERE p.placeGroupId = ?`).all(json, groupId) as NameState['photos']
      if (!ids.length || previous.photos.length !== ids.length) throw new PlaceError(400, '照片不属于同一地点组')
      const groupName = db.prepare('SELECT overrideName FROM place_groups WHERE id = ?').pluck().get(groupId) as string | null
      const all = db.prepare('SELECT COUNT(*) FROM photos WHERE placeGroupId = ?').pluck().get(groupId) === ids.length
      if (all) {
        previous.overrideName = groupName
        db.prepare('UPDATE place_groups SET overrideName = ? WHERE id = ?').run(value, groupId)
        // 改名会改变移出名单的匹配结果，按新原名判断是否需要保留这次手动选择。
        db.prepare('UPDATE photos SET placeOverride = NULL, placeNameMode = NULL WHERE placeGroupId = ?').run(groupId)
        db.prepare(`UPDATE photos AS p SET favoritePlaceId = ${favoriteIdSql()} WHERE p.placeGroupId = ?`).run(groupId)
        db.prepare(`UPDATE photos SET placeNameMode = CASE WHEN ? IS NOT NULL AND favoritePlaceId IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM favorite_places f WHERE f.id = photos.favoritePlaceId AND f.name = ?) THEN 'group' END
          WHERE placeGroupId = ?`).run(value, value, groupId)
      } else {
        db.prepare(`UPDATE photos SET placeOverride = ?, placeNameMode = ?
          WHERE id IN (SELECT value FROM json_each(?))`).run(value, !value && groupName ? 'auto' : null, json)
      }
      resolvePhotos({ ids })
      return { updated: placePatches(ids), groupId, previous }
    })()
  }
  if (scope !== 'group') {
    const list = scope === 'photo' ? [photoId] : [...new Set(photoIds ?? [])]
    if (!list.length) throw new PlaceError(400, 'photoIds 不能为空')
    const inGroup = db
      .prepare(`SELECT COUNT(*) AS n FROM photos WHERE placeGroupId = ? AND id IN (${list.map(() => '?').join(',')})`)
      .get(photo.placeGroupId, ...list) as { n: number }
    if (inGroup.n !== list.length) throw new PlaceError(400, 'photoIds 必须全部属于这张照片所在的地点组')
    previous.photos = db.prepare('SELECT p.id, p.placeOverride, p.placeNameMode FROM json_each(?) j JOIN photos p ON p.id = j.value').all(JSON.stringify(list)) as NameState['photos']
    const upd = db.prepare('UPDATE photos SET placeOverride = ?, placeNameMode = NULL WHERE id = ?')
    db.transaction(() => list.forEach((id) => upd.run(value, id)))()
    ids = list
  } else {
    previous.overrideName = db.prepare('SELECT overrideName FROM place_groups WHERE id = ?').pluck().get(photo.placeGroupId) as string | null
    db.prepare('UPDATE place_groups SET overrideName = ? WHERE id = ?').run(value, photo.placeGroupId)
    ids = groupPhotoIds(photo.placeGroupId)
  }

  resolvePhotos(photo.placeGroupId)
  return {
    updated: placePatches(ids),
    groupId: photo.placeGroupId,
    previous,
  }
}

const groupPhotoIds = (id: number) => getDB().prepare('SELECT id FROM photos WHERE placeGroupId = ?').pluck().all(id) as string[]

/** 撤销改名：按 setPlaceName 返回的 previous 放回 */
export function restorePlaceName(raw: any): { updated: PhotoPlacePatch[] } {
  const db = getDB()
  const text = (v: unknown) => v === null || (typeof v === 'string' && v.length <= MAX_NAME_LENGTH)
  const group = raw?.overrideName !== undefined
  if (!Number.isInteger(raw?.groupId) || !Array.isArray(raw.photos) || (!group && !raw.photos.length) || (group && !text(raw.overrideName)) || raw.photos.some((p: any) => typeof p?.id !== 'string' || !text(p.placeOverride) || (p.placeNameMode != null && !['auto', 'group'].includes(p.placeNameMode))))
    throw new ApiError(400, 'previous 格式不正确')
  const state = raw as NameState
  return db.transaction(() => {
    if (group && !db.prepare('UPDATE place_groups SET overrideName = ? WHERE id = ?').run(state.overrideName, state.groupId).changes) throw new ApiError(404, '地点组不存在')
    const upd = db.prepare('UPDATE photos SET placeOverride = ?, placeNameMode = ? WHERE id = ? AND placeGroupId = ?')
    for (const p of state.photos) {
      if (!upd.run(p.placeOverride, p.placeNameMode ?? null, p.id, state.groupId).changes) throw new ApiError(409, '照片已不在原地点组')
    }
    const ids = group ? groupPhotoIds(state.groupId) : state.photos.map((p) => p.id)
    resolvePhotos({ ids })
    return { updated: placePatches(ids) }
  })()
}
