import { promises as fsp } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { PATHS, IMAGE } from '../config'
import { buildEditSignals, buildExif, buildSequenceSignals, extractExifData, detectMimeType, type NeededExif } from './exif'
import { isUnrelatedFile } from '../utils/rawFile'
import { pickStamp } from './pickWindows'
import { applyPickMoves, planPickMoves, pickScanFilter } from './picks'
import { liveGroups, liveStateOf, sameLiveState, type LiveGroup, type LiveState } from './livePhotos'
import { displaySize, isRawPath, listRawPictures, pairRawFiles, RAW_MIME, rawPlaceholder, type RawPicture } from './raw'
import { readCaptureTime } from './captureTime'
import { refreshCaptureTime } from './captureTimeUpgrade'
import { createHeicPreview } from './heic'
import { fitsThumbnail, readEmbeddedPreview } from './embeddedPreview'
import { generateThumbnail } from './thumbnail'
import { generateScreenPreview, planScreenPreview, removeScreenPreview, screenPreviewUrl, writeScreenPreview } from './screenPreview'
import { dropPhotoFaces, mergePhotoMarks } from './people'
import { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } from '../utils/cacheNames'
import { getDisabledFeatures, getHeicDecodes, getPreviewMode, setLastScanAt, type DisabledFeaturesMap, type PreviewMode } from './librarySettings'
import { resolveScanRoot } from './libraryRoot'
import { getDB } from '../db'
import { createLimiter, mapInOrder, type Limiter } from '../utils/concurrency'
import { resolveWithinBase } from '../utils/folderPath'
import { pickOuterRoot } from '../utils/scanRoot'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { markMatchingPending, matchingPending, matchingToken, settleMatching } from './scanMatching'
import { assignPlaceGroups, resolvePhotos } from './places'
import { mergeRawTags } from './tags'
import { applyDeletedMarks, deletedPhotoOf, filesOf, finishRestores, isDeletedPhotoId, keepDeletedPhoto, moveTrashPaths, purgeDeletedPhotos, stampOf, type FileStamp } from './deletedPhotos'
import { classifyScanError, recordScanErrors, type ScanErrorReason } from './scanErrors'
import sharp from 'sharp'
import { performance } from 'node:perf_hooks';

// 没有指定扫描线程数时用的值（命令行脚本）
const DEFAULT_THREADS = 8

import { normalizeKey } from '../utils/keys'
import { broadcastEvent } from './websocket'
export { normalizeKey }
const IMG_HEIC = 'image/heic'

/**
 * 新照片的 id：sha1(路径)。
 * 照片 id 在入库后不再随路径变化（重新指定图库位置只改路径、不改 id），
 * 所以旧路径的 sha1 可能还被已搬走的照片占着（之后又有别的照片放进旧路径）；撞上时加序号换一个，id 不能重复。
 * 刚删除、还在保留期的照片也占着自己的 id：同一路径放进来的另一张照片不能接手它的相册记录。
 */
export function newPhotoId(storageKey: string): string {
  const db = getDB()
  const taken = db.prepare('SELECT 1 FROM photos WHERE id = ?')
  let id = crypto.createHash('sha1').update(storageKey).digest('hex')
  for (let n = 1; taken.get(id) || isDeletedPhotoId(id); n++) {
    id = crypto.createHash('sha1').update(`${storageKey}\n${n}`).digest('hex')
  }
  return id
}

export const safeJoin = (base: string, key: string) => resolveWithinBase(base, key)

/** SQLite LIKE 转义（配合 ESCAPE '\'）：先转义 \，再转义 % 和 _ */
export function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

/** 规范化目录路径的边界前缀（末尾保证单个 /，盘符根 C:/ 不会变成 C://） */
export function dirPrefix(normDir: string): string {
  return normDir.endsWith('/') ? normDir : `${normDir}/`
}

/** 判断规范化后的路径是否落在指定目录之下（精确匹配、按目录边界） */
export function isUnderDir(normPath: string, normDir: string): boolean {
  const prefix = dirPrefix(normDir)
  return normPath.startsWith(prefix) && normPath.length > prefix.length
}

/** 判断路径是否落在任意一个目录之下 */
function isInsideAnyDir(normPath: string, dirs: Iterable<string>): boolean {
  for (const dir of dirs) {
    if (isUnderDir(normPath, dir)) return true
  }
  return false
}

/** 检查扫描根目录当前是否仍可访问且为目录 */
function isScanRootAccessible(baseAbs: string): boolean {
  try {
    return fs.statSync(baseAbs).isDirectory()
  } catch {
    return false
  }
}

export type FileCheckStatus = 'exists' | 'deleted' | 'unreadable'

/** 检查单个照片文件状态：只有 ENOENT / ENOTDIR 算已删除，其余错误一律算读不到 */
export function checkPhotoFileStatus(fsPath: string): FileCheckStatus {
  try {
    fs.statSync(fsPath)
    return 'exists'
  } catch (error: any) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return 'deleted'
    }
    return 'unreadable'
  }
}

type CleanupRow = {
  id: string
  storageKey: string
  fileSize: number | null
  lastModified: string | null
  mimeType: string | null
  originalUrl: string | null
  scanRoot: string | null
  thumbnailKey: string | null
  miniThumbnailKey: string | null
  previewKey: string | null
  rawKey: string | null
  livePhotoVideoKey: string | null
}

/** 按目录边界查询指定目录下的所有照片记录（LIKE 先做粗筛，精确边界由 isUnderDir 复核） */
function queryPhotosUnderDir(baseNorm: string): CleanupRow[] {
  const db = getDB()
  const likePattern = `${escapeLike(dirPrefix(baseNorm))}%`
  return db
    .prepare(
      "SELECT id, storageKey, fileSize, lastModified, mimeType, originalUrl, scanRoot, thumbnailKey, miniThumbnailKey, previewKey, rawKey, livePhotoVideoKey FROM photos INDEXED BY idx_photos_storageKey WHERE storageKey LIKE ? ESCAPE '\\'",
    )
    .all(likePattern) as CleanupRow[]
}

/**
 * 从候选记录里找出确认已在硬盘删除的照片记录：
 * - 精确复核前缀与目录边界（SQLite LIKE 默认忽略 ASCII 大小写）
 * - 落在 unreadableDirs 之下的记录跳过
 * - 单文件 stat 报非 ENOENT/ENOTDIR 错误时只跳过该文件并打日志，不记入 unreadableDirs
 */
async function filterDeletedPhotos(
  rows: CleanupRow[],
  baseNorm: string,
  unreadableDirs: Set<string>,
  label: string,
): Promise<CleanupRow[]> {
  console.log(`[Scan] ${label}: Found ${rows.length} records to check`)

  const deleted: CleanupRow[] = []
  let started = performance.now()
  for (const r of rows) {
    if (performance.now() - started > 12) {
      await nextTurn()
      started = performance.now()
    }
    const absKey = normalizeKey(r.storageKey)
    if (!isUnderDir(absKey, baseNorm)) continue
    if (isInsideAnyDir(absKey, unreadableDirs)) continue

    const fsPath = path.normalize(absKey)
    const status = checkPhotoFileStatus(fsPath)
    if (status === 'deleted') {
      deleted.push(r)
    } else if (status === 'unreadable') {
      console.warn(`[Scan] ${label} skipped unreadable file: ${fsPath}`)
    }
  }
  return deleted
}

/**
 * 找出扫描根目录内确认已在硬盘删除的照片记录：
 * - LIKE 使用带目录边界的前缀与 ESCAPE '\'
 * - 落在 unreadableDirs 之下的记录跳过
 * - 单文件 stat 报非 ENOENT/ENOTDIR 错误时只跳过该文件并打日志，不记入 unreadableDirs
 * - JPEG 没了、同名 RAW 还在但这次读取出错的（failedRaws）留着，等下次能读时再改用 RAW
 */
async function findDeletedPhotos(baseAbs: string, unreadableDirs: Set<string>, failedRaws: Set<string>): Promise<CleanupRow[]> {
  const baseNorm = normalizeKey(baseAbs)
  const rows = queryPhotosUnderDir(baseNorm).filter((r) => !r.rawKey || !failedRaws.has(r.rawKey))
  return filterDeletedPhotos(rows, baseNorm, unreadableDirs, 'Cleanup')
}

