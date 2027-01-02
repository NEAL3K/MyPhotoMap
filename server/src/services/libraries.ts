import fs from 'node:fs'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { getDB } from '../db'
import { PATHS } from '../config'
import { safeJoin, settleAfterRemoval } from './scan'
import { heicPreviewFileName, miniThumbFileName } from '../utils/cacheNames'
import { unlinkCache } from './cacheFiles'
import { changeAiRoot } from './ai/schema'
import { dropPhotoFaces } from './people'
import { markMatchingPending } from './scanMatching'
import { checkUnchangedPlaces, resolvePhotos, geocodePendingGroups, newGeocodeState, queueOf, PENDING_SQL, type GeocodeQueue } from './places'
import type { GeoError } from './geoErrors'
import { getApiUsage } from './apiUsage'
import { getMissingThumbIds, getLibraryStorage, invalidateLibraryStorage, type CacheCounts } from './libraryStorage'
import { keyOf as libraryKeyOf, deleteLibrarySettings, getLastScanAt, getPreviewMode, getLibrarySettingsState, type LibrarySettingsState } from './librarySettings'
import { resolveExistingLibraryRoot } from './libraryRoot'
import { hasPending } from './autoCovers'
import { waitingForFirstScan, libraryCovers, type LibraryCover } from './libraryCovers'
import { deleteScanErrors, getScanErrorCount } from './scanErrors'
import { enqueueTask, listTasks, type TaskInfo } from './tasks'
import { previewEligibleSql } from './screenPreview'
import { DAY_SQL } from './photoFilter'
import { usesAmap } from './region'
import { folderDisplayName, samePath } from '../utils/folderPath'

export type LibraryInfo = LibrarySettingsState & {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null // 拍摄地当地日期 YYYY-MM-DD，与相册的日期范围同一规则
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  placeGroups: number
  pendingGroups: number
  namedGroups: number
  /** 这个图库的地点按「还出现在哪些图库」分堆，多个图库合计时同一个 key 只算一次 */
  placeBuckets: PlaceBucket[]
  lastScanAt: string | null
  scanErrorCount: number
  covers: LibraryCover[]
  /** 正在扫描（或排队）、还没有照片入库的新图库：只有占位，张数都是 0 */
  pending: boolean
}

/** 出现在同一批图库里的一堆地点组；key 由这批图库决定 */
export type PlaceBucket = { key: string; groups: number; pending: number }

// 每个图库涉及哪几堆地点。只算有照片的地点组，与「地点」对话框（listPlaceGroups）一致
function placeBucketsByRoot(): Map<string | null, PlaceBucket[]> {
  const rows = getDB().prepare(`
    SELECT DISTINCT p.placeGroupId AS id, p.scanRoot AS root,
      ${PENDING_SQL('g')} AS pending
    FROM photos p JOIN place_groups g ON g.id = p.placeGroupId
    ORDER BY p.placeGroupId, p.scanRoot
  `).all() as { id: number; root: string | null; pending: number }[]
  const groups = new Map<number, { roots: (string | null)[]; pending: number }>()
  for (const r of rows) {
    const g = groups.get(r.id) ?? { roots: [], pending: r.pending }
    g.roots.push(r.root)
    groups.set(r.id, g)
  }
  const buckets = new Map<string, PlaceBucket & { roots: (string | null)[] }>()
  for (const g of groups.values()) {
    const key = JSON.stringify(g.roots)
    const b = buckets.get(key) ?? { key, roots: g.roots, groups: 0, pending: 0 }
    b.groups++
    b.pending += g.pending
    buckets.set(key, b)
  }
  const byRoot = new Map<string | null, PlaceBucket[]>()
  for (const { roots, ...b } of buckets.values()) {
    for (const root of roots) byRoot.set(root, [...(byRoot.get(root) ?? []), b])
  }
  return byRoot
}

export type RemoveLibraryResult = {
  removedPhotos: number
  thumbnailsDeleted: number
  previewsDeleted: number
  placeGroupsRemoved: number
}

type RemovedPhoto = { id: string; thumbnailKey: string | null; miniThumbnailKey: string | null; previewKey: string | null }

async function removeCacheFile(dir: string, key: string | null) {
  if (!key) return 0
  try { return await unlinkCache(safeJoin(dir, key), 0) === null ? 0 : 1 }
  catch { return 0 }
}

