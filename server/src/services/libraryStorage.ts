import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getDB } from '../db'
import { PATHS } from '../config'
import { pathCompareKey } from '../utils/folderPath'
import { heicPreviewFileName } from '../utils/cacheNames'
import { makeCacheAllowed, thumbSource } from './cacheRules'
import { keyOf } from './librarySettings'
import { previewEligibleSql } from './screenPreview'
import { hasActiveTask, onTaskChange } from './tasks'

/**
 * 图库缓存统计与残留缓存清理：缩略图、迷你缩略图、HEIC 预览、屏幕尺寸预览各占多少文件、多少字节
 * （原图大小在 listLibraries 里，来自数据库），以及每个图库各类缓存「已有几张、几张没法生成」。
 * 张数以硬盘上真实存在的文件为准，界面各处都读这一份（占位图存在数据库里，例外）。
 *
 * 统计方式：只读取四个缓存目录的第一层文件并全部 stat 一遍（真实大小，不是估算，不进子目录），
 * 再按数据库里每张照片记录的文件名认领（HEIC 预览只认领 mimeType = 'image/heic' 的照片按 cacheNames.ts 算出的文件名），
 * 认领到的文件算进照片所属的图库；没有任何照片认领的残留文件单独记在 other 里。
 * 清理残留缓存与统计共用同一个扫描定义（scanStorage），保证显示与删除范围完全一致。
 *
 * 不拖慢界面：统计放在后台算，结果缓存在内存里。接口只返回缓存，从不等统计；
 * 还没有缓存时返回 computing（界面显示「统计中」），算完推送 storage-changed 让界面刷新。
 * 缓存失效：移除图库、重置数据库、清理缓存、改图库的预览方式或关闭项、扫描或各类缓存任务结束后立即标记过期（短暂防抖合并），
 * 预览等缓存任务运行中每隔几秒也重算一次，扫描只在结束时重算；查看器现场生成预览这类没有逐项登记的变化，靠「读取时缓存超过一分钟就在后台刷新」兜底。
 * 统计过程中旧缓存照常可读。
 */

export type Bucket = { files: number; bytes: number }
export type StorageParts = { thumbs: Bucket; miniThumbs: Bucket; previews: Bucket; screenPreviews: Bucket }
export type LibraryStorageItem = StorageParts & { root: string | null }
export type StorageSnapshot = {
  /** 这一轮统计开始的时间：晚于某个操作结束时间的统计，一定包含它的结果 */
  startedAt: string
  missingVersion?: number
  computedAt: string
  libraries: LibraryStorageItem[]
  /** 不属于任何图库的残留文件（照片记录已不在，文件还在） */
  other: StorageParts
  /** 各图库加残留文件的合计，等于四个目录第一层文件的实际大小 */
  total: StorageParts
  /** 各图库的缓存张数，键是 librarySettings 的 keyOf(root)；有照片的图库都在里面 */
  counts: Record<string, CacheCounts>
}
/**
 * done：缓存已经在硬盘上（占位图在数据库里）。blocked：没有缓存、这一项的补齐也生成不了——
 * 缩略图、HEIC、高像素预览是找不到原图；迷你缩略图、占位图是缺缩略图。
 * 高像素预览只数需要预览的照片；只有「常驻」的图库有缺口，才去核对原图
 */
export type CacheCounts = {
  thumbDone: number
  thumbBlocked: number
  miniDone: number
  miniBlocked: number
  thumbhashDone: number
  thumbhashBlocked: number
  heicDone: number
  heicBlocked: number
  previewDone: number
  previewBlocked: number
}
export type StorageState = { computing: boolean; snapshot: StorageSnapshot | null }
export type CleanOrphanResult = { deletedFiles: number; freedBytes: number; failedFiles: number }

export class OrphanCleanupBusyError extends Error {
  constructor(message = '有任务在进行，完成后再清理') {
    super(message)
  }
}

const emptyBucket = (): Bucket => ({ files: 0, bytes: 0 })
const emptyParts = (): StorageParts => ({
  thumbs: emptyBucket(),
  miniThumbs: emptyBucket(),
  previews: emptyBucket(),
  screenPreviews: emptyBucket(),
})

const CATEGORIES = ['thumbs', 'miniThumbs', 'previews', 'screenPreviews'] as const
type Category = (typeof CATEGORIES)[number]