/**
 * 同名 JPEG 和 RAW 原来各有一条记录（如分别放在两个文件夹，后来挪到一起）时合成一条：
 * 留 JPEG 的 id，RAW 那条的相册、相册封面、图库封面、移动记录、成片标记、星级、标签、手动地名、手动填的地点和确认过的人物并过来；两条都有时以 JPEG 的为准，标签两边的都留
 */
function mergeRawRecord(jpegId: string, rawId: string): void {
  const db = getDB()
  const raw = db.prepare('SELECT portfolioPick, rating, userTags, placeOverride, placeNameMode, placeGroupId, thumbnailKey, miniThumbnailKey, previewKey FROM photos WHERE id = ?').get(rawId) as
    { portfolioPick: number | null; rating: number | null; userTags: string | null; placeOverride: string | null; placeNameMode: string | null; placeGroupId: number | null; thumbnailKey: string | null; miniThumbnailKey: string | null; previewKey: string | null }
  db.transaction(() => {
    markMatchingPending()
    // 手动填的地点（坐标、名字、城市）是一起的，不逐列拼；JPEG 已有手动坐标时优先，单张改名独立保留
    db.prepare(`UPDATE photos SET (manualLat, manualLng, manualName, manualCity, manualCountry, gpsArea) =
      (SELECT manualLat, manualLng, manualName, manualCity, manualCountry, gpsArea FROM photos WHERE id = ?)
      WHERE id = ? AND manualLat IS NULL AND manualName IS NULL`).run(rawId, jpegId)
    db.prepare(`UPDATE photos SET portfolioPick = COALESCE(portfolioPick, ?), rating = COALESCE(rating, ?),
      placeOverride = CASE WHEN placeNameMode IS NULL THEN COALESCE(placeOverride, ?) ELSE placeOverride END,
      placeNameMode = CASE WHEN placeOverride IS NULL AND placeGroupId = ? THEN COALESCE(placeNameMode, ?) ELSE placeNameMode END
      WHERE id = ?`).run(raw.portfolioPick, raw.rating, raw.placeOverride, raw.placeGroupId, raw.placeNameMode, jpegId)
    mergeRawTags(jpegId, raw.userTags)
    db.prepare('UPDATE OR IGNORE album_photos SET photoId = ? WHERE photoId = ?').run(jpegId, rawId)
    db.prepare('DELETE FROM album_photos WHERE photoId = ?').run(rawId)
    db.prepare('UPDATE album_moves SET photoId = ? WHERE photoId = ?').run(jpegId, rawId)
    db.prepare('UPDATE albums SET coverPhotoId = ? WHERE coverPhotoId = ?').run(jpegId, rawId)
    // 图库封面：一张照片只占一格，JPEG 自己选过时用它的，RAW 那格随外键清掉
    db.prepare('UPDATE auto_covers SET photoId = ? WHERE photoId = ?').run(jpegId, rawId)
    db.prepare('UPDATE library_covers SET photoId = ? WHERE photoId = ? AND NOT EXISTS (SELECT 1 FROM library_covers WHERE photoId = ?)').run(jpegId, rawId, jpegId)
    // 垃圾桶里的选择不并过来：放进去的是 RAW 那一条，不能让 JPG 跟着被删
    db.prepare('DELETE FROM trash WHERE photoId = ?').run(rawId)
    // 忽略的照片对也不并：当时对照的是 RAW 文件，和 JPG 不是同一份内容
    db.prepare('DELETE FROM compare_ignored WHERE ? IN (photoA, photoB)').run(rawId)
    // 保留 RAW 的订正供复核，若同一位置已订正则沿用 JPEG 的记录。
    db.prepare('UPDATE OR IGNORE ocr_corrections SET photoId = ? WHERE photoId = ?').run(jpegId, rawId)
    db.prepare('DELETE FROM ocr_corrections WHERE photoId = ?').run(rawId)
    mergePhotoMarks(jpegId, rawId)
    db.prepare('UPDATE OR IGNORE scene_exclusions SET photoId = ? WHERE photoId = ?').run(jpegId, rawId)
    db.prepare('DELETE FROM scene_exclusions WHERE photoId = ?').run(rawId)
    db.prepare('DELETE FROM photos WHERE id = ?').run(rawId)
  })()
  for (const [dir, key] of [
    [PATHS.THUMBS_BASE_PATH, raw.thumbnailKey],
    [PATHS.MINI_THUMBS_BASE_PATH, raw.miniThumbnailKey],
    [PATHS.SCREEN_PREVIEWS_BASE_PATH, raw.previewKey],
  ] as const) {
    if (!key) continue
    // 事务已提交。单个缓存删不掉仍要处理其余缓存，并通知各窗口撤下旧编号。
    try {
      fs.rmSync(safeJoin(dir, key), { force: true })
    } catch (e) {
      console.warn('[Scan] RAW cache cleanup failed', rawId, key, (e as NodeJS.ErrnoException).code)
    }
  }
}

function movePairKey(fileName: string, fileSize: number, lastModified: string): string {
  return `${fileName}\0${fileSize}\0${lastModified}`
}

/**
 * 在第一遍收集后、第二遍处理前检测图库内挪动位置的照片：
 * - 配对键：文件名（区分大小写）+ 文件大小 + 修改时间（stat.mtime.toISOString()）
 * - 严格一对一：同一键在消失侧与新出现侧均恰好 1 个才配对
 * - 实况照片的视频不参与识别，确实跟着照片搬走了才改路径，还算不算一对由第二遍核对
 * - 同名 RAW 不参与识别，跟着新位置重新配对（rawPairs）；只有 RAW 的照片与普通照片一样识别
 * - 全部更新放在同一个事务中；任何一条失败整体回滚，按未配对继续扫描
 */