// 移除图库：只删数据库记录和自己生成的缩略图/预览图，不碰原图
export async function removeLibrary(rootIn: string | null): Promise<RemoveLibraryResult | null> {
  const root = rootIn === null ? null : resolveExistingLibraryRoot(rootIn)
  const db = getDB()
  // 命中已有表达式索引，额外核对 NULL 与空串，保持移除边界。
  const where = "COALESCE(scanRoot,'') = ? AND scanRoot IS ?"
  const args = [root ?? '', root]

  const select = db.prepare(`SELECT id, thumbnailKey, miniThumbnailKey, previewKey FROM photos WHERE ${where} LIMIT 16`)
  const trash = db.prepare('DELETE FROM trash WHERE photoId IN (SELECT value FROM json_each(?))')
  const byId = 'id IN (SELECT value FROM json_each(?))'
  const remove = db.prepare(`DELETE FROM photos WHERE ${byId}`)
  let removedPhotos = 0, thumbnailsDeleted = 0, previewsDeleted = 0
  let finished = false
  const take = db.transaction(() => {
    const rows: RemovedPhoto[] = []
    const until = performance.now() + 40
    do {
      const part = select.all(...args) as RemovedPhoto[]
      if (!part.length) break
      if (!rows.length) markMatchingPending()
      const ids = JSON.stringify(part.map(r => r.id))
      trash.run(ids)
      dropPhotoFaces(byId, ids)
      remove.run(ids)
      rows.push(...part)
    } while (performance.now() < until && rows.length < 256)
    // 最后一批连同图库设置一起提交。中断时，余下的照片仍使用原来的设置。
    if (!select.get(...args)) {
      finished = true
      if (rows.length) {
        db.prepare("DELETE FROM auto_covers WHERE kind='library' AND owner=?").run(libraryKeyOf(root))
        db.prepare('DELETE FROM library_covers WHERE library=?').run(libraryKeyOf(root))
        changeAiRoot(db, root)
        deleteLibrarySettings(root)
        deleteScanErrors(root)
      }
    }
    return rows
  })

  async function clean(r: RemovedPhoto) {
    const [thumb, mini, screen, heic] = await Promise.all([
      removeCacheFile(PATHS.THUMBS_BASE_PATH, r.thumbnailKey),
      removeCacheFile(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id)),
      removeCacheFile(PATHS.SCREEN_PREVIEWS_BASE_PATH, r.previewKey),
      removeCacheFile(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(r.id)),
    ])
    thumbnailsDeleted += thumb + mini
    previewsDeleted += screen + heic
  }

  // 最多两批文件在途。即使后面的事务失败，释放互斥前也要等已提交的文件删完。
  const pending: Promise<void[]>[] = []
  try {
    while (!finished) {
      const rows = take()
      if (!rows.length) return null
      removedPhotos += rows.length
      pending.push(Promise.all(rows.map(clean)))
      if (pending.length === 2) await pending.shift()
      await nextTurn()
      // HTTP 回调中的第一次 setImmediate 可能仍在同一轮，给待处理的请求一次轮询机会。
      if (removedPhotos === rows.length) await nextTurn()
    }
  } finally {
    await Promise.all(pending)
    if (removedPhotos) invalidateLibraryStorage()
  }
  // 派生数据的预检失败时仍走完整整理，不能把已完成的移除报告成失败。
  try { await checkUnchangedPlaces() }
  catch (e) { console.error('[Library] 核对地点待办失败:', e) }
  const placeGroupsRemoved = await settleAfterRemoval()
  return { removedPhotos, thumbnailsDeleted, previewsDeleted, placeGroupsRemoved }
}

async function isOnline(root: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(root)).isDirectory()
  } catch {
    return false
  }
}

// 新图库在第一张照片入库前就排进列表，和真实图库按同一条规则排序，界面不用自己猜它的位置。
// 任务结束（完成、失败、取消）后下一次读取就没有这一行了
function pendingLibraries(existing: LibraryInfo[]): LibraryInfo[] {
  const out: LibraryInfo[] = []
  for (const t of listTasks()) {
    const root = t.target
    if (t.kind !== 'scan' || root === null || (t.status !== 'queued' && t.status !== 'running')) continue
    if (existing.some((l) => samePath(l.root, root))) continue
    out.push({
      root,
      name: folderDisplayName(root),
      online: true,
      photoCount: 0,
      totalSize: 0,
      dateFrom: null,
      dateTo: null,
      gpsCount: 0,
      namedCount: 0,
      editedCount: 0,
      placeGroups: 0,
      pendingGroups: 0,
      namedGroups: 0,
      placeBuckets: [],
      ...getLibrarySettingsState(root),
      lastScanAt: null,
      scanErrorCount: 0,
      covers: [],
      pending: true,
    })
  }
  return out
}