const dirOf = (c: Category) =>
  c === 'thumbs'
    ? PATHS.THUMBS_BASE_PATH
    : c === 'miniThumbs'
      ? PATHS.MINI_THUMBS_BASE_PATH
      : c === 'previews'
        ? PATHS.PREVIEWS_BASE_PATH
        : PATHS.SCREEN_PREVIEWS_BASE_PATH

// 缓存文件名为 <id>.webp / <id>.jpg；Windows 上文件系统大小写不敏感，这里用小写做文件存在性去重
const foldFile = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s)

const STAT_CONCURRENCY = 24

/** 只列出目录第一层的普通文件及其大小（不进子目录，不碰目录本身；目录不存在返回空） */
async function listDir(root: string): Promise<Map<string, { name: string; size: number }>> {
  const out = new Map<string, { name: string; size: number }>()
  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  const names = entries.filter((e) => !e.isDirectory()).map((e) => e.name)

  let next = 0
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++]
      try {
        const st = await fsp.stat(path.join(root, name))
        if (st.isFile()) out.set(foldFile(name), { name, size: st.size })
      } catch {
        // 统计途中被删了：不算
      }
    }
  }
  await Promise.all(Array.from({ length: STAT_CONCURRENCY }, worker))
  return out
}

type OrphanCacheFile = { category: Category; name: string; size: number; absPath: string }

type PhotoCacheRow = {
  id: string
  scanRoot: string | null
  storageKey: string | null
  mimeType: string | null
  thumbnailKey: string | null
  miniThumbnailKey: string | null
  miniThumbnailUrl: string | null
  previewKey: string | null
  previewUrl: string | null
  hasThumbhash: number
  previewEligible: number | null
}

const emptyCounts = (): CacheCounts => ({
  thumbDone: 0,
  thumbBlocked: 0,
  miniDone: 0,
  miniBlocked: 0,
  thumbhashDone: 0,
  thumbhashBlocked: 0,
  heicDone: 0,
  heicBlocked: 0,
  previewDone: 0,
  previewBlocked: 0,
})

const exists = (p: string) => fsp.access(p).then(() => true, () => false)

/** 缓存文件不在、要看原图还在不在才能分类的一张照片 */
type SourceCheck = { file: string; root: string | null; blocked: () => void }

/**
 * 原图不在的调用 blocked()。缺缓存的照片可能有几万张，按原图所在目录列一次再比对，不逐张 stat；
 * 整个图库文件夹都不在（硬盘没接、网络盘离线）时下面的目录不再去读
 */
async function checkSources(checks: SourceCheck[]): Promise<void> {
  const byDir = new Map<string, SourceCheck[]>()
  for (const c of checks) {
    const dir = path.dirname(c.file)
    const list = byDir.get(dir)
    if (list) list.push(c)
    else byDir.set(dir, [c])
  }
  const roots = new Map<string, Promise<boolean>>()
  const rootThere = (root: string) => {
    let p = roots.get(root)
    if (!p) roots.set(root, (p = exists(root)))
    return p
  }
  for (const [dir, list] of byDir) {
    let names = new Set<string>()
    const root = list[0].root
    if (root === null || (await rootThere(root))) {
      try {
        names = new Set((await fsp.readdir(dir)).map(foldFile))
      } catch {
        // 目录读不到：里面的原图都算找不到
      }
    }
    for (const c of list) if (!names.has(foldFile(path.basename(c.file)))) c.blocked()
  }
}