async function detectAndApplyMoves(
  baseAbs: string,
  allFiles: string[],
  scanRoot: string,
  unreadableDirs: Set<string>,
  rawPairs: Map<string, string>,
  pickMoves: Awaited<ReturnType<typeof planPickMoves>>,
  skipped: Set<string>,
): Promise<{ moved: number; movedFiles: string[] }> {
  const noPairs = () => {
    if (pickMoves.links.length) {
      const saved = getDB().transaction(() => applyPickMoves(pickMoves, new Map()))()
      for (const file of saved) skipped.add(file)
    }
    return { moved: 0, movedFiles: [] }
  }
  const photoFiles: { file: string; storageKey: string }[] = []
  for (const file of allFiles) {
    const storageKey = normalizeKey(file)
    if (IMAGE.ALLOWED_EXT.test(storageKey)) photoFiles.push({ file, storageKey })
  }
  if (photoFiles.length === 0) return noPairs()

  const baseNorm = normalizeKey(baseAbs)
  const rows = queryPhotosUnderDir(baseNorm)
  const existingKeys = new Set(rows.map((r) => normalizeKey(r.storageKey)))
  const addedCandidates = photoFiles.filter((p) => !existingKeys.has(p.storageKey))
  if (addedCandidates.length === 0) return noPairs()

  // 仅对库里没有 storageKey 的新照片文件补做 stat；单文件 stat 失败不参与配对，第二遍照常处理
  const addedByKey = new Map<string, { file: string; storageKey: string }[]>()
  for (const cand of addedCandidates) {
    let stat: fs.Stats
    try {
      stat = await fsp.stat(cand.file)
    } catch {
      continue
    }
    const key = movePairKey(path.basename(cand.file), stat.size, stat.mtime.toISOString())
    const list = addedByKey.get(key)
    if (list) list.push(cand)
    else addedByKey.set(key, [cand])
  }
  if (addedByKey.size === 0) return noPairs()

  const goneRows = await filterDeletedPhotos(rows, baseNorm, unreadableDirs, 'Move detection')
  if (goneRows.length === 0) return noPairs()

  const goneByKey = new Map<string, CleanupRow[]>()
  for (const r of goneRows) {
    if (typeof r.fileSize !== 'number' || !r.lastModified) continue
    const key = movePairKey(path.basename(r.storageKey), r.fileSize, r.lastModified)
    const list = goneByKey.get(key)
    if (list) list.push(r)
    else goneByKey.set(key, [r])
  }

  const pairs: { row: CleanupRow; file: string; storageKey: string }[] = []
  const needsPeer: typeof pairs = []
  for (const [key, goneList] of goneByKey) {
    if (goneList.length !== 1) continue
    const addedList = addedByKey.get(key)
    if (!addedList || addedList.length !== 1) continue
    const source = pickMoves.sources.get(goneList[0].storageKey)
    if (source !== undefined && source !== addedList[0].storageKey) continue
    const list = pickMoves.needPeer.has(goneList[0].storageKey) ? needsPeer : pairs
    list.push({ row: goneList[0], ...addedList[0] })
  }
  if (needsPeer.length) {
    // 两端都须是一对一的普通移动。不能由两个失去目录依据的文件互相作证。
    const route = (p: typeof pairs[number]) => path.dirname(p.row.storageKey) + '\0' + path.dirname(p.storageKey)
    const wanted = new Set(needsPeer.map(route)), confirmed = new Set<string>()
    const stamp = getDB().prepare('SELECT mainStamp FROM pick_sources WHERE photoId=?').pluck()
    for (const p of pairs) {
      const key = route(p)
      if (!wanted.has(key) || confirmed.has(key) || pickMoves.sources.has(p.row.storageKey)) continue
      const stat = await fsp.stat(p.file, { bigint: true }).catch(() => null)
      if (stat?.nlink === 1n && pickStamp(stat) === stamp.get(p.row.id)) confirmed.add(key)
    }
    for (const p of needsPeer) if (confirmed.has(route(p))) pairs.push(p)
  }
  if (pairs.length === 0) return noPairs()

  const db = getDB()
  try {
    const updateMoved = db.prepare(`UPDATE photos SET
      storageKey = @storageKey,
      originalUrl = @originalUrl,
      scanRoot = @scanRoot,
      rawKey = @rawKey,
      livePhotoVideoKey = @video
      WHERE id = @id`)
    const present = new Set(allFiles.map((f) => normalizeKey(f)))
    const movedVideo = (row: CleanupRow, storageKey: string) => {
      const old = row.livePhotoVideoKey
      const next = old && normalizeKey(path.join(path.dirname(storageKey), path.basename(old)))
      return next && present.has(next) && checkPhotoFileStatus(path.normalize(old)) === 'deleted' ? next : old
    }
    const saved = db.transaction(() => {
      markMatchingPending()
      for (const { row, storageKey } of pairs) {
        const originalUrl = row.originalUrl?.startsWith('/preview/')
          ? row.originalUrl
          : `/local-image/${encodeURIComponent(storageKey)}`
        const nextScanRoot = pickOuterRoot(row.scanRoot, scanRoot)
        updateMoved.run({ id: row.id, storageKey, originalUrl, scanRoot: nextScanRoot, rawKey: rawPairs.get(storageKey) ?? null, video: movedVideo(row, storageKey) })
      }
      const moves = new Map(pairs.map((p) => [p.row.id, p]))
      moveTrashPaths((id, file, retained) => {
        const match = moves.get(id)
        if (!match) return null
        const { row, storageKey } = match
        if (file === row.storageKey) return storageKey
        if (file === row.livePhotoVideoKey) return movedVideo(row, storageKey)
        // 已删的另一份文件跟随同一张照片换目录。新配上的 RAW 不能继承旧文件的删除授权。
        if (path.dirname(file) !== path.dirname(row.storageKey)) return null
        const next = normalizeKey(path.join(path.dirname(storageKey), path.basename(file)))
        if (retained) return next
        if (file !== row.rawKey || next !== rawPairs.get(storageKey)) return null
        return checkPhotoFileStatus(path.normalize(file)) === 'deleted' ? next : null
      })
      return applyPickMoves(pickMoves, new Map(pairs.map(({ row, storageKey }) =>
        [row.id, { main: storageKey, raw: rawPairs.get(storageKey) }])))
    })()
    for (const file of saved) skipped.add(file)
    const movedFiles = pairs.map((p) => path.basename(p.file))
    console.log(`[Scan] Move detection: ${pairs.length} photo(s) matched and updated`)
    return { moved: pairs.length, movedFiles }
  } catch (e) {
    console.error('[Scan] Move detection transaction failed, rolling back and continuing without pairing:', e)
    return { moved: 0, movedFiles: [] }
  }
}

// AppleDouble 文件头（00 05 16 07）
const APPLE_DOUBLE_MAGIC = Buffer.from([0x00, 0x05, 0x16, 0x07])

/**
 * 苹果电脑往别的文件系统拷贝时生成的附属文件（`._原文件名`），不是照片。
 * 旁边有同名原文件的直接算，不打开：重新扫描大图库时，逐个打开它们比检查照片还慢。
 * 旁边没有的再看文件头，免得漏掉真以 `._` 开头的照片；读不出文件头的按普通文件处理（照常报错，不静默跳过）。
 * siblings：同一文件夹里的文件名
 */
async function isAppleDouble(file: string, siblings: Set<string>): Promise<boolean> {
  const name = path.basename(file)
  if (!name.startsWith('._')) return false
  if (siblings.has(name.slice(2))) return true
  try {
    const handle = await fsp.open(file, 'r')
    try {
      const head = Buffer.alloc(APPLE_DOUBLE_MAGIC.length)
      const { bytesRead } = await handle.read(head, 0, head.length, 0)
      return bytesRead === head.length && head.equals(APPLE_DOUBLE_MAGIC)
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
}

/** 列出目录下（含子目录）的所有文件，不含 AppleDouble 附属文件和后缀碰巧与 RAW 相同的无关文件：扫描的总数、挪动识别、入库都以这份清单为准 */
async function* walk(dir: string, unreadableDirs: Set<string>): AsyncGenerator<string> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    const names = new Set(entries.filter((e) => !e.isDirectory()).map((e) => e.name))
    for (const e of entries) {
      const full = path.join(dir, e.name)
      try {
        if (e.isDirectory()) {
          yield* walk(full, unreadableDirs)
        } else if (!(await isAppleDouble(full, names)) && !(await isUnrelatedFile(full))) {
          yield full
        }
      } catch (error: any) {
        // 跳過無法訪問的子目錄，繼續處理其他文件
        console.warn(`無法訪問 ${full}:`, error.message)
        unreadableDirs.add(normalizeKey(path.resolve(full)))
        continue
      }
    }
  } catch (error: any) {
    // 如果無法讀取目錄，記錄錯誤但不中斷整個掃描
    console.error(`無法讀取目錄 ${dir}:`, error.message)
    unreadableDirs.add(normalizeKey(path.resolve(dir)))
    // 生成器結束，不會yield任何內容
  }
}

export type ScanResult = {
  added: number
  updated: number
  moved: number
  skippedFiles: number
  existingPhotos: number
  errors: number
  cleaned: number // 清掉的缩略图文件数
  removed: number // 删除的照片记录数，缩略图已缺失时也计入
  // 扫描时读不到的文件夹（去重、正斜杠）
  unreadableDirs: string[]
  // 清理前扫描根目录不可访问而整次跳过清理
  cleanupSkipped: boolean
  // 被取消而提前结束（已处理的照片都已完整入库）
  cancelled?: boolean
  // 新增: 详细文件记录
  fileDetails?: {
    added: string[]
    updated: string[]
    moved: string[]
    existingPhotos: string[]
    skippedFiles: string[]
    errors: string[]
    cleaned: string[]
  }
}

/**
 * 进度回调函数类型
 */
export type ProgressCallback = (data: {
  processed: number
  total: number
  currentFile?: string
  stage: 'scanning' | 'complete' | 'error'
}) => void

/**
 * 单个文件处理结果
 */
interface ProcessFileResult {
  stamps?: [string, string | null]
  file: string
  fileName: string
  id?: string
  status: 'skipped' | 'existing' | 'added' | 'updated' | 'error'
  photoData?: any
  thumbnailBuffer?: Buffer
  thumbPath?: string
  miniThumbnailBuffer?: Buffer
  miniThumbPath?: string
  // 屏幕尺寸预览（只有需要预览的大图才有）
  previewBuffer?: Buffer
  previewKey?: string
  // on-demand 模式下跳过生成，但照片仍满足门槛时保留已有预览
  keepOldPreview?: boolean
  // 文件没变，但这次补读到了拍摄时间
  timeRefreshed?: boolean
  // 这张照片原来留下的预览文件名：新记录没有预览时要把它清掉
  oldPreviewKey?: string | null
  // 文件没变的照片，同名 RAW 有变化时的新值
  rawKeyChange?: string | null
  // 文件没变的照片，实况视频的配对或核对记录有变化时的新值
  liveChange?: LiveState
  // 配对的 JPEG 读不了时，额外把 RAW 单独入库的结果（不计入进度）
  extra?: boolean
  error?: string
  errorReason?: ScanErrorReason
}