type Root = string | null
type Summary = Pick<LibraryInfo, 'root' | 'photoCount' | 'totalSize' | 'dateFrom' | 'dateTo' |
  'gpsCount' | 'namedCount' | 'editedCount'> & Pick<LibraryMaintSummary,
  'thumbhashBytes' | 'heicEligible' | 'previewEligible' | 'previewBytes'>

// 首次读取时才监听。临时表随连接销毁，事务回滚也会撤销标记。
// 重新定位要同时刷新新旧根，NULL 根与空字符串分开。
function createListCache(db: ReturnType<typeof getDB>) {
  db.exec(`
    CREATE TEMP TABLE library_dirty (root TEXT, kind TEXT);
    CREATE UNIQUE INDEX library_dirty_key ON library_dirty(kind, root IS NULL, IFNULL(root, ''));
  `)
  const fields = ['id', 'scanRoot', 'fileSize', 'dateTaken', 'tzOffset', 'latitude', 'longitude',
    'locationName', 'isFinal', 'placeGroupId', 'aspectRatio', 'thumbnailUrl', 'previewUrl',
    'mimeType', 'width', 'height', 'storageKey', 'thumbhash', 'previewKey', 'previewSize']
  for (const event of ['INSERT', 'DELETE', 'UPDATE']) {
    const refs = event === 'UPDATE' ? ['OLD', 'NEW'] : [event === 'INSERT' ? 'NEW' : 'OLD']
    function watch(table: string, roots: string[], when = '') {
      // 增删无地点的照片、修改星级等，不影响跨库地点组的归属。
      const membership = event === 'UPDATE'
        ? '(OLD.placeGroupId IS NOT NEW.placeGroupId OR (NEW.placeGroupId IS NOT NULL AND OLD.scanRoot IS NOT NEW.scanRoot))'
        : refs[0] + '.placeGroupId IS NOT NULL'
      db.exec(`CREATE TEMP TRIGGER lib_${table}_${event} AFTER ${event} ON main.${table} ${when} BEGIN
        ${roots.map(root => `INSERT INTO library_dirty VALUES (${root}, '${table}') ON CONFLICT DO NOTHING;`).join(' ')}
        ${table === 'photos' ? `INSERT INTO library_dirty SELECT NULL, 'place_groups' WHERE ${membership} ON CONFLICT DO NOTHING;` : ''}
      END`)
    }
    watch('photos', refs.map(r => r + '.scanRoot'), event === 'UPDATE'
      ? 'WHEN ' + fields.map(f => `OLD.${f} IS NOT NEW.${f}`).join(' OR ') : '')
    for (const table of ['trash', 'library_covers']) {
      watch(table, refs.map(r => `(SELECT scanRoot FROM photos WHERE id = ${r}.photoId)`))
    }
    watch('auto_covers', refs.map(r => `(SELECT scanRoot FROM photos WHERE id = ${r}.photoId)`),
      `WHEN ${refs[0]}.kind='library'`)
    watch('place_groups', ['NULL'])
  }
  return { db, version: -1, stats: new Map<Root, Summary>(), covers: new Map<Root, LibraryCover[]>(),
    waitingForScan: new Set<Root>(),
    buckets: null as ReturnType<typeof placeBucketsByRoot> | null, modes: new Map<Root, string>(),
    missing: [] as string[] }
}

