import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { getDB } from '../db'
import { PATHS } from '../config'
import { escapeKey, normalizeKey, safeJoin } from './scan'
import { removeScreenPreview } from './screenPreview'
import { recomputeEditDetection } from './editDetection'
import { recomputeSequenceGroups } from './sequenceGroups'
import { assignPlaceGroups, resolvePhotos, geocodePendingGroups } from './places'
import { getApiUsage } from './apiUsage'
import { iso1A2Code } from '@rapideditor/country-coder'

export type LibraryInfo = {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  placeGroups: number
  pendingGroups: number
  covers: { id: string; thumbnailUrl: string }[]
}

// 贪心挑 4 张尽量不相似的成片（日、地点组都不同优先）
function pickDiverse(cands: any[]): { id: string; thumbnailUrl: string }[] {
  const day = (c: any) => (c.dateTaken ? String(c.dateTaken).slice(0, 10) : '')
  const picked: any[] = []
  const used = new Set<any>()
  const take = (c: any) => {
    picked.push(c)
    used.add(c)
  }
  // 地点组为 NULL 视为各不相同
  const sameGroup = (a: any, b: any) => a.placeGroupId != null && a.placeGroupId === b.placeGroupId
  for (const c of cands) {
    if (picked.length >= 4) break
    if (picked.every((p) => day(p) !== day(c) && !sameGroup(p, c))) take(c)
  }
  for (const c of cands) {
    if (picked.length >= 4) break
    if (used.has(c)) continue
    if (picked.every((p) => day(p) !== day(c) || !sameGroup(p, c))) take(c)
  }
  for (const c of cands) {
    if (picked.length >= 4) break
    if (!used.has(c)) take(c)
  }
  return picked.map((c) => ({ id: c.id, thumbnailUrl: c.thumbnailUrl }))
}

export type RemoveLibraryResult = {
  removedPhotos: number
  thumbnailsDeleted: number
  previewsDeleted: number
  placeGroupsRemoved: number
}

// 删除文件，不存在或失败都忽略；返回是否实际删掉
function tryUnlink(file: string): boolean {
  try {
    if (!fs.existsSync(file)) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

// 移除图库：只删数据库记录和自己生成的缩略图/预览图，不碰原图
export function removeLibrary(root: string | null): RemoveLibraryResult | null {
  const db = getDB()
  const where = root === null ? 'scanRoot IS NULL' : 'scanRoot = ?'
  const args = root === null ? [] : [root]

  const rows = db.prepare(`SELECT storageKey, thumbnailKey, previewKey FROM photos WHERE ${where}`).all(...args) as any[]
  if (rows.length === 0) return null

  const removedPhotos = db.transaction(() => db.prepare(`DELETE FROM photos WHERE ${where}`).run(...args).changes)()

  let thumbnailsDeleted = 0
  let previewsDeleted = 0
  for (const r of rows) {
    try {
      if (r.thumbnailKey && tryUnlink(safeJoin(PATHS.THUMBS_BASE_PATH, r.thumbnailKey))) thumbnailsDeleted++
    } catch {
      // 路径异常则跳过
    }
    if (removeScreenPreview(r.previewKey)) previewsDeleted++ // 屏幕尺寸预览
    try {
      if (r.storageKey) {
        const name = escapeKey(normalizeKey(r.storageKey)) + '.jpg'
        if (tryUnlink(safeJoin(PATHS.PREVIEWS_BASE_PATH, name))) previewsDeleted++
      }
    } catch {
      // 路径异常则跳过
    }
  }

  // 被移除的照片可能是别的照片的原片，也可能让地点组变空
  try {
    recomputeEditDetection()
  } catch (e) {
    console.error('[Library] 重算修图判定失败:', e)
  }
  try {
    recomputeSequenceGroups()
  } catch (e) {
    console.error('[Library] 重算连拍分组失败:', e)
  }
  let placeGroupsRemoved = 0
  try {
    placeGroupsRemoved = assignPlaceGroups().removed
  } catch (e) {
    console.error('[Library] 重算地点组失败:', e)
  }
  try {
    resolvePhotos()
  } catch (e) {
    console.error('[Library] 重算地点名失败:', e)
  }

  return { removedPhotos, thumbnailsDeleted, previewsDeleted, placeGroupsRemoved }
}

// 目录名：最后一段；盘符根目录等没有最后一段时用 root 本身
function dirName(root: string): string {
  const parts = root.split('/').filter(Boolean)
  const last = parts[parts.length - 1]
  if (!last || /^[A-Za-z]:$/.test(last) && parts.length === 1) return root
  return last
}

async function isOnline(root: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(root)).isDirectory()
  } catch {
    return false
  }
}