/** 统一扫描四个缓存目录的第一层文件并与数据库比对，统计和清理共用这一个定义 */
async function scanStorage(): Promise<{ snapshot: StorageSnapshot; orphans: OrphanCacheFile[]; missingThumbs: string[] }> {
  const startedAt = new Date().toISOString()
  // 先列文件，再读数据库：读库是同步的，放最后，期间不会有新写入插进来
  const listed = await Promise.all(CATEGORIES.map((c) => listDir(dirOf(c))))
  const files: Record<Category, Map<string, { name: string; size: number }>> = {
    thumbs: listed[0],
    miniThumbs: listed[1],
    previews: listed[2],
    screenPreviews: listed[3],
  }

  const perRoot = new Map<string, { root: string | null; parts: StorageParts }>()
  const claimed: Record<Category, Set<string>> = {
    thumbs: new Set(),
    miniThumbs: new Set(),
    previews: new Set(),
    screenPreviews: new Set(),
  }

  // 认领一个文件：存在且还没被别的照片认领，才算进这个图库
  const claim = (c: Category, key: string | null | undefined, root: string | null) => {
    if (!key) return
    const k = foldFile(key.replace(/\\/g, '/'))
    if (claimed[c].has(k)) return
    const f = files[c].get(k)
    if (!f) return
    claimed[c].add(k)
    const rk = root === null ? '__null__' : pathCompareKey(root)
    let entry = perRoot.get(rk)
    if (!entry) perRoot.set(rk, (entry = { root, parts: emptyParts() }))
    entry.parts[c].files++
    entry.parts[c].bytes += f.size
  }

  const counts: Record<string, CacheCounts> = {}
  const countsByRoot = new Map<string | null, CacheCounts>()
  const missingThumbs: string[] = []
  // 读完数据库后统一异步核对，不卡住其他请求
  const sourceChecks: SourceCheck[] = []
  const heicAllowed = makeCacheAllowed('heic')
  const previewAllowed = makeCacheAllowed('preview')
  const has = (c: Category, key: string | null | undefined) => !!key && files[c].has(foldFile(key.replace(/\\/g, '/')))

  const count = (r: PhotoCacheRow) => {
    const root = r.scanRoot ?? null
    let n = countsByRoot.get(root)
    if (!n) countsByRoot.set(root, (n = counts[keyOf(root)] ??= emptyCounts()))
    const needsOriginal = (blocked: () => void) => {
      if (r.storageKey) sourceChecks.push({ file: r.storageKey, root, blocked })
      else blocked()
    }
    const isHeic = r.mimeType === 'image/heic'
    const hasHeic = isHeic && has('previews', heicPreviewFileName(r.id))
    const hasThumb = has('thumbs', r.thumbnailKey)

    if (hasThumb) n.thumbDone++
    else {
      missingThumbs.push(r.id)
      const source = thumbSource(r.mimeType, hasHeic, heicAllowed(root))
      if (source === null) n.thumbBlocked++
      else if (source === 'original') needsOriginal(() => n.thumbBlocked++)
    }
    if (r.miniThumbnailUrl && has('miniThumbs', r.miniThumbnailKey)) n.miniDone++
    else if (!hasThumb) n.miniBlocked++
    if (r.hasThumbhash) n.thumbhashDone++
    else if (!hasThumb) n.thumbhashBlocked++
    if (isHeic) {
      if (hasHeic) n.heicDone++
      else needsOriginal(() => n.heicBlocked++)
    }
    if (r.previewEligible) {
      if (r.previewUrl && has('screenPreviews', r.previewKey)) n.previewDone++
      else if (previewAllowed(root)) needsOriginal(() => n.previewBlocked++)
    }
  }

  const rows = getDB()
    .prepare(
      `SELECT p.id, p.scanRoot, p.storageKey, p.mimeType, p.thumbnailKey, p.miniThumbnailKey, p.miniThumbnailUrl, p.previewKey, p.previewUrl,
         (p.thumbhash IS NOT NULL AND p.thumbhash != '') AS hasThumbhash,
         ${previewEligibleSql('p')} AS previewEligible
       FROM photos p`,
    )
    .iterate() as IterableIterator<PhotoCacheRow>
  for (const r of rows) {
    count(r)
    const root = r.scanRoot ?? null
    claim('thumbs', r.thumbnailKey, root)
    claim('miniThumbs', r.miniThumbnailKey, root)
    // HEIC 转换图没有数据库列，只认领 mimeType = 'image/heic' 的照片按 cacheNames.ts 算出的文件名
    if (r.mimeType === 'image/heic') {
      claim('previews', heicPreviewFileName(r.id), root)
    }
    claim('screenPreviews', r.previewKey, root)
  }

  // 数据库里没有照片的图库不会出现在列表里；这里只输出有文件的图库，界面按图库列表取，缺的当 0
  const libraries: LibraryStorageItem[] = [...perRoot.values()].map(({ root, parts }) => ({ root, ...parts }))

  const other = emptyParts()
  const orphans: OrphanCacheFile[] = []
  for (const c of CATEGORIES) {
    const dir = dirOf(c)
    for (const [k, f] of files[c]) {
      if (claimed[c].has(k)) continue
      other[c].files++
      other[c].bytes += f.size
      orphans.push({ category: c, name: f.name, size: f.size, absPath: path.join(dir, f.name) })
    }
  }

  const total = emptyParts()
  for (const c of CATEGORIES) {
    total[c].files = other[c].files + libraries.reduce((n, l) => n + l[c].files, 0)
    total[c].bytes = other[c].bytes + libraries.reduce((n, l) => n + l[c].bytes, 0)
  }

  await checkSources(sourceChecks)

  return {
    snapshot: { startedAt, computedAt: new Date().toISOString(), libraries, other, total, counts },
    orphans,
    missingThumbs,
  }
}