let cache: ReturnType<typeof createListCache> | undefined
function libraryStats() {
  const db = getDB()
  if (cache?.db !== db) cache = createListCache(db)
  const state = cache
  // 其他连接写入不会触发本连接的临时触发器。
  const version = db.pragma('data_version', { simple: true }) as number
  const full = version !== state.version
  const dirty = db.prepare('SELECT root, kind FROM library_dirty').all() as { root: Root; kind: string }[]
  const roots = new Set<Root>()
  if (full) {
    state.stats.clear()
    state.covers.clear()
    state.waitingForScan.clear()
    state.modes.clear()
    state.buckets = null
  }
  for (const { root, kind } of dirty) {
    if (kind !== 'place_groups') state.covers.delete(root)
    if (kind === 'place_groups') state.buckets = null
    if (kind === 'photos') {
      roots.add(root)
      state.stats.delete(root)
      state.modes.delete(root)
    }
  }
  if (full || roots.size) {
    const where = full ? '' : `WHERE COALESCE(scanRoot,'') IN (
      SELECT COALESCE(root,'') FROM library_dirty WHERE kind='photos'
    ) AND (scanRoot IN (SELECT root FROM library_dirty WHERE kind='photos')${roots.has(null) ? ' OR scanRoot IS NULL' : ''})`
    const rows = db.prepare(`
      SELECT scanRoot AS root,
        COUNT(*) AS photoCount,
        COALESCE(SUM(fileSize), 0) AS totalSize,
        MIN(${DAY_SQL('photos')}) AS dateFrom,
        MAX(${DAY_SQL('photos')}) AS dateTo,
        SUM(CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN 1 ELSE 0 END) AS gpsCount,
        SUM(CASE WHEN locationName IS NOT NULL AND locationName <> '' THEN 1 ELSE 0 END) AS namedCount,
        SUM(isFinal) AS editedCount,
        COALESCE(SUM(CASE WHEN photos.thumbhash IS NOT NULL AND photos.thumbhash != '' THEN LENGTH(photos.thumbhash) ELSE 0 END), 0) AS thumbhashBytes,
        COALESCE(SUM(CASE WHEN photos.mimeType = 'image/heic' THEN 1 ELSE 0 END), 0) AS heicEligible,
        COALESCE(SUM(CASE WHEN ${previewEligibleSql('photos')} THEN 1 ELSE 0 END), 0) AS previewEligible,
        COALESCE(SUM(CASE WHEN photos.previewKey IS NOT NULL THEN COALESCE(photos.previewSize, 0) ELSE 0 END), 0) AS previewBytes
      FROM photos ${where} GROUP BY scanRoot
    `).all() as Summary[]
    for (const row of rows) state.stats.set(row.root, row)
  }
  if (dirty.length) db.exec('DELETE FROM library_dirty')
  state.version = version
  return state
}

export function currentLibraryCovers(refreshStorage = false, state = libraryStats()) {
  const stats = [...state.stats.values()]
  const missing = getMissingThumbIds(refreshStorage)
  if (missing !== state.missing) {
    state.covers.clear()
    state.missing = missing
  }
  const changed = stats.filter(({ root }) => {
    const mode = getPreviewMode(root)
    const waitingForScan = waitingForFirstScan(root)
    const sameStatus = waitingForScan === state.waitingForScan.has(root)
    if (waitingForScan) state.waitingForScan.add(root)
    else state.waitingForScan.delete(root)
    if (sameStatus && !hasPending('library', libraryKeyOf(root)) && state.covers.has(root) && state.modes.get(root) === mode) return false
    state.modes.set(root, mode)
    state.covers.delete(root)
    return true
  })
  const coverMap = state.covers
  if (changed.length) {
    for (const [root, covers] of libraryCovers(changed.map(s => s.root), missing)) coverMap.set(root, covers)
  }
  return new Map(coverMap)
}

export async function listLibraries(refreshStorage = true): Promise<LibraryInfo[]> {
  const state = libraryStats()
  const coverMap = currentLibraryCovers(refreshStorage, state)
  const stats = [...state.stats.values()]
  const bucketMap = state.buckets ??= placeBucketsByRoot()

  const list: LibraryInfo[] = await Promise.all(stats.map(async (s) => {
    const root: string | null = s.root ?? null
    const placeBuckets = bucketMap.get(root) ?? []
    const placeGroups = placeBuckets.reduce((n, b) => n + b.groups, 0)
    const pendingGroups = placeBuckets.reduce((n, b) => n + b.pending, 0)
    return {
      root,
      name: root === null ? null : folderDisplayName(root),
      online: root === null ? false : await isOnline(root),
      photoCount: s.photoCount,
      totalSize: s.totalSize,
      dateFrom: s.dateFrom ?? null,
      dateTo: s.dateTo ?? null,
      gpsCount: s.gpsCount,
      namedCount: s.namedCount,
      editedCount: s.editedCount,
      placeGroups,
      pendingGroups,
      namedGroups: placeGroups - pendingGroups,
      placeBuckets,
      ...getLibrarySettingsState(root),
      lastScanAt: getLastScanAt(root),
      scanErrorCount: getScanErrorCount(root),
      covers: coverMap.get(root) ?? [],
      pending: false,
    }
  }))
  list.push(...pendingLibraries(list))

  // 有 root 的按不区分大小写升序，NULL 排最后
  return list.sort((a, b) => {
    if (a.root === null) return 1
    if (b.root === null) return -1
    const x = a.root.toLowerCase()
    const y = b.root.toLowerCase()
    return x < y ? -1 : x > y ? 1 : 0
  })
}