export async function listLibraries(): Promise<LibraryInfo[]> {
  const db = getDB()
  const stats = db.prepare(`
    SELECT scanRoot AS root,
      COUNT(*) AS photoCount,
      COALESCE(SUM(fileSize), 0) AS totalSize,
      MIN(dateTaken) AS dateFrom,
      MAX(dateTaken) AS dateTo,
      SUM(CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN 1 ELSE 0 END) AS gpsCount,
      SUM(CASE WHEN locationName IS NOT NULL AND locationName <> '' THEN 1 ELSE 0 END) AS namedCount,
      SUM(CASE WHEN isEdited = 1 THEN 1 ELSE 0 END) AS editedCount
    FROM photos GROUP BY scanRoot
  `).all() as any[]

  const coverRows = db.prepare(`
    SELECT scanRoot AS root, id, thumbnailUrl FROM (
      SELECT scanRoot, id, thumbnailUrl,
        ROW_NUMBER() OVER (
          PARTITION BY scanRoot
          ORDER BY (dateTaken IS NULL), dateTaken DESC, id
        ) AS rn
      FROM photos
    ) WHERE rn <= 4 ORDER BY root, rn
  `).all() as any[]

  const coverMap = new Map<string | null, { id: string; thumbnailUrl: string }[]>()
  for (const r of coverRows) {
    const list = coverMap.get(r.root) ?? []
    list.push({ id: r.id, thumbnailUrl: r.thumbnailUrl })
    coverMap.set(r.root, list)
  }

  // 成片候选：每库按时间取前 200 张，成片不少于 4 张时贪心挑不相似的 4 张
  const editedRows = db.prepare(`
    SELECT scanRoot AS root, id, thumbnailUrl, dateTaken, placeGroupId FROM (
      SELECT scanRoot, id, thumbnailUrl, dateTaken, placeGroupId,
        ROW_NUMBER() OVER (
          PARTITION BY scanRoot
          ORDER BY (dateTaken IS NULL), dateTaken DESC, id
        ) AS rn
      FROM photos WHERE isEdited = 1
    ) WHERE rn <= 200 ORDER BY root, rn
  `).all() as any[]
  const editedMap = new Map<string | null, any[]>()
  for (const r of editedRows) {
    const l = editedMap.get(r.root) ?? []
    l.push(r)
    editedMap.set(r.root, l)
  }
  for (const [root, cands] of editedMap) {
    if (cands.length < 4) continue
    coverMap.set(root, pickDiverse(cands))
  }

  // 地点组数与未命名组数
  const groupRows = db.prepare(`
    SELECT p.scanRoot AS root,
      COUNT(DISTINCT p.placeGroupId) AS placeGroups,
      COUNT(DISTINCT CASE WHEN g.geocodedAt IS NULL OR g.geocodeError IS NOT NULL THEN p.placeGroupId END) AS pendingGroups
    FROM photos p JOIN place_groups g ON g.id = p.placeGroupId
    WHERE p.placeGroupId IS NOT NULL
    GROUP BY p.scanRoot
  `).all() as any[]
  const groupMap = new Map<string | null, { placeGroups: number; pendingGroups: number }>()
  for (const r of groupRows) groupMap.set(r.root ?? null, { placeGroups: r.placeGroups, pendingGroups: r.pendingGroups })

  const list: LibraryInfo[] = await Promise.all(stats.map(async (s) => {
    const root: string | null = s.root ?? null
    return {
      root,
      name: root === null ? null : dirName(root),
      online: root === null ? false : await isOnline(root),
      photoCount: s.photoCount,
      totalSize: s.totalSize,
      dateFrom: s.dateFrom ?? null,
      dateTo: s.dateTo ?? null,
      gpsCount: s.gpsCount,
      namedCount: s.namedCount,
      editedCount: s.editedCount,
      placeGroups: groupMap.get(root)?.placeGroups ?? 0,
      pendingGroups: groupMap.get(root)?.pendingGroups ?? 0,
      covers: coverMap.get(root) ?? [],
    }
  }))

  // 有 root 的按不区分大小写升序，NULL 排最后
  return list.sort((a, b) => {
    if (a.root === null) return 1
    if (b.root === null) return -1
    const x = a.root.toLowerCase()
    const y = b.root.toLowerCase()
    return x < y ? -1 : x > y ? 1 : 0
  })
}