/** 现算一遍（读硬盘，几万个文件要几秒）。一般不要直接调，用 getLibraryStorage / refreshLibraryStorage */
export async function computeLibraryStorage(): Promise<StorageSnapshot> {
  return (await scanStorage()).snapshot
}

/**
 * 清理四个缓存目录第一层里没有任何照片引用的残留文件；不改数据库，不动子目录和目录本身。
 * 有任何后台任务排队或运行中时拒绝，避免扫描刚写完文件、还没写库时被误删。
 */
export async function cleanOrphanCache(): Promise<CleanOrphanResult> {
  if (hasActiveTask()) throw new OrphanCleanupBusyError()
  const { orphans } = await scanStorage()
  // 列文件期间可能有任务开始或排队，删除前再校验一次
  if (hasActiveTask()) throw new OrphanCleanupBusyError()

  let deletedFiles = 0
  let freedBytes = 0
  let failedFiles = 0
  for (const f of orphans) {
    try {
      await fsp.unlink(f.absPath)
      deletedFiles++
      freedBytes += f.size
    } catch (e) {
      failedFiles++
      console.warn(`[Storage] 清理残留缓存失败 (${f.absPath}):`, e)
    }
  }
  invalidateLibraryStorage()
  return { deletedFiles, freedBytes, failedFiles }
}

// ---------- 缓存与刷新 ----------

/** 缓存超过这么久，读取时在后台刷新（兜底：现场生成预览等没有逐项登记的变化） */
const STALE_MS = 60_000
/** 登记「有变化」后等这么久再重算，期间的多次变化合并成一次 */
const DEBOUNCE_MS = 800
/** 任务运行中重算的最短间隔 */
const PROGRESS_INTERVAL_MS = 8_000

/** 现场生成预览等高频小变动触发重算的最短间隔（毫秒） */
export const THROTTLE_MS = 5_000

let snapshot: StorageSnapshot | null = null
/** 最近一次统计里缩略图文件不在的照片（图库封面避开它们） */
let missingThumbIds: string[] = []
let missingVersion = 0
export const missingThumbVersion = () => missingVersion
let running: Promise<StorageSnapshot | null> | null = null
let rerun = false
/** 数据库正在重置：不开始新的统计 */
let paused = false
let timer: ReturnType<typeof setTimeout> | null = null
let throttleTimer: ReturnType<typeof setTimeout> | null = null
let lastThrottleAt = 0
let lastProgressAt = 0
const listeners = new Set<() => void>()

/** 订阅「统计结果更新了」；返回取消订阅函数 */
export function onStorageChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function startRun(): Promise<StorageSnapshot | null> {
  if (paused) return Promise.resolve(snapshot)
  if (running) {
    // 统计途中又有变化：这一轮结束后再来一轮
    rerun = true
    return running
  }
  running = (async () => {
    try {
      const scanned = await scanStorage()
      snapshot = scanned.snapshot
      const next = scanned.missingThumbs
      if (next.length !== missingThumbIds.length || next.some((id, i) => id !== missingThumbIds[i])) {
        missingThumbIds = next
        missingVersion++
      }
      snapshot.missingVersion = missingVersion
      return snapshot
    } catch (e) {
      console.error('[Storage] 统计占用空间失败:', e)
      return snapshot
    } finally {
      running = null
      for (const l of [...listeners]) {
        try {
          l()
        } catch (e) {
          console.error('[Storage] listener 出错:', e)
        }
      }
      if (rerun) {
        rerun = false
        void startRun()
      }
    }
  })()
  return running
}

