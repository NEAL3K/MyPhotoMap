import { batches, unlinkCache, listDir, foldFile } from './cacheFiles'
import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import sharp from 'sharp'
import { PATHS } from '../config'
import { getDB } from '../db'
import { resolveWithinBase } from '../utils/folderPath'
import { screenPreviewFileName } from '../utils/cacheNames'
import { imageSource, RAW_MIME } from './raw'
import { getPreviewCacheLimitBytes, getPreviewMode, previewModes, type PreviewMode } from './librarySettings'
import { libraryScopeKey } from './libraryRoot'
import { getLibraryStorage, invalidateLibraryStorage, scheduleLibraryStorageRefresh, type StorageSnapshot } from './libraryStorage'

/**
 * 屏幕尺寸预览：查看器显示照片用的中间档。
 *
 * 几千万像素的原图，浏览器解码、上传显存要零点几秒，GPU 内存也跟着涨；一张长边 2880 左右的 JPEG 只要几十毫秒。
 * 所以像素很多的照片预先缩成屏幕尺寸存在硬盘上（data/screen-previews，与缩略图同级），查看器平时显示它，
 * 只有放大到比预览更清晰时才去读原图。像素不多的照片（截图、手机直出、小图）不生成，直接用原图。
 * HEIC 不走这里：它本来就要转一份 JPEG（services/heic.ts），那一份已经是屏幕尺寸。
 */

// 改像素门槛或格式清单时同步提高 layoutCache.ts 的 version。
// 原图像素超过这个数才生成预览（约预览档的 2 倍；12MP 的手机照 4032×3024 = 12.2MP 不生成）
export const PREVIEW_MIN_PIXELS = 12_500_000
// 普通照片的预览长边；宽幅（宽高比大于 PREVIEW_WIDE_RATIO）用更大的一档，否则画框里的宽度不够
export const PREVIEW_EDGE = 2880
export const PREVIEW_EDGE_WIDE = 3840
export const PREVIEW_WIDE_RATIO = 2
export const PREVIEW_QUALITY = 85
// 只有这几种格式生成预览（RAW 用相机自带的预览图，宽高也是它的）：GIF 可能是动图，HEIC 见上，其余 sharp 读不了
export const PREVIEW_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', RAW_MIME]

export type PreviewInfo = { width?: number | null; height?: number | null; mimeType?: string | null }

/** 这张照片要不要做预览、做多大；不需要返回 null */
export function planScreenPreview(info: PreviewInfo): { edge: number } | null {
  const { width, height, mimeType } = info
  if (!width || !height || !mimeType || !PREVIEW_MIME_TYPES.includes(mimeType)) return null
  if (width * height <= PREVIEW_MIN_PIXELS) return null
  const wide = Math.max(width, height) / Math.min(width, height) > PREVIEW_WIDE_RATIO
  return { edge: wide ? PREVIEW_EDGE_WIDE : PREVIEW_EDGE }
}

/** 与 planScreenPreview 同一规则的 SQL 条件（用于统计待补生成的张数、列接口里的预览地址） */
export function previewEligibleSql(alias = 'p'): string {
  const a = alias ? `${alias}.` : ''
  const mimes = PREVIEW_MIME_TYPES.map((m) => `'${m}'`).join(',')
  return `(${a}width * ${a}height > ${PREVIEW_MIN_PIXELS} AND ${a}mimeType IN (${mimes}))`
}

// 还没生成（或没生成完）的预览：先给一个现场生成的地址，请求到它时再生成并跳转到带版本号的文件地址
export const onDemandPreviewUrl = (photoId: string) => `/api/photos/${encodeURIComponent(photoId)}/screen`

/**
 * 各接口给界面的 previewUrl，只在这里定：
 * 已经生成的给文件地址（图库把高像素预览「关闭」后照样用，关闭只表示以后不再生成）；
 * 没生成的，关闭的图库给 null，其余需要预览的给现场生成地址，不需要的给 null
 */
export function photoPreviewUrl(row: PreviewInfo & { id: string; previewUrl?: string | null; scanRoot?: string | null }, mode = getPreviewMode): string | null {
  if (row.previewUrl) return row.previewUrl
  if (mode(row.scanRoot ?? null) === 'off') return null
  return planScreenPreview(row) ? onDemandPreviewUrl(row.id) : null
}

photoPreviewUrl.batch = previewModes