export type LibraryMaintSummary = {
  root: string | null
  photoCount: number
  thumbhashBytes: number
  heicEligible: number
  previewEligible: number
  /** 仅在硬盘快照尚未就绪时作展示兜底；展示一律以 /api/libraries/storage 的 screenPreviews.bytes 为准 */
  previewBytes: number
} & {
  /** 缓存张数（含义见 libraryStorage 的 CacheCounts）；null 表示这个图库还没统计完 */
  [K in keyof CacheCounts]: number | null
}

const NOT_COUNTED: Record<keyof CacheCounts, null> = {
  thumbDone: null,
  thumbBlocked: null,
  miniDone: null,
  miniBlocked: null,
  thumbhashDone: null,
  thumbhashBlocked: null,
  heicDone: null,
  heicBlocked: null,
  previewDone: null,
  previewBlocked: null,
}

/** 全部图库的维护完成度（批量管理表、关系图、列表共用）：总数查数据库，已有张数取后台硬盘统计，不在请求里扫硬盘 */
export function listLibraryMaintSummary(refreshStorage = true): LibraryMaintSummary[] {
  const rows = [...libraryStats().stats.values()]
  const counts = getLibraryStorage(refreshStorage).snapshot?.counts
  return rows.map((r) => ({
    root: r.root ?? null,
    photoCount: Number(r.photoCount ?? 0),
    thumbhashBytes: Number(r.thumbhashBytes ?? 0),
    heicEligible: Number(r.heicEligible ?? 0),
    previewEligible: Number(r.previewEligible ?? 0),
    previewBytes: Number(r.previewBytes ?? 0),
    ...(counts?.[libraryKeyOf(r.root ?? null)] ?? NOT_COUNTED),
  }))
}

export type GeocodeMode = 'fill' | 'refresh'

export type GeocodeEstimate = {
  totalGroups: number
  pendingGroups: number
  targetGroups: number
  sharedGroups: number
  calls: { provider: string; sku: string; calls: number; remaining: number; limit: number }[]
}

type TargetGroup = { id: number; lat: number; lng: number; pending: number; shared: number }

// 该图库涉及的地点组（至少有一张该图库照片），shared 表示是否也含其他图库的照片
function libraryGroups(rootIn: string | null): TargetGroup[] {
  const root = rootIn === null ? null : resolveExistingLibraryRoot(rootIn)
  const where = root === null ? 'scanRoot IS NULL' : "COALESCE(scanRoot,'') = ? AND scanRoot IS NOT NULL"
  const other = root === null ? 'scanRoot IS NOT NULL' : '(scanRoot IS NULL OR scanRoot <> ?)'
  const args = root === null ? [] : [root]
  return getDB().prepare(`
    SELECT g.id, g.lat, g.lng, ${PENDING_SQL('g')} AS pending,
      EXISTS (SELECT 1 FROM photos p2 WHERE p2.placeGroupId = g.id AND ${other.replace(/scanRoot/g, 'p2.scanRoot')}) AS shared
    FROM place_groups g
    WHERE g.id IN (SELECT placeGroupId FROM photos WHERE placeGroupId IS NOT NULL AND ${where})
    ORDER BY g.id
  `).all(...args, ...args) as TargetGroup[]
}

export function hasPhotos(rootIn: string | null): boolean {
  const root = rootIn === null ? null : resolveExistingLibraryRoot(rootIn)
  const where = root === null ? 'scanRoot IS NULL' : 'scanRoot = ?'
  return !!getDB().prepare(`SELECT 1 FROM photos WHERE ${where} LIMIT 1`).get(...(root === null ? [] : [root]))
}

function pickTargets(root: string | null, mode: GeocodeMode) {
  const all = libraryGroups(root)
  const pending = all.filter((g) => g.pending === 1)
  return { all, pending, targets: mode === 'fill' ? pending : all }
}