export type GeocodeMode = 'fill' | 'refresh'

export type GeocodeEstimate = {
  totalGroups: number
  pendingGroups: number
  targetGroups: number
  sharedGroups: number
  calls: { provider: string; sku: string; calls: number; remaining: number; limit: number }[]
}

type TargetGroup = { id: number; lat: number; lng: number; geocodedAt: string | null; geocodeError: string | null; shared: number }

// 该图库涉及的地点组（至少有一张该图库照片），shared 表示是否也含其他图库的照片
function libraryGroups(root: string | null): TargetGroup[] {
  const where = root === null ? 'scanRoot IS NULL' : 'scanRoot = ?'
  const other = root === null ? 'scanRoot IS NOT NULL' : '(scanRoot IS NULL OR scanRoot <> ?)'
  const args = root === null ? [] : [root]
  return getDB().prepare(`
    SELECT g.id, g.lat, g.lng, g.geocodedAt, g.geocodeError,
      EXISTS (SELECT 1 FROM photos p2 WHERE p2.placeGroupId = g.id AND ${other.replace(/scanRoot/g, 'p2.scanRoot')}) AS shared
    FROM place_groups g
    WHERE g.id IN (SELECT placeGroupId FROM photos WHERE placeGroupId IS NOT NULL AND ${where})
    ORDER BY g.id
  `).all(...args, ...args) as TargetGroup[]
}

export function hasPhotos(root: string | null): boolean {
  const where = root === null ? 'scanRoot IS NULL' : 'scanRoot = ?'
  return !!getDB().prepare(`SELECT 1 FROM photos WHERE ${where} LIMIT 1`).get(...(root === null ? [] : [root]))
}

function pickTargets(root: string | null, mode: GeocodeMode) {
  const all = libraryGroups(root)
  const pending = all.filter((g) => g.geocodedAt === null || g.geocodeError !== null)
  return { all, pending, targets: mode === 'fill' ? pending : all }
}

// 估算补全/重新请求的 API 用量，只读库，不发请求
export function estimateLibraryGeocode(root: string | null, mode: GeocodeMode): GeocodeEstimate | null {
  if (!hasPhotos(root)) return null
  const { all, pending, targets } = pickTargets(root, mode)

  // 中国：amap regeo 1 次；其他：mapbox geocode + google nearby_pro 各 1 次
  let cn = 0
  for (const g of targets) if (iso1A2Code([g.lng, g.lat]) === 'CN') cn++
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

export type LibraryGeocodeStatus = {
  running: boolean
  root?: string | null
  mode?: GeocodeMode
  index?: number
  total?: number
  done?: number
  failed?: number
  quotaExceeded?: boolean
  error?: string
  finishedAt?: string
}

// 进程内单例：同一时间只允许一个任务
let geocodeJob: LibraryGeocodeStatus = { running: false }

export function startLibraryGeocode(root: string | null, mode: GeocodeMode): { started: boolean; total: number } | null | 'busy' {
  if (!hasPhotos(root)) return null
  if (geocodeJob.running) return 'busy'
  const ids = pickTargets(root, mode).targets.map((g) => g.id)
  if (ids.length === 0) return { started: false, total: 0 }

  const job: LibraryGeocodeStatus = { running: true, root, mode, index: 0, total: ids.length, done: 0, failed: 0, quotaExceeded: false }
  geocodeJob = job
  geocodePendingGroups({
    ids,
    onProgress: (info) => {
      job.index = info.index
      if (info.ok) job.done = (job.done ?? 0) + 1
      else job.failed = (job.failed ?? 0) + 1
    },
  })
    .then((r) => {
      job.done = r.done
      job.failed = r.failed
      job.quotaExceeded = r.quotaExceeded
    })
    .catch((e: any) => {
      job.error = e?.message || String(e)
    })
    .finally(() => {
      job.running = false
      job.finishedAt = new Date().toISOString()
    })
  return { started: true, total: ids.length }
}

export function getLibraryGeocodeStatus(): LibraryGeocodeStatus {
  return { ...geocodeJob }
}

// 在系统文件管理器中打开图库文件夹；'not-found' 图库不存在，'inaccessible' 目录无法访问
export function openLibraryFolder(root: string): 'ok' | 'not-found' | 'inaccessible' {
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