/** 给 SELECT * 查出来的照片补上 previewUrl */
export function withPreviewUrl<T extends { id: string; previewUrl?: string | null; scanRoot?: string | null }>(row: T & PreviewInfo): T {
  return { ...row, previewUrl: photoPreviewUrl(row) }
}

export const screenPreviewPath = (key: string) => resolveWithinBase(PATHS.SCREEN_PREVIEWS_BASE_PATH, key)

// URL 带 ?v=内容版本：内容变化 URL 即变化，可以长期 immutable 缓存（做法同缩略图）
export const screenPreviewUrl = (key: string, version: string) => `/screen/${encodeURIComponent(key)}?v=${version}`

/**
 * 生成预览：缩到长边 edge（不放大），按 EXIF 方向转正，JPEG q85。
 * - 解码 JPEG 时 sharp 自动用 shrink-on-load（按 1/2、1/4、1/8 缩小解码），比整张解码快得多
 * - 保留原图的 ICC 描述文件：不做色彩转换，浏览器显示预览与显示原图的颜色一致
 */
export async function generateScreenPreview(src: string | Buffer, edge: number) {
  const buffer = await sharp(src)
    .rotate()
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .keepIccProfile()
    .jpeg({ quality: PREVIEW_QUALITY })
    .toBuffer()
  const version = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 10)
  return { buffer, version }
}

// 先写临时文件再改名：中途中断（重启、断电）不会留下写了一半的预览
export async function writeScreenPreview(key: string, buffer: Buffer) {
  for (const changed of clearing) changed.add(key)
  if (deleting.has(key)) await deleting.get(key)
  const file = screenPreviewPath(key)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, buffer)
  await fsp.rename(tmp, file)
}