type ExistingRow = {
  id: string, storageKey: string, fileSize: number, lastModified: string, thumbnailKey?: string, mimeType?: string | null, scanRoot?: string | null,
  previewKey?: string | null, previewUrl?: string | null, previewSize?: number | null, previewLastViewedAt?: string | null, timePending?: number | null, rawKey?: string | null
} & LiveState

/**
 * 找这个文件已有的记录。先按路径找（图库「重新指定位置」后照片 id 不再等于 sha1(新路径)，不能靠 id 反查）；
 * 没有时再看是不是同一张照片换了文件（switched）：只有 RAW 的补上了 JPEG，或 JPEG 删了只剩 RAW，沿用原来的 id。
 * held：JPEG 这次读不到、但没有确认被删，RAW 仍算它的，先不动
 */
function findExisting(storageKey: string, pairedRaw: string | null): { row?: ExistingRow; switched?: boolean; held?: boolean } {
  const select = (column: 'storageKey' | 'rawKey', key: string) =>
    getDB().prepare(`SELECT id, storageKey, fileSize, lastModified, thumbnailKey, mimeType, scanRoot, previewKey, previewUrl, previewSize, previewLastViewedAt, timePending, rawKey, isLivePhoto, livePhotoVideoKey, liveCheck FROM photos WHERE ${column} = ?`).all(key) as ExistingRow[]
  const [own] = select('storageKey', storageKey)
  if (own) return { row: own }
  const raw = pairedRaw ?? (isRawPath(storageKey) ? storageKey : null)
  if (!raw) return {}
  const [rawOnly] = pairedRaw ? select('storageKey', pairedRaw) : []
  if (rawOnly) return { row: rawOnly, switched: true }
  const linked = select('rawKey', raw).map((row) => ({ row, status: checkPhotoFileStatus(path.normalize(row.storageKey)) }))
  const orphan = linked.find((x) => x.status === 'deleted')
  if (orphan) return { row: orphan.row, switched: true }
  return { held: !pairedRaw && linked.some((x) => x.status === 'unreadable') }
}

/** 照片这次应记的同名 RAW：这次没有配到时，只有确认原来的 RAW 不在旁边了才清掉，读不到的保留 */
function nextRawKey(pairedRaw: string | null, old: string | null | undefined, listed: Set<string>): string | null {
  if (pairedRaw || !old) return pairedRaw
  return isUnreadable(old, listed) ? old : null
}

/** 这次没有列出来，但也不能确认已经没了 */
const isUnreadable = (file: string, listed: Set<string>) => !listed.has(file) && checkPhotoFileStatus(path.normalize(file)) === 'unreadable'

/** RAW 的小图只用于加速。读取或解析图头失败时，仍可用最大画面。 */
async function readSmallRawPreview(small: RawPicture) {
  try {
    const jpeg = await small.read()
    return { jpeg, metadata: await sharp(jpeg).metadata() }
  } catch {
    return null
  }
}

/**
 * 读照片信息和做缩略图用的小图。
 * - view：RAW 的画面（最大的自带预览图，没有时用占位图），宽高已按方向转正；普通照片为 null
 * - small：相机自带的小预览图，做缩略图时代替整张原图；没有合适的为 null
 */
async function readPhotoSource(file: string, gates: ScanGates) {
  if (!isRawPath(file)) {
    const info = await extractExifData(file)
    const small = await readEmbeddedPreview(file, info)
    return { ...info, small, view: null, noPreview: false }
  }
  const { tags, photo, best, smaller } = await listRawPictures(file)
  const placeholder = best ? null : await rawPlaceholder(photo)
  const view: RawPicture = best ?? { width: placeholder!.width, height: placeholder!.height, read: async () => placeholder!.jpeg }
  const small = best && smaller.find((p) => fitsThumbnail(p, best))
  const preview = small ? await readSmallRawPreview(small) : null
  const metadata = preview?.metadata ?? (await sharp(await gates.read(() => view.read())).metadata())
  // exif 里的宽高与普通照片一样，是没有转正的相机尺寸
  const size = photo && displaySize(photo, tags.Orientation)
  const exif: NeededExif = { ...buildExif(tags, metadata), ImageWidth: size?.width, ImageHeight: size?.height }
  return { exif, metadata, editSignals: buildEditSignals(tags), sequenceSignals: buildSequenceSignals(tags), tags, small: preview?.jpeg ?? null, view, noPreview: !best }
}

/** 扫描时各种费资源的步骤各自排队，张数上限不同 */
interface ScanGates {
  /** 整张读原图：一次只读一张。机械硬盘上几张一起读会互相打断，反而更慢；读进内存后各自解码，互不等待 */
  read: Limiter
  /** 解码 HEIC */
  heic: Limiter
  /** 预先生成高像素预览 */
  preview: Limiter
}

/** 扫描时最多同时生成几张高像素预览：每张要在内存里放一份几千万像素的画面，再多内存涨得多、速度不再提高 */
const MAX_PREVIEW_JOBS = 8

/** 扫描时已经是几张照片同时处理，每张照片少用几个图像处理线程，合起来不超过原来的总数；更省内存，也更快 */
async function* shareImageThreads<T>(workers: number, results: AsyncGenerator<T>): AsyncGenerator<T> {
  const total = sharp.concurrency()
  sharp.concurrency(Math.max(1, Math.ceil(total / Math.max(1, workers))))
  try {
    yield* results
  } finally {
    sharp.concurrency(total)
  }
}

function scanGates(threads: number): ScanGates {
  return {
    read: createLimiter(1),
    heic: createLimiter(getHeicDecodes(threads)),
    preview: createLimiter(MAX_PREVIEW_JOBS),
  }
}