/** 读取缓存（立即返回，不等统计）。没有缓存或缓存过期时在后台开始统计 */
export function getLibraryStorage(refresh = true): StorageState {
  const stale = !snapshot || Date.now() - Date.parse(snapshot.computedAt) > STALE_MS
  if (refresh && stale && !running && !hasActiveTask('scan')) void startRun()
  return { computing: running !== null, snapshot }
}

/** 缩略图文件不在的照片 id，取最近一次后台统计；还没统计过时为空 */
export function getMissingThumbIds(refresh = true): string[] {
  if (refresh) getLibraryStorage()
  return missingThumbIds
}

/**
 * 主人手动点的清理、补齐、重新生成结束时调用：不等防抖，马上重新统计。
 * 返回结束时间，startedAt 不早于它的统计才包含这次操作的结果
 */
export function settleLibraryStorage(): string {
  const at = new Date().toISOString()
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  void startRun()
  return at
}

/**
 * 重置数据库前调用：等进行中的统计结束，之后不再开始新的，直到调用返回的函数。
 * 否则统计会在库关掉后重新打开一个空库，占住文件让重置删不掉
 */
export async function pauseLibraryStorage(): Promise<() => void> {
  paused = true
  rerun = false
  while (running) await running
  return () => {
    paused = false
  }
}

/** 立即重算并等结果（测试、脚本用）；已在统计时等当前这轮及其后续的一轮 */
export async function refreshLibraryStorage(): Promise<StorageSnapshot | null> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  let r = await startRun()
  while (running) r = await running
  return r
}

/** 标记缓存过期：稍等一下（合并连续的变化）再在后台重算。移除图库、重置、预览生成、扫描结束后调用 */
export function invalidateLibraryStorage(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void startRun()
  }, DEBOUNCE_MS)
  timer.unref?.()
}

/** 通知有高频小变动（如看照片时现场生成预览）：合并请求，最多每 intervalMs（默认 5 秒）触发一次重算 */
export function scheduleLibraryStorageRefresh(intervalMs = THROTTLE_MS): void {
  const now = Date.now()
  const wait = lastThrottleAt + intervalMs - now
  if (wait <= 0) {
    lastThrottleAt = now
    if (throttleTimer) {
      clearTimeout(throttleTimer)
      throttleTimer = null
    }
    invalidateLibraryStorage()
    return
  }
  if (throttleTimer) return
  throttleTimer = setTimeout(() => {
    throttleTimer = null
    lastThrottleAt = Date.now()
    invalidateLibraryStorage()
  }, wait)
  throttleTimer.unref?.()
}

/** 有待执行的重算时，立即执行并等它做完（测试用） */
export async function flushLibraryStorage(): Promise<void> {
  if (throttleTimer) {
    clearTimeout(throttleTimer)
    throttleTimer = null
  }
  if (timer) {
    clearTimeout(timer)
    timer = null
    void startRun()
  }
  while (running) await running
}

/** 开发 / 测试用：丢掉缓存 */
export function resetLibraryStorageCache(): void {
  snapshot = null
  missingThumbIds = []
  missingVersion++
  if (throttleTimer) {
    clearTimeout(throttleTimer)
    throttleTimer = null
  }
  lastThrottleAt = 0
}

/**
 * 跟着后台任务更新：扫描、缓存任务结束（含取消、失败）马上重算；运行中每隔几秒重算一次，
 * 这样补生成预览时界面上的数字会随进度增长。服务器启动时调用一次
 */
export function watchStorageTasks(): () => void {
  return onTaskChange((t) => {
    if (t.kind !== 'scan' && t.kind !== 'preview' && t.kind !== 'mini-thumb' && t.kind !== 'thumb' && t.kind !== 'heic' && t.kind !== 'thumbhash' && t.kind !== 'delete') return
    if (t.status === 'running') {
      if (t.kind === 'scan') return
      const now = Date.now()
      if (now - lastProgressAt < PROGRESS_INTERVAL_MS) return
      lastProgressAt = now
      invalidateLibraryStorage()
    } else if (t.status === 'done' || t.status === 'failed' || t.status === 'cancelled') {
      settleLibraryStorage()
    }
  })
}