// 估算补全/重新请求的 API 用量，只读库，不发请求
export function estimateLibraryGeocode(root: string | null, mode: GeocodeMode): GeocodeEstimate | null {
  if (!hasPhotos(root)) return null
  const { all, pending, targets } = pickTargets(root, mode)

  // 中国大陆：amap regeo 1 次；其他（含港澳台）：mapbox geocode + google nearby_pro 各 1 次
  let cn = 0
  for (const g of targets) if (usesAmap(g.lat, g.lng)) cn++
  const overseas = targets.length - cn
  const need = [
    { provider: 'amap', sku: 'regeo', calls: cn },
    { provider: 'mapbox', sku: 'geocode', calls: overseas },
    { provider: 'google', sku: 'nearby_pro', calls: overseas },
  ]

  const usage = getApiUsage()
  const calls = need.filter((n) => n.calls > 0).map((n) => {
    // 按账号汇总：同账号多个 key 共享一个 limit
    const accounts = new Map<string, { used: number; limit: number }>()
    for (const u of usage) {
      if (u.provider !== n.provider || u.sku !== n.sku) continue
      const a = accounts.get(u.account) ?? { used: 0, limit: u.limit }
      a.used += u.count
      accounts.set(u.account, a)
    }
    let remaining = 0
    let limit = 0
    for (const a of accounts.values()) {
      remaining += Math.max(0, a.limit - a.used)
      limit += a.limit
    }
    return { ...n, remaining, limit }
  })

  return {
    totalGroups: all.length,
    pendingGroups: pending.length,
    targetGroups: targets.length,
    sharedGroups: targets.filter((g) => g.shared).length,
    calls,
  }
}

// 查询失败给人看的原因。两队原因不同时分开写，不让一边的原因盖掉另一边
function geocodeReason(failures: Map<GeocodeQueue, GeoError | string>): string {
  const text = (queue: GeocodeQueue) => {
    const f = failures.get(queue)
    return f === undefined ? '' : typeof f === 'string' ? f.slice(0, 120) : f.message
  }
  const amap = text('amap')
  const google = text('google')
  if (amap && google && amap !== google) return `中国大陆地点：${amap}；其他地区地点：${google}`
  return amap || google
}

/**
 * 把「补全 / 重新请求地名」登记成后台任务（走网络，可与扫描并行）。
 * 返回 null：图库不存在；{ started: false }：没有需要查询的地点；
 * 同一个图库已有排队或运行中的地名任务时返回已有的任务（duplicate）。
 */
export function startLibraryGeocode(root: string | null, mode: GeocodeMode): { started: boolean; total: number; task?: TaskInfo; duplicate?: boolean } | null {
  if (!hasPhotos(root)) return null
  const total = pickTargets(root, mode).targets.length
  if (total === 0) return { started: false, total: 0 }

  const { task, duplicate } = enqueueTask({
    kind: 'geocode',
    target: root,
    run: async (ctx) => {
      // 排队期间别的任务可能已经查过一部分，开跑时再挑目标，避免重复请求、多耗额度。
      // 跑的过程中扫描又带来新地点时，本轮结束后接着查这些新增的（已试过的不重复），不用另开任务
      const tried = new Set<number>()
      // 停下的队（密钥用不了、额度用完、连续临时故障，或一整轮一个都没查成）不再续跑，避免空转；另一队照常
      const stopped = new Set<GeocodeQueue>()
      // 每一队报告哪个原因：停队的原因优先，其次是第一个不只和单个地点有关的失败
      const failures = new Map<GeocodeQueue, GeoError | string>()
      const state = newGeocodeState()
      let processed = 0
      let done = 0
      let failed = 0
      let quotaExceeded = false
      while (!ctx.cancelled()) {
        const ids = pickTargets(root, mode)
          .targets.filter((g) => !tried.has(g.id) && !stopped.has(queueOf(g)))
          .map((g) => g.id)
        if (!ids.length) break
        for (const id of ids) tried.add(id)
        ctx.report(processed, tried.size)
        const r = await geocodePendingGroups({
          ids,
          state,
          shouldStop: ctx.cancelled,
          onProgress: () => ctx.report(++processed, tried.size),
        })
        done += r.done
        failed += r.failed
        if (r.quotaExceeded) quotaExceeded = true
        for (const [queue, q] of Object.entries(r.queues) as [GeocodeQueue, (typeof r.queues)[GeocodeQueue]][]) {
          const failure = q.stop ?? (q.failure || q.firstError)
          if (failure && (q.stop || !failures.has(queue))) failures.set(queue, failure)
          // 一个都没查成时停队，但全是单个地点自己的问题（q.failure 为空）不算
          if (q.stop || (q.done === 0 && q.failure)) stopped.add(queue)
        }
      }
      // 停下的那一队还剩多少地点没查（含运行中扫描新带来的）
      const skipped = ctx.cancelled() || !stopped.size ? 0 : tried.size - processed + pickTargets(root, mode).targets.filter((g) => !tried.has(g.id) && stopped.has(queueOf(g))).length
      const cause = geocodeReason(failures)
      const reason = cause && skipped > 0 ? `${cause}。剩余 ${skipped} 个地点未查询` : cause
      // 一个都没查成且不是被取消：当作失败，让用户在齿轮里看到原因，而不是显示“完成”
      if (!ctx.cancelled() && done === 0 && failed > 0) throw new Error(reason || '没有查询到任何地名')
      return { done, failed, quotaExceeded, mode, ...(reason ? { reason } : {}) }
    },
  })
  return { started: !duplicate, total, task, duplicate }
}