/** 处理单个照片文件 */
async function processPhotoFile(file: string, base: string, previewMode: PreviewMode, disabled: DisabledFeaturesMap, pairs: Map<string, string>, listed: Set<string>, gates: ScanGates, claimed: Set<string>, live: Map<string, LiveGroup>): Promise<ProcessFileResult> {
  // 储存时间记录字典，用于记录每个阶段处理时间
  const timers: Record<string, number> = {};
  const start = performance.now();
  const absPath = normalizeKey(file)
  const fileName = path.basename(file)

  // 检查文件扩展名
  if (!IMAGE.ALLOWED_EXT.test(absPath)) {
    return { file, fileName, status: 'skipped' }
  }

  try {
    // 读取文件状态
    const stat = await fsp.stat(file, { bigint: true })
    // 普通 stat 的 Date 按秒和纳秒之和四舍五入，BigIntStats.mtime 却会截断。
    // 与原扫描、搬移及回收站校验保持一致。选片另用未经舍入的文件时间。
    const ns = stat.mtimeNs
    const mtime = new Date(Math.round(Number(ns / 1000000000n) * 1000 + Number(ns % 1000000000n) / 1e6))

    // 存储键使用完整路径，确保跨磁盘唯一性
    const storageKey = absPath

    const pairedRaw = pairs.get(storageKey) ?? null
    const { row: existing, switched, held } = findExisting(storageKey, pairedRaw)
    if (held) return { file, fileName, status: 'existing' }
    const rawKey = nextRawKey(pairedRaw, existing?.rawKey, listed)
    // 旁边没有同名 MOV、原来也没有配过的，不多做任何读取
    const liveOf = (contentId?: string | null) => liveStateOf(storageKey, live.get(storageKey), existing, (f) => isUnreadable(f, listed), contentId)
    const stamps: ProcessFileResult['stamps'] = [pickStamp(stat), pairedRaw
      ? await fsp.stat(pairedRaw, { bigint: true }).then(pickStamp, () => null) : null]
    // 如数据库已存在且文件未变更，且缩略图仍存在 => 跳过
    // 从回收站还原的照片用回原来的 id，相册记录和手动标记才接得上
    const id = existing?.id ?? (await deletedPhotoOf([storageKey, pairedRaw], claimed)) ?? newPhotoId(storageKey)

    // 预计缓存文件名与路径（统一由照片 id 推出）
    const expectedThumbName = thumbFileName(id)
    const expectedMiniThumbName = miniThumbFileName(id)
    const expectedPreviewName = heicPreviewFileName(id)
    const expectedPreviewAbs = path.join(PATHS.PREVIEWS_BASE_PATH, expectedPreviewName)
    const expectedThumbAbs = path.join(PATHS.THUMBS_BASE_PATH, expectedThumbName)

    const sameMeta = existing && !switched && existing.fileSize === Number(stat.size) && existing.lastModified === mtime.toISOString()
    const existingThumbName = existing?.thumbnailKey || expectedThumbName
    const hasThumb = fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, existingThumbName))

    // HEIC 还需要预览图存在
    const hasPreview = existing?.mimeType !== IMG_HEIC || fs.existsSync(expectedPreviewAbs)

    if (existing && sameMeta && hasThumb && hasPreview) {
      // 升级时硬盘没连上、还没从原图补读拍摄时间的，这次补上
      const timeRefreshed = !!existing.timePending && !!(await refreshCaptureTime(existing.id, file))
      const now = await liveOf()
      return { file, fileName, id, stamps, status: 'existing', timeRefreshed, liveChange: sameLiveState(now, existing) ? undefined : now, rawKeyChange: rawKey !== (existing.rawKey ?? null) ? rawKey : undefined }
    }

    timers.exifStart = performance.now();
    // 需要处理：直接传文件路径（性能优化）
    const { exif, metadata, editSignals, sequenceSignals, tags, small, view, noPreview } = await readPhotoSource(file, gates)
    timers.exifEnd = performance.now();
    const captureTime = await readCaptureTime(file, tags, mtime)
    // 按真实内容判断类型（扩展名可能是错的）
    const mimeType = view ? RAW_MIME : detectMimeType(metadata) ?? null
    const isHeic = mimeType === IMG_HEIC
    // 以实际解码尺寸为准：EXIF 里的 ExifImageWidth/Height 可能是旧值，
    // 例如在编辑软件里旋转过的照片，像素已转正但标签没更新
    let width = view?.width || metadata.width || exif?.ImageWidth || undefined
    let height = view?.height || metadata.height || exif?.ImageHeight || undefined

    // 处理 EXIF Orientation：如果照片需要旋转90°或270°，交换宽高
    // HEIC 由 libheif 解码，像素已是正向，宽高在下面直接取解码结果；RAW 的画面宽高已经转正
    const orientation = exif?.Orientation || 1
    if (!isHeic && !view && [5, 6, 7, 8].includes(orientation)) {
      [width, height] = [height, width]
    }

    // 生成缩略图（直接传文件路径）
    const thumbName = expectedThumbName
    const thumbAbs = expectedThumbAbs
    timers.thumbStart = performance.now();
    let full: Buffer | undefined
    const readFull = async () => (full ??= await gates.read(() => (view ? view.read() : fsp.readFile(file))))
    let heicPreview: string | undefined
    // 使用原始文件路径，不复制文件
    let originalUrl = `/local-image/${encodeURIComponent(absPath)}`
    // HEIC：停用时跳过自动转换（未转换的 HEIC 无法生成缩略图时保持原记录或按出错处理）
    if (isHeic) {
      if (!disabled.heic) {
        const decoded = await createHeicPreview(file, expectedPreviewAbs, { slot: gates.heic, read: () => gates.read(() => fsp.readFile(file)) })
        width = decoded.width
        height = decoded.height
        heicPreview = expectedPreviewAbs
        originalUrl = `/preview/${encodeURIComponent(expectedPreviewName)}`
      } else if (fs.existsSync(expectedPreviewAbs)) {
        heicPreview = expectedPreviewAbs
        originalUrl = `/preview/${encodeURIComponent(expectedPreviewName)}`
      }
    }
    const aspectRatio = width && height ? width / height : undefined
    // 能读出小图尺寸不代表画面完整。仅相机小图失败时重试，大图和 HEIC 转换图的错误照常上报。
    const thumb = small ? await generateThumbnail(small).catch(() => null) : null
    const { thumbnailBuffer, thumbnailHash, thumbnailVersion, thumbhash, miniThumbnailBuffer, miniThumbnailVersion } =
      thumb ?? (await generateThumbnail(heicPreview ?? (await readFull())))
    const miniThumbAbs = path.join(PATHS.MINI_THUMBS_BASE_PATH, expectedMiniThumbName)
    timers.thumbEnd = performance.now();

    // 屏幕尺寸预览：按图库设置决定扫描时是否预先生成。on-demand / off 模式下扫描时不生成，但保留已有的预览记录（除非不再满足门槛）
    let previewBuffer: Buffer | undefined
    let previewKey: string | undefined
    let previewUrl: string | null = null
    let previewSize: number | null = null
    let keepOldPreview = false
    const plan = isHeic ? null : planScreenPreview({ width, height, mimeType })
    if (plan) {
      if (previewMode === 'on-demand' || previewMode === 'off') {
        // 原图内容变过的旧预览不再保留（关闭预览的图库会一直用已有预览，留着就一直是旧画面）
        if (existing?.previewKey && sameMeta) {
          keepOldPreview = true
          previewKey = existing.previewKey
          previewUrl = existing.previewUrl ?? null
          previewSize = existing.previewSize ?? null
        }
      } else {
        try {
          const g = await gates.preview(async () => generateScreenPreview(await readFull(), plan.edge))
          previewBuffer = g.buffer
          previewKey = screenPreviewFileName(id)
          previewUrl = screenPreviewUrl(previewKey, g.version)
          previewSize = g.buffer.length
        } catch (e: any) {
          console.warn(`[Scan] 预览生成失败 ${fileName}：${e?.message || e}`)
        }
      }
    }
    timers.previewEnd = performance.now();

    const totalTime = performance.now() - start;
    const exifTime = timers.exifEnd - timers.exifStart;
    const thumbTime = timers.thumbEnd - timers.thumbStart;
    console.log(`处理文件 ${fileName}：${totalTime.toFixed(2)}ms (EXIF: ${exifTime.toFixed(2)}ms, 缩略图: ${thumbTime.toFixed(2)}ms, 预览: ${(timers.previewEnd - timers.thumbEnd).toFixed(2)}ms)`)

    const photoData = {
      id,
      title: path.basename(file, path.extname(file)),
      description: '',
      width,
      height,
      aspectRatio,
      ...captureTime,
      timePending: 0,
      storageKey,
      thumbnailKey: thumbName,
      fileSize: Number(stat.size),
      lastModified: mtime.toISOString(),
      originalUrl,
      // ?v= 为缩略图内容版本，重新生成后 URL 变化，浏览器长期缓存随之失效
      thumbnailUrl: `/thumb/${thumbName}?v=${thumbnailVersion}`,
      thumbnailHash,
      thumbhash: disabled.thumbhash ? null : thumbhash,
      miniThumbnailKey: disabled['mini-thumb'] ? null : expectedMiniThumbName,
      miniThumbnailUrl: disabled['mini-thumb'] ? null : `/mini-thumb/${expectedMiniThumbName}?v=${miniThumbnailVersion}`,
      previewKey: previewKey ?? null,
      previewUrl,
      previewSize,
      previewLastViewedAt: keepOldPreview ? (existing?.previewLastViewedAt ?? null) : null,
      tags: JSON.stringify([]),
      exif: JSON.stringify(exif || {} satisfies NeededExif),
      latitude: exif?.GPSLatitude,
      longitude: exif?.GPSLongitude,
      livePhotoVideoUrl: null,
      // 照片里的编号刚才已经和拍摄信息一起读到了
      ...(await liveOf(tags ? tags.ContentIdentifier ?? null : undefined)),
      mimeType,
      scanRoot: pickOuterRoot(existing?.scanRoot, base),
      rawKey,
      rawNoPreview: view ? Number(noPreview) : null,
      ...editSignals,
      ...sequenceSignals,
      _isExisting: !!existing,
    }
    // console.log('Photo data:', photoData)

    return {
      file,
      fileName,
      status: existing ? 'updated' : 'added',
      id, stamps,
      photoData,
      thumbnailBuffer,
      thumbPath: thumbAbs,
      miniThumbnailBuffer: disabled['mini-thumb'] ? undefined : miniThumbnailBuffer,
      miniThumbPath: disabled['mini-thumb'] ? undefined : miniThumbAbs,
      previewBuffer,
      previewKey,
      keepOldPreview,
      oldPreviewKey: existing?.previewKey ?? null,
    }
  } catch (e: any) {
    return {
      file,
      fileName,
      status: 'error',
      error: e.message || String(e),
      errorReason: classifyScanError(e),
    }
  }
}