/** 删除预览文件，不存在或失败都忽略；返回是否实际删掉 */
export function removeScreenPreview(key: string | null | undefined): boolean {
  if (!key) return false
  try {
    const file = screenPreviewPath(key)
    if (!fs.existsSync(file)) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

/** 清掉中断时遗留的临时文件 */
export async function removeStaleTempPreviews() {
  try {
    for (const name of await fsp.readdir(PATHS.SCREEN_PREVIEWS_BASE_PATH)) {
      if (name.endsWith('.tmp')) await fsp.rm(screenPreviewPath(name), { force: true })
    }
  } catch {
    // 目录还不存在
  }
}

export type EnsureResult =
  | { status: 'exists' | 'generated'; url: string; bytes: number; ms: number }
  | { status: 'not-needed' | 'missing' | 'cancelled' }
  | { status: 'error'; error: string }

type PhotoPreviewRow = PreviewInfo & {
  id: string
  storageKey: string | null
  scanRoot: string | null
  previewKey: string | null
  previewUrl: string | null
  previewSize: number | null
  previewLastViewedAt: string | null
}

/**
 * 生成任务的排队：同时最多 MAX_CONCURRENT 张在生成（每张约 0.3 秒 CPU，不能一股脑全开）。
 * - 同一张照片同时被要求多次（查看器当前张与预读、后台补生成）只生成一次，几个要求者共用一个任务
 * - 查看器要的（high）优先于后台补生成的（low）；high 之间后来的先做：按住方向键快翻时，最新停下的那张最先出图，
 *   翻过去的不再等
 * - 要求者可以中途放弃（请求断开，signal 中止）：任务轮到时已经没有人要，就跳过不做
 */
const MAX_CONCURRENT = 4

type Job = {
  id: string
  priority: 'high' | 'low'
  force: boolean
  batch: boolean // 只是后台批量补生成 / 重新生成要求的：所属图库不是「预先生成」就不做；有人打开照片要看时会被改成 false
  interest: number // 还在等结果的要求者数；后台补生成算一个，不会放弃
  started: boolean
  promise: Promise<EnsureResult>
  resolve: (r: EnsureResult) => void
}
const jobs = new Map<string, Job>()
const waiting: Job[] = []
let running = 0

function pump() {
  while (running < MAX_CONCURRENT && waiting.length) {
    let i = -1
    for (let k = waiting.length - 1; k >= 0; k--) {
      if (waiting[k].priority === 'high') { i = k; break } // high：后来的先做
    }
    if (i < 0) i = 0 // 只有 low：先来的先做
    const job = waiting.splice(i, 1)[0]
    if (job.interest <= 0) {
      jobs.delete(job.id)
      job.resolve({ status: 'cancelled' })
      continue
    }
    job.started = true
    running++
    doEnsure(job.id, job.force, job.priority === 'high', job.batch)
      .catch((e): EnsureResult => ({ status: 'error', error: (e as Error).message || String(e) }))
      .then((r) => {
        running--
        jobs.delete(job.id)
        job.resolve(r)
        pump()
      })
  }
}

/**
 * 保证这张照片的预览存在：已有就直接返回；需要但没有就现场生成并存下；不需要的返回 not-needed
 * （照片被改成不再需要预览时，顺手清掉旧文件和记录）。生成失败返回 error，不抛出。
 * force 为 true 时即使已有文件也重新生成（图库关闭预览时仍然不生成，force 也越不过）。
 * batch 为 true 表示是后台批量补生成 / 重新生成：只有「预先生成」的图库才做，「查看时生成」的等打开照片时再生成，停用的不生成。
 */
export function ensureScreenPreview(
  photoId: string,
  opts: { priority?: 'high' | 'low'; signal?: AbortSignal; force?: boolean; batch?: boolean } = {},
): Promise<EnsureResult> {
  const priority = opts.priority ?? 'low'
  const force = !!opts.force
  const batch = !!opts.batch
  let job = jobs.get(photoId)
  if (job) {
    if (priority === 'high') job.priority = 'high'
    if (force && !job.started) job.force = true
    if (!batch && !job.started) job.batch = false
  } else {
    let resolve!: (r: EnsureResult) => void
    const promise = new Promise<EnsureResult>((res) => { resolve = res })
    job = { id: photoId, priority, force, batch, interest: 0, started: false, promise, resolve }
    jobs.set(photoId, job)
    waiting.push(job)
  }
  const j = job
  j.interest++
  const signal = opts.signal
  if (signal) {
    const giveUp = () => { j.interest-- }
    if (signal.aborted) giveUp()
    else signal.addEventListener('abort', giveUp, { once: true })
  }
  pump()
  return j.promise
}

// ---------- LRU 访问记录与「查看时生成」缓存上限淘汰 ----------

const VIEW_UPDATE_THROTTLE_MS = 60_000

/** 更新某张照片的预览最近查看时间（距上次记录不足 60 秒时跳过，避免高频写库） */
export function recordPreviewViewedByPhotoId(photoId: string): void {
  try {
    const db = getDB()
    const row = db
      .prepare('SELECT previewLastViewedAt FROM photos WHERE id = ? AND previewKey IS NOT NULL')
      .get(photoId) as { previewLastViewedAt: string | null } | undefined
    if (!row) return
    const now = Date.now()
    if (row.previewLastViewedAt) {
      const prev = Date.parse(row.previewLastViewedAt)
      if (!Number.isNaN(prev) && now - prev < VIEW_UPDATE_THROTTLE_MS) return
    }
    db.prepare('UPDATE photos SET previewLastViewedAt = ? WHERE id = ?').run(new Date(now).toISOString(), photoId)
  } catch {
    // 非关键路径，忽略
  }
}

// 文件名由照片编号生成。按主键定位，再核对这张照片仍引用同一个文件。
function previewOwner(key: string) {
  if (!key.endsWith('.jpg')) return
  return getDB().prepare(`SELECT id, scanRoot, width, height, mimeType, storageKey FROM photos
    WHERE id=? AND previewKey=?`).get(key.slice(0, -4), key) as (PreviewInfo & { id: string; scanRoot: string | null; storageKey: string | null }) | undefined
}

export function missingPreviewUrl(key: string) {
  const row = previewOwner(key)
  // 不取旧 previewUrl，避免把请求重定向回丢失的文件。
  return row?.storageKey ? photoPreviewUrl(row) : null
}

export function recordPreviewViewedByKey(key: string): void {
  try {
    const row = previewOwner(key)
    if (row) recordPreviewViewedByPhotoId(row.id)
  } catch {
    // 非关键路径，忽略
  }
}

/** 预估用：假设这些图库（键为 libraryScopeKey）已经改成对应的方式 */
export type PreviewModeOverrides = ReadonlyMap<string, PreviewMode>

async function listOnDemandPreviewCandidates(overrides?: PreviewModeOverrides) {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, scanRoot, previewKey, previewSize, previewLastViewedAt
       FROM photos
       WHERE previewKey IS NOT NULL`,
    )
    .all() as {
      id: string
      scanRoot: string | null
      previewKey: string
      previewSize: number | null
      previewLastViewedAt: string | null
    }[]

  // 按图库缓存 mode 判定，减少重复读 settings
  const modeCache = new Map<string, boolean>()
  const isOnDemand = (root: string | null) => {
    const k = libraryScopeKey(root)
    let hit = modeCache.get(k)
    if (hit === undefined) {
      hit = (overrides?.get(k) ?? getPreviewMode(root)) === 'on-demand'
      modeCache.set(k, hit)
    }
    return hit
  }

  const candidates: { id: string; previewKey: string; size: number; lastViewed: string }[] = []
  let totalBytes = 0
  // 只有旧记录缺少大小时才读目录，正常查看预览不访问整份文件清单。
  const missing = rows.filter(r => !r.previewSize && isOnDemand(r.scanRoot)).map(r => r.previewKey)
  const sizes = missing.length ? await listDir(PATHS.SCREEN_PREVIEWS_BASE_PATH, true, missing) : undefined
  for (const r of rows) {
    if (!isOnDemand(r.scanRoot ?? null)) continue
    const size = r.previewSize || sizes?.get(foldFile(r.previewKey))?.size || 0
    totalBytes += size
    candidates.push({
      id: r.id,
      previewKey: r.previewKey,
      size,
      lastViewed: r.previewLastViewedAt ?? '',
    })
  }
  return { totalBytes, candidates }
}

/** 当前所有「查看时生成」图库已占用的屏幕预览总字节数（查库，供淘汰逻辑和快照未就绪时兜底） */
export async function getOnDemandPreviewBytes() {
  return (await listOnDemandPreviewCandidates()).totalBytes
}

/** 按硬盘快照汇总所有「按需」图库的高像素预览字节数（展示口径） */
export function sumOnDemandPreviewBytes(snapshot: StorageSnapshot): number {
  let total = 0
  for (const item of snapshot.libraries) {
    if (getPreviewMode(item.root ?? null) === 'on-demand') {
      total += item.screenPreviews.bytes
    }
  }
  return total
}

/** 「按需」高像素预览展示用字节数：优先取硬盘快照，快照未就绪（null）时回退查库 */
export async function getOnDemandPreviewDisplayBytes() {
  const snap = getLibraryStorage().snapshot
  return snap ? sumOnDemandPreviewBytes(snap) : getOnDemandPreviewBytes()
}

/**
 * 清理超出全局缓存上限的「查看时生成」预览：
 * - 只针对当前生成方式为 on-demand 的图库；设为 eager（预先生成）的图库不受上限影响
 * - 按 previewLastViewedAt 从早到晚（NULL 视为最久没看过）淘汰，直到总字节数 ≤ 上限
 */
/** 算出超出缓存上限时要清掉哪些预览（只读）。预估和实际清理共用这一处 */
async function planOnDemandEviction(overrides?: PreviewModeOverrides) {
  const limitBytes = getPreviewCacheLimitBytes()
  const { totalBytes, candidates } = await listOnDemandPreviewCandidates(overrides)
  const victims: typeof candidates = []
  let freedBytes = 0
  if (totalBytes <= limitBytes) return { limitBytes, victims, freedBytes }

  candidates.sort((a, b) => {
    if (a.lastViewed !== b.lastViewed) return a.lastViewed < b.lastViewed ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  for (const c of candidates) {
    if (totalBytes - freedBytes <= limitBytes) break
    victims.push(c)
    freedBytes += c.size
  }
  return { limitBytes, victims, freedBytes }
}

/** 改成给定方式后会清掉多少预览；不改任何设置和文件 */
export async function estimateOnDemandEviction(overrides: PreviewModeOverrides) {
  const { limitBytes, victims, freedBytes } = await planOnDemandEviction(overrides)
  return { evicted: victims.length, freedBytes, limitBytes }
}

// 单图生成和缓存淘汰不发全库通知。下次读取排版索引时校验地址版本。
export let previewUrlRevision = 0
let previewChanged: (() => void) | undefined
export function onPreviewChange(listener: () => void) { previewChanged = listener }
export function notePreviewChange() {
  previewUrlRevision++
  previewChanged?.()
}

// 清理只管开始时的文件。写入方标记新版本，并等同名文件的删除完成。
const clearing = new Set<Set<string>>()
const deleting = new Map<string, Promise<number | null>>()
type PreviewFile = { id: string; previewKey: string; previewSize?: number | null }

export async function clearPreviews(rows: PreviewFile[]) {
  const changed = new Set<string>()
  clearing.add(changed)
  const db = getDB()
  const clear = db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = NULL, previewLastViewedAt = NULL WHERE id = ? AND previewKey = ?')
  let deletedFiles = 0, freedBytes = 0, cleared = 0, clearedBytes = 0
  try {
    await batches(rows, async part => {
      const old = db.transaction(() => part.filter(r => !changed.has(r.previewKey) &&
        !jobs.has(r.id) && clear.run(r.id, r.previewKey).changes))()
      if (old.length) notePreviewChange()
      await Promise.all(old.map(async r => {
        cleared++
        clearedBytes += r.previewSize ?? 0
        const key = r.previewKey
        let file: string
        try { file = screenPreviewPath(key) } catch { return }
        const removal = unlinkCache(file, r.previewSize || undefined)
        deleting.set(key, removal)
        try {
          const size = await removal
          if (size !== null) { deletedFiles++; freedBytes += size }
        } finally { deleting.delete(key) }
      }))
    })
  } finally { clearing.delete(changed) }
  return { deletedFiles, freedBytes, cleared, clearedBytes }
}

export async function evictOnDemandPreviews(): Promise<{ evicted: number; freedBytes: number }> {
  const revision = previewUrlRevision
  const { victims } = await planOnDemandEviction()
  if (revision !== previewUrlRevision) return evictOnDemandPreviews()
  if (!victims.length) return { evicted: 0, freedBytes: 0 }
  const result = await clearPreviews(victims.map(c => ({ ...c, previewSize: c.size })))
  invalidateLibraryStorage()
  return { evicted: result.cleared, freedBytes: result.clearedBytes }
}

async function doEnsure(photoId: string, force = false, markViewed = false, batch = false): Promise<EnsureResult> {
  const db = getDB()
  const row = db
    .prepare('SELECT id, storageKey, scanRoot, width, height, mimeType, previewKey, previewUrl, previewSize, previewLastViewedAt FROM photos WHERE id = ?')
    .get(photoId) as PhotoPreviewRow | undefined
  if (!row) return { status: 'missing' }

  // 批量补生成 / 重新生成只管「预先生成」的图库：查看时生成的等打开照片时再生成，停用的永远不生成
  if (batch && getPreviewMode(row.scanRoot ?? null) !== 'eager') {
    return { status: 'not-needed' }
  }

  const plan = planScreenPreview(row)
  if (!plan || !row.storageKey) {
    if (row.previewKey) {
      removeScreenPreview(row.previewKey)
      db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = NULL, previewLastViewedAt = NULL WHERE id = ?').run(photoId)
      notePreviewChange()
    }
    return { status: 'not-needed' }
  }

  const key = screenPreviewFileName(photoId)
  if (!force && row.previewKey === key && row.previewUrl) {
    try {
      const st = await fsp.stat(screenPreviewPath(key))
      if (markViewed) recordPreviewViewedByPhotoId(photoId)
      return { status: 'exists', url: row.previewUrl, bytes: st.size, ms: 0 }
    } catch {
      // 文件被删了，往下重新生成
    }
  }

  // 关闭预览的图库永远不生成，force（重新生成）也不例外；已有的文件在上面照常给出
  if (getPreviewMode(row.scanRoot ?? null) === 'off') {
    return { status: 'not-needed' }
  }

  const t0 = performance.now()
  try {
    const { buffer, version } = await generateScreenPreview(await imageSource(row.storageKey), plan.edge)
    await writeScreenPreview(key, buffer)
    const url = screenPreviewUrl(key, version)
    const viewedAt = markViewed ? new Date().toISOString() : (force ? null : row.previewLastViewedAt)
    db.prepare('UPDATE photos SET previewKey = ?, previewUrl = ?, previewSize = ?, previewLastViewedAt = ? WHERE id = ?').run(
      key,
      url,
      buffer.length,
      viewedAt,
      photoId,
    )
    if (row.previewUrl !== url) notePreviewChange()
    // 「查看时生成」模式下生成了新预览：检查是否超出全局缓存上限
    if (getPreviewMode(row.scanRoot ?? null) === 'on-demand') {
      await evictOnDemandPreviews()
    }
    // 通知硬盘快照重算（内部合并，最多每 5 秒触发一次）
    scheduleLibraryStorageRefresh()
    return { status: 'generated', url, bytes: buffer.length, ms: performance.now() - t0 }
  } catch (e) {
    return { status: 'error', error: (e as Error).message || String(e) }
  }
}