/**
 * 扫描结束后自动查询这个图库新增地点的地名：登记成后台任务，在齿轮和该图库那一行显示进度，可取消。
 * 只处理这个图库涉及的、还没有地名（或上次出错）的地点组，不动别的图库；没有需要查的就什么都不做。
 * 同一个图库已有排队或运行中的地名任务时不重复登记（运行中的任务会在本轮结束后接着查新增的地点）。
 */
export function startAutoGeocode(root: string): TaskInfo | null {
  const r = startLibraryGeocode(root, 'fill')
  return r && r.started ? r.task ?? null : null
}

/**
 * 清空指定图库独有地点组的自动地名与原始响应（保留与其他图库共用的组，以及所有手动填写的 overrideName / placeOverride）
 */
export function clearLibraryAutoPlaceNames(root: string | null): { clearedGroups: number; keptSharedGroups: number } {
  const db = getDB()
  const groups = libraryGroups(root)
  const uniqueIds = groups.filter((g) => !g.shared).map((g) => g.id)
  const keptSharedGroups = groups.length - uniqueIds.length
  let clearedGroups = 0
  if (uniqueIds.length > 0) {
    const upd = db.prepare(
      `UPDATE place_groups
       SET autoName = NULL, autoSource = NULL, geocodedAt = NULL, geocodeError = NULL,
           candidates = NULL, city = NULL, district = NULL, country = NULL, farFetchedAt = NULL
       WHERE id = ?
         AND (autoName IS NOT NULL OR autoSource IS NOT NULL OR geocodedAt IS NOT NULL
              OR geocodeError IS NOT NULL OR candidates IS NOT NULL OR city IS NOT NULL
              OR district IS NOT NULL OR country IS NOT NULL OR farFetchedAt IS NOT NULL)`,
    )
    const delRaw = db.prepare('DELETE FROM place_raw WHERE groupId = ?')
    db.transaction(() => {
      for (const id of uniqueIds) {
        const res = upd.run(id)
        const rawRes = delRaw.run(id)
        if (res.changes > 0 || rawRes.changes > 0) clearedGroups++
      }
    })()
    resolvePhotos()
  }
  return { clearedGroups, keptSharedGroups }
}

// 在系统文件管理器中打开图库文件夹；'not-found' 图库不存在，'inaccessible' 目录无法访问
export function openLibraryFolder(rootIn: string): 'ok' | 'not-found' | 'inaccessible' {
  const root = resolveExistingLibraryRoot(rootIn)
  if (!hasPhotos(root)) return 'not-found'
  try {
    if (!fs.statSync(root).isDirectory()) return 'inaccessible'
  } catch {
    return 'inaccessible'
  }
  // explorer.exe 退出码不可靠，不等待；不经过 shell
  const [cmd, arg] =
    process.platform === 'win32' ? ['explorer.exe', root.replace(/\//g, '\\')]
    : process.platform === 'darwin' ? ['open', root]
    : ['xdg-open', root]
  const child = spawn(cmd, [arg], { detached: true, stdio: 'ignore' })
  child.on('error', (e) => console.error('[Library] 打开文件夹失败:', e))
  child.unref()
  return 'ok'
}