/** 把一张照片的处理结果写下来：缩略图等缓存文件和数据库里的一行 */
async function writeProcessed(result: ProcessFileResult, switchingToRaw = false): Promise<void> {
  // 写缩略图文件
  if (result.thumbPath && result.thumbnailBuffer) {
    await fsp.mkdir(path.dirname(result.thumbPath), { recursive: true })
    await fsp.writeFile(result.thumbPath, result.thumbnailBuffer)
  }
  // 写迷你缩略图文件
  if (result.miniThumbPath && result.miniThumbnailBuffer) {
    await fsp.mkdir(path.dirname(result.miniThumbPath), { recursive: true })
    await fsp.writeFile(result.miniThumbPath, result.miniThumbnailBuffer)
  }
  // 写预览文件；新记录里没有预览（不再需要，或这次没生成成功）时，清掉原来留下的旧文件（on-demand 保留的不删）
  if (result.previewKey && result.previewBuffer) {
    await writeScreenPreview(result.previewKey, result.previewBuffer)
  } else if (result.oldPreviewKey && !result.keepOldPreview) {
    removeScreenPreview(result.oldPreviewKey)
  }

  const db = getDB()
  // 写入数据库
  if (result.photoData) {
    const row = result.photoData
    const isExisting = row._isExisting
    delete row._isExisting

    if (isExisting) {
      const stmt = db.prepare(`UPDATE photos SET
        title=@title, description=@description,
        width=@width, height=@height, aspectRatio=@aspectRatio,
        dateTaken=@dateTaken, tzOffset=@tzOffset, tzInferred=@tzInferred, timeFromFile=@timeFromFile, timePending=@timePending, storageKey=@storageKey, thumbnailKey=@thumbnailKey,
        fileSize=@fileSize, lastModified=@lastModified,
        originalUrl=@originalUrl, thumbnailUrl=@thumbnailUrl, thumbnailHash=@thumbnailHash, thumbhash=@thumbhash,
        miniThumbnailKey=@miniThumbnailKey, miniThumbnailUrl=@miniThumbnailUrl,
        tags=@tags, exif=@exif, latitude=@latitude, longitude=@longitude,
        isLivePhoto=@isLivePhoto, livePhotoVideoUrl=@livePhotoVideoUrl, livePhotoVideoKey=@livePhotoVideoKey, liveCheck=@liveCheck,
        mimeType=@mimeType, scanRoot=@scanRoot, rawKey=@rawKey, rawNoPreview=@rawNoPreview,
        previewKey=@previewKey, previewUrl=@previewUrl, previewSize=@previewSize, previewLastViewedAt=@previewLastViewedAt,
        software=@software, creatorTool=@creatorTool, modifyDate=@modifyDate,
        subSecTimeOriginal=@subSecTimeOriginal, crsProcessVersion=@crsProcessVersion,
        crsHasSettings=@crsHasSettings, xmpHistory=@xmpHistory, derivedFrom=@derivedFrom,
        documentId=@documentId, originalDocumentId=@originalDocumentId,
        preservedFileName=@preservedFileName, rawFileName=@rawFileName, hasDxoXmp=@hasDxoXmp,
        releaseMode=@releaseMode, releaseMode2=@releaseMode2, seqNumber=@seqNumber,
        shutterCount=@shutterCount, bodySerial=@bodySerial, burstUuid=@burstUuid,
        bracketMode=@bracketMode, bracketShot=@bracketShot, focusPosition=@focusPosition
        WHERE id=@id`)
      if (switchingToRaw) {
        db.transaction(() => {
          markMatchingPending()
          stmt.run(row)
        })()
      } else stmt.run(row)
    } else {
      const keys = Object.keys(row)
      const placeholders = keys.map((k) => `@${k}`).join(',')
      const stmt = db.prepare(`INSERT INTO photos (${keys.join(',')}) VALUES (${placeholders})`)
      stmt.run(row)
      applyDeletedMarks(row.id)
    }
  }
}

/**
 * JPG 已经不在、同名 RAW 还在的照片，立即改用 RAW：id 不变，重读照片信息，重做缩略图和预览。
 * 与扫描时遇到这种情况是同一套处理。RAW 暂时读不了时先更新路径，保留缩略图，下次扫描补读
 */
export async function switchToRaw(id: string, deferRead = false): Promise<boolean> {
  const row = getDB().prepare('SELECT rawKey, scanRoot FROM photos WHERE id = ?').get(id) as { rawKey: string | null; scanRoot: string | null } | undefined
  if (!row?.rawKey) return false
  const root = row.scanRoot ?? path.posix.dirname(row.rawKey)
  const result = deferRead ? null : await processPhotoFile(path.normalize(row.rawKey), root, getPreviewMode(root), getDisabledFeatures(root), new Map(), new Set([row.rawKey]), scanGates(1), new Set(), new Map())
  if (result?.status !== 'updated' || result.photoData?.id !== id) {
    // JPG 已确认回收，不能继续显示或再次尝试删除它。留空文件属性使下次扫描重新读取 RAW。
    const { rawKey } = row
    const update = getDB().prepare(`UPDATE photos SET storageKey = rawKey, rawKey = NULL, fileSize = NULL, lastModified = NULL,
      isLivePhoto = 0, livePhotoVideoKey = NULL, liveCheck = NULL,
      mimeType = ?, originalUrl = ?, rawNoPreview = 1 WHERE id = ? AND rawKey = ?
      AND NOT EXISTS (SELECT 1 FROM photos WHERE storageKey = ?)`)
    getDB().transaction(() => {
      markMatchingPending()
      update.run(RAW_MIME, '/local-image/' + encodeURIComponent(rawKey), id, rawKey, rawKey)
    })()
    return false
  }
  await writeProcessed(result, true)
  return true
}

/** 删掉一张照片的记录和它的缓存文件，不碰原图，也不动相册记录。照片记录和缩略图分别统计 */
export function removePhotoRecord(r: { id: string; thumbnailKey: string | null; miniThumbnailKey: string | null; previewKey: string | null }) {
  const removed = getDB().transaction(() => {
    markMatchingPending()
    getDB().prepare('DELETE FROM trash WHERE photoId = ?').run(r.id)
    dropPhotoFaces('id = ?', r.id)
    return getDB().prepare('DELETE FROM photos WHERE id = ?').run(r.id).changes > 0
  })()
  const unlink = (dir: string, key: string): boolean => {
    try {
      const file = safeJoin(dir, key)
      if (!fs.existsSync(file)) return false
      fs.unlinkSync(file)
      return true
    } catch {
      return false // 缓存文件删不掉不影响照片记录
    }
  }
  const thumb = !!r.thumbnailKey && unlink(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)
  unlink(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id))
  removeScreenPreview(r.previewKey) // 屏幕尺寸预览
  unlink(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(r.id)) // HEIC 的预览图
  return { removed, thumb }
}

// shouldCancel：每处理完一张照片检查一次，返回 true 就在当前这张写完后停下
export async function scanOnce(
  folderPath?: string,
  progressCallback?: ProgressCallback,
  threadCount?: number,
  shouldCancel?: () => boolean
): Promise<ScanResult> {
  let added = 0, updated = 0, moved = 0, skippedFiles = 0, existingPhotos = 0, errors = 0, cleaned = 0, removed = 0
  // 上一轮在写入后中断，地点和匹配都要补齐。
  let placesChanged = matchingPending()
  let ownToken: string | null = null
  const mark = () => {
    if (ownToken) return
    if (matchingPending()) placesChanged = true
    ownToken = markMatchingPending()
  }
  const rawBase = folderPath ? folderPath : PATHS.PHOTOS_BASE_PATH
  // 入口统一改写成硬盘真实大小写；库里已有同一图库时沿用库里的写法，保证 storageKey / scanRoot 精确命中且不重复入库
  const scanRoot = resolveScanRoot(rawBase)
  const base = scanRoot || rawBase

  const threads = threadCount && threadCount > 0 ? threadCount : DEFAULT_THREADS

  // 收集详细文件名
  const addedFiles: string[] = []
  const updatedFiles: string[] = []
  let movedFiles: string[] = []
  const existingFiles: string[] = []
  const skippedFilesList: string[] = []
  const errorFiles: string[] = []
  const scanErrors: { file: string; reason: ScanErrorReason }[] = []
  const processedPaths = new Set<string>()
  const cleanedFiles: string[] = []

  // 確保基礎路徑存在且可訪問
  try {
    const stat = await fsp.stat(base)
    if (!stat.isDirectory()) {
      throw new Error(`路徑不是一個目錄: ${base}`)
    }
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      throw new Error(`路徑不存在: ${base}`)
    } else if (error.code === 'EACCES') {
      throw new Error(`無權限訪問路徑: ${base}`)
    }
    throw error
  }

  // 第一遍：收集所有文件（用于计算总数）
  let allFiles: string[] = []
  const unreadableDirs = new Set<string>()
  let cleanupSkipped = false
  let cancelled = false
  for await (const file of walk(base, unreadableDirs)) {
    allFiles.push(file)
    if (allFiles.length % 500 === 0 && shouldCancel?.()) {
      cancelled = true
      break
    }
  }

  const { skip, noMove } = await pickScanFilter(allFiles)
  if (skip.size) allFiles = allFiles.filter(f => !skip.has(normalizeKey(f)))
  purgeDeletedPhotos() // 过了保留期的先清掉，这次扫描按新照片入库

  // 没有选片目标需单独排除时，移动配对与正式收录共用 RAW 配对结果。
  let combinedPairs: Map<string, string> | undefined
  // 第一遍结束后、第二遍开始前：认出图库内挪过位置的照片并只改路径（保留 id 和手动数据）
  if (!cancelled && shouldCancel?.()) cancelled = true
  if (!cancelled) {
    const baseAbs = path.resolve(scanRoot)
    if (!isScanRootAccessible(baseAbs)) {
      console.warn(`[Scan] Move detection skipped: scan root is inaccessible: ${baseAbs}`)
    } else {
      const plan = await planPickMoves(allFiles, scanRoot)
      for (const link of plan.links) noMove.add(link.target)
      const candidates = noMove.size ? allFiles.filter(f => !noMove.has(normalizeKey(f))) : allFiles
      const rawPairs = pairRawFiles(candidates.map(f => normalizeKey(f)))
      if (!noMove.size) combinedPairs = rawPairs
      const saved = new Set<string>()
      const moveResult = await detectAndApplyMoves(baseAbs, candidates, scanRoot, unreadableDirs, rawPairs, plan, saved)
      if (saved.size) allFiles = allFiles.filter(f => !saved.has(normalizeKey(f)))
      moved = moveResult.moved
      movedFiles = moveResult.movedFiles
    }
  }

  // 同一文件夹里同名的 JPEG 和 RAW 是一张照片：配上的 RAW 跟着 JPEG 处理，不单独入库。
  // 每个文件夹要么整个列出来，要么完全没列出来，所以列到的文件配对是完整的；没列完就停止的扫描不会用到它
  const listed = new Set(allFiles.map((f) => normalizeKey(f)))
  const pairs = combinedPairs ?? pairRawFiles([...listed])
  const pairedRaws = new Set(pairs.values())
  const live = liveGroups([...listed])
  // 和照片同名的 MOV 跟着照片核对，不算进要处理的文件数
  const liveVideos = new Set([...live.values()].flatMap((g) => g.videos))
  const files = allFiles.filter((f) => !pairedRaws.has(normalizeKey(f)) && !liveVideos.has(normalizeKey(f)))

  const totalFiles = files.length
  let processedFiles = 0

  // 统一的进度上报工具，避免重复代码
  const reportProgress = (
    stage: 'scanning' | 'complete',
    file?: string
  ) => {
    if (!progressCallback) return
    progressCallback({
      processed: processedFiles,
      total: totalFiles,
      currentFile: file ? path.basename(file) : undefined,
      stage,
    })
  }

  // 第二遍：同时处理 threads 张，做完一张补一张
  console.log(`[Scan] 开始处理 ${files.length} 个文件，扫描线程 ${threads}，Node 后台线程 ${process.env.UV_THREADPOOL_SIZE || 4}\n`)

  const previewMode = getPreviewMode(scanRoot)
  const disabledFeatures = getDisabledFeatures(scanRoot)
  const existingIds: string[] = []
  const rawKeyChanges: { id: string; rawKey: string | null }[] = []
  const pickStamps: [string, string, string | null][] = []
  const failedRaws = new Set<string>()
  let changedQuietly = false // 只补读了时间，或只有配对变化

  const gates = scanGates(threads)
  const uncertain = new Set(getDB().prepare("SELECT photoId FROM trash WHERE error LIKE 'unconfirmed:%'").pluck().all() as string[])
  const reviewed = new Set<string>()
  const claimed = new Set<string>()
  const processOne = (file: string) => processPhotoFile(file, base, previewMode, disabledFeatures, pairs, listed, gates, claimed, live)
  const processEntry = async (file: string): Promise<ProcessFileResult[]> => {
    const result = await processOne(file)
    const raw = pairs.get(normalizeKey(file))
    // JPEG 读不了、库里也没有这张照片：RAW 单独入库，不能跟着消失；JPEG 能读了再合到一起
    if (result.status !== 'error' || !raw || findExisting(normalizeKey(file), raw).row) return [result]
    return [result, { ...(await processOne(path.normalize(raw))), extra: true }]
  }

  const startTime = Date.now()
  // 结果按文件顺序逐张写入（串行，避免 SQLite 锁冲突）
  const processed = mapInOrder(files, threads, processEntry, { stop: () => cancelled || !!shouldCancel?.() })
  for await (const results of shareImageThreads(Math.min(threads, files.length), processed)) {
    const db = getDB()
    for (const result of results) {
      if (!result.extra) processedFiles++
      const resultKey = normalizeKey(result.file)
      processedPaths.add(resultKey)
      const pairedRaw = pairs.get(resultKey)
      if (pairedRaw) processedPaths.add(pairedRaw)

      // 统计结果
      if (result.status === 'skipped') {
        skippedFiles++
        skippedFilesList.push(result.fileName)
      } else if (result.status === 'existing') {
        if (result.id && uncertain.has(result.id)) reviewed.add(result.id)
        existingPhotos++
        if (result.timeRefreshed) placesChanged = changedQuietly = true
        if (result.id && result.rawKeyChange !== undefined) rawKeyChanges.push({ id: result.id, rawKey: result.rawKeyChange })
        if (result.id && result.liveChange) {
          const c = result.liveChange
          const paired = db.prepare('SELECT livePhotoVideoKey FROM photos WHERE id = ?').pluck().get(result.id) as string | null
          db.prepare('UPDATE photos SET isLivePhoto = @isLivePhoto, livePhotoVideoKey = @livePhotoVideoKey, liveCheck = @liveCheck WHERE id = @id').run({ ...c, id: result.id })
          if (paired !== c.livePhotoVideoKey) changedQuietly = true
        }
        existingFiles.push(result.fileName)
        if (result.id) existingIds.push(result.id)
      } else if (result.status === 'error') {
        errors++
        if (isRawPath(resultKey)) failedRaws.add(resultKey)
        errorFiles.push(result.fileName)
        scanErrors.push({ file: normalizeKey(result.file), reason: result.errorReason ?? 'unknown' })
        console.error('Scan error for', result.file, result.error)
      } else if (result.status === 'added' || result.status === 'updated') {
        mark()
        if (result.status === 'updated' || result.photoData?.latitude != null) placesChanged = true
        await writeProcessed(result)
        if (result.photoData && uncertain.has(result.photoData.id)) reviewed.add(result.photoData.id)
        if (result.status === 'added') {
          added++
          addedFiles.push(result.fileName)
        } else {
          updated++
          updatedFiles.push(result.fileName)
        }
      }

      if (result.id && result.stamps) pickStamps.push([result.id, ...result.stamps])
      // 报告进度
      reportProgress('scanning', result.file)

      // 这一张已完整写完；被取消就丢弃其余已经做好的结果（它们还没写缩略图和数据库）。已经全部处理完则不算取消
      if (processedFiles < totalFiles && shouldCancel?.()) {
        cancelled = true
        break
      }
    }
    if (cancelled) break
  }
  if (processedFiles < totalFiles) cancelled = true

  // 未变化的照片没有其他写库动作，这里批量补写 scanRoot（单事务）；只在根往外扩时才更新
  if (existingIds.length > 0) {
    const db = getDB()
    const getRoot = db.prepare('SELECT scanRoot FROM photos WHERE id=?')
    const setRoot = db.prepare('UPDATE photos SET scanRoot=? WHERE id=?')
    db.transaction(() => {
      for (const id of existingIds) {
        const row = getRoot.get(id) as { scanRoot?: string | null } | undefined
        if (!row) continue
        const next = pickOuterRoot(row.scanRoot, scanRoot)
        if (next !== (row.scanRoot ?? null)) {
          mark()
          setRoot.run(next, id)
        }
      }
    })()
  }

  // 未变化的照片只补写同名 RAW 的路径，不重做缩略图；停止的扫描不改已有的配对
  if (!cancelled) {
    const db = getDB()
    const setRawKey = db.prepare('UPDATE photos SET rawKey = ? WHERE id = ?')
    const saveStamp = db.prepare(`INSERT INTO pick_sources(photoId,mainStamp,rawStamp) VALUES(?,?,?)
      ON CONFLICT(photoId) DO UPDATE SET mainStamp=excluded.mainStamp, rawStamp=excluded.rawStamp,
        pendingMain=NULL, pendingRaw=NULL
      WHERE mainStamp<>excluded.mainStamp OR rawStamp IS NOT excluded.rawStamp`)
    db.transaction(() => {
      for (const c of rawKeyChanges) setRawKey.run(c.rawKey, c.id)
      for (const row of pickStamps) if (saveStamp.run(...row).changes) changedQuietly = true
    })()
    if (rawKeyChanges.length) changedQuietly = true
    const idOf = db.prepare('SELECT id FROM photos WHERE storageKey = ?').pluck()
    for (const [jpeg, raw] of pairs) {
      const rawId = idOf.get(raw) as string | undefined
      const jpegId = rawId && (idOf.get(jpeg) as string | undefined)
      if (!rawId || !jpegId) continue
      placesChanged = true
      mergeRawRecord(jpegId, rawId)
      removed++
    }
  }

  const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2)
  const avgTime = totalFiles > 0 ? (parseFloat(elapsedTime) / totalFiles * 1000).toFixed(0) : '0'
  console.log(`⏱️  总耗时: ${elapsedTime} 秒`)
  console.log(`⚡ 平均速度: ${avgTime} 毫秒/张`)
  console.log(`🧵 线程数: ${threads}`)

  let trashChanged = false
  // Cleanup for deleted files within the scanned folder only (no global cleanup)
  // 被取消时不清理：没扫完整个文件夹，也让取消尽快结束
  console.log('[Scan] Step 3: Cleanup - checking for deleted files...')
  try {
    const db = getDB()
    const baseAbs = path.resolve(scanRoot)
    if (!cancelled) {
      if (!isScanRootAccessible(baseAbs)) {
        cleanupSkipped = true
        console.warn(`[Scan] Cleanup skipped: scan root is inaccessible: ${baseAbs}`)
      } else {
        // 只解除本轮确实读到且仍与放入时一致的照片。扫描失败、取消、文件配对改变时保留警告。
        for (const id of reviewed) {
          const row = db.prepare(`SELECT p.storageKey, p.rawKey, p.livePhotoVideoKey, t.filesAtAdd, t.error FROM photos p JOIN trash t ON t.photoId = p.id
            WHERE p.id = ? AND t.error LIKE 'unconfirmed:%'`).get(id) as { storageKey: string; rawKey: string | null; livePhotoVideoKey: string | null; filesAtAdd: string; error: string } | undefined
          if (!row?.filesAtAdd) continue
          const saved: FileStamp[] = JSON.parse(row.filesAtAdd)
          const paths = filesOf(row)
          if (paths.length !== saved.length || !paths.every((file) => listed.has(file))) continue
          const current = await Promise.all(paths.map(stampOf))
          if (!current.every((f) => !f.failure && saved.some((s) => s.path === f.path && s.fileSize === f.fileSize && s.lastModified === f.lastModified))) continue
          if (db.prepare('UPDATE trash SET error = NULL WHERE photoId = ? AND error = ?').run(id, row.error).changes) trashChanged = true
        }
        const deletedRows = await findDeletedPhotos(baseAbs, unreadableDirs, failedRaws)
        // 核对文件时会让出执行，期间硬盘可能断开，文件也可能被恢复或移动。
        const sameRecord = db.prepare('SELECT 1 FROM photos WHERE id=? AND storageKey=?')
        if (!isScanRootAccessible(baseAbs)) cleanupSkipped = true
        let started = performance.now()
        for (const r of deletedRows) {
          if (cleanupSkipped) break
          if (performance.now() - started > 12) {
            await nextTurn()
            started = performance.now()
          }
          // 本轮列出后才消失的文件可能随子目录移动，留给下次扫描辨认。
          if (listed.has(normalizeKey(r.storageKey))) continue
          const status = checkPhotoFileStatus(path.normalize(r.storageKey))
          if (!isScanRootAccessible(baseAbs)) {
            cleanupSkipped = true
            break
          }
          if (status !== 'deleted' || !sameRecord.get(r.id, r.storageKey)) continue
          // 删到一半软件被关掉的：文件已进回收站、记录还没来得及删，照样保留手动数据
          if (db.prepare('SELECT 1 FROM trash WHERE photoId = ?').get(r.id)) {
            keepDeletedPhoto(r.id)
            trashChanged = true
          }
          const result = removePhotoRecord(r)
          if (result.removed) removed++
          if (result.thumb) {
            cleaned++
            cleanedFiles.push(path.basename(r.storageKey))
          }
        }
      }
    }
    console.log(`[Scan] Cleanup completed: ${cleaned} files cleaned`)
  } catch (e) {
    console.error('[Scan] Cleanup error:', e)
    // ignore cleanup failures
  }

  // 清理计数只算删掉的缩略图，不能用它判断垃圾桶是否变了。
  if (trashChanged || moved || updated) broadcastEvent({ type: 'trash-changed' })

  try {
    // 纯新增且没有坐标的照片不会改变已有地点。还原可能带回手动坐标或组名。
    await nextTurn()
    const token = matchingToken()
    if (token && token !== ownToken) placesChanged = true
    const restores = getDB().prepare('SELECT 1 FROM deleted_photos d JOIN photos p ON p.id=d.photoId LIMIT 1').get()
    if (placesChanged || removed || restores) {
      getDB().transaction(() => {
        assignPlaceGroups()
        if (restores) finishRestores()
        resolvePhotos()
      })()
    }

    await nextTurn()
    if (await settleMatching(token)) changedQuietly = true
  } catch (error) {
    changedQuietly = true
    console.error('[Scan] 地点或照片匹配失败，保留待办:', error)
    if (!matchingPending()) markMatchingPending()
  }

  // 删除记录时立即作废各窗口的旧照片。普通增改由任务完成通知刷新，避免同一次扫描重复读取。
  if (removed) broadcastEvent({ type: 'photos-changed', invalidated: true })
  else if (changedQuietly && !added && !updated && !moved) broadcastEvent({ type: 'photos-changed' })
  else if (getDB().prepare('SELECT 1 FROM pick_links LIMIT 1').get()) broadcastEvent({ type: 'picks-changed' })

  // 出错文件明细：停止的扫描也记，没处理到的文件保留原记录
  try {
    recordScanErrors({
      scanRoot: base,
      errors: scanErrors,
      processed: processedPaths,
      unreadableDirs,
      partial: cancelled || cleanupSkipped,
    })
  } catch (e) {
    console.error('[Scan] 保存出错文件明细失败:', e)
  }

  if (!cancelled) setLastScanAt(scanRoot)

  console.log('[Scan] All steps completed')

  // 报告完成
  reportProgress('complete')

  return {
    added,
    updated,
    moved,
    skippedFiles,
    existingPhotos,
    errors,
    cleaned,
    removed,
    unreadableDirs: [...unreadableDirs],
    cleanupSkipped,
    cancelled,
    fileDetails: {
      added: addedFiles,
      updated: updatedFiles,
      moved: movedFiles,
      existingPhotos: existingFiles,
      skippedFiles: skippedFilesList,
      errors: errorFiles,
      cleaned: cleanedFiles
    }
  }
}
