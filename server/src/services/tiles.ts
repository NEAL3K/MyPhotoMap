import fs from 'node:fs'
import v8 from 'node:v8'
import vm from 'node:vm'
import sharp from 'sharp'
import { getDB } from '../db'
import { photoPreviewUrl, planScreenPreview, PREVIEW_MIN_PIXELS, type PreviewInfo } from './screenPreview'
import { imageSource, loadRawImage } from './raw'

/**
 * 放大瓦片：查看器放大到比屏幕尺寸预览更清晰时，浏览器不再整张加载几十 MB 的原图，而是按视口请求 512×512 的小块。
 *
 * 做法：第一次需要时把原图完整解码一次，原始像素（RGB，6600 万像素约 200MB）保存在内存里；
 * 之后每个瓦片从这份内存整图里裁出来、缩小、编码成 JPEG 返回，约 10–25ms。
 * JPEG 没有 restart marker，没法从文件里直接取一块（取底部的块也要整张解码），所以必须先把整张解码留在内存里。
 *
 * 内存纪律：
 * - 整个服务器同一时间只保留一张照片的整图。换另一张时先丢掉旧的，再解码新的；解码一次只进行一个，排队等候。
 * - 闲置 TILE_IDLE_MS 没有人要就释放；查看器换张、关闭时会主动释放。
 * - 像素太多的（超过 TILE_LIMITS.maxPixels，整图要占 600MB 以上）不做，调用方退回加载原图。
 * - 瓦片本身不存硬盘，也不在服务器缓存，每次现裁。
 */

export const TILE_SIZE = 512
// 超过这个像素数不做整图解码：RGB 整图约 3 字节每像素，2 亿像素 = 600MB；解码时的峰值还要更高
export const TILE_LIMITS = { maxPixels: 200_000_000 }
export const TILE_MAX_LEVEL = 5
export const TILE_QUALITY = 90

// 闲置多久释放整图。测试里可以改
let idleMs = 60_000
export const setTileIdleMs = (ms: number) => { idleMs = ms }

export class TileError extends Error {
  constructor(public status: 404 | 413 | 500, message: string) {
    super(message)
  }
}

export type TileSource = {
  photoId: string
  width: number // 按显示方向（EXIF 方向已转正）
  height: number
  tileSize: number
  maxLevel: number
}

type Entry = TileSource & {
  data: Buffer
  channels: number
  version: string // 文件大小 + 修改时间，用来发现文件被改过
  lastUsed: number
}

let entry: Entry | null = null
let timer: NodeJS.Timeout | null = null
// 正在解码的任务（同一张照片的多个请求共用）；解码一次只进行一个
let decoding: { photoId: string; promise: Promise<Entry> } | null = null
let decodeChain: Promise<unknown> = Promise.resolve()

function armTimer() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (entry && Date.now() - entry.lastUsed >= idleMs) releaseTileSource()
    else if (entry) armTimer()
  }, idleMs)
  timer.unref()
}

/**
 * 整图是 sharp 返回的外部内存 Buffer，丢掉引用后要等 V8 下一次垃圾回收才真正还给系统，实测不触发的话进程会一直多占 200–300MB。
 * 所以释放之后主动回收一次：运行时打开 gc 开关取到回收函数（不用启动参数）。服务器的 JS 堆很小，一次整堆回收只要几毫秒。
 * 过一会儿再回收一次：释放时可能还有正在裁瓦片的任务抓着整图，它们结束后才真正没人引用
 */
let collect: (() => void) | null | undefined
let lateCollect: NodeJS.Timeout | null = null
function collectGarbage() {
  if (collect === undefined) {
    try {
      v8.setFlagsFromString('--expose-gc')
      collect = vm.runInNewContext('gc') as () => void
    } catch {
      collect = null
    }
  }
  collect?.()
  if (lateCollect) clearTimeout(lateCollect)
  lateCollect = setTimeout(() => { lateCollect = null; if (!entry) collect?.() }, 2000)
  lateCollect.unref()
}

/** 释放内存里的整图（没有也没关系）。传了 photoId 时只在它正是当前这一张时才释放 */
export function releaseTileSource(photoId?: string): boolean {
  if (photoId && entry?.photoId !== photoId && decoding?.photoId !== photoId) return false
  const had = !!entry
  entry = null
  // 正在解码的那张：解码完发现已经被放弃，就不再留下
  if (decoding && (!photoId || decoding.photoId === photoId)) decoding = null
  if (timer) { clearTimeout(timer); timer = null }
  if (had) collectGarbage()
  return had
}

/** 当前内存里整图的状态（日志、测试、排查内存用） */
export function getTileCacheInfo() {
  return entry
    ? { photoId: entry.photoId, width: entry.width, height: entry.height, bytes: entry.data.length }
    : { photoId: null as string | null, width: 0, height: 0, bytes: 0 }
}

/** 两个文件都有的照片切到 RAW 时，瓦片用 RAW 的自带预览图：以这个键代替照片 id，和 JPEG 那份整图分开 */
const RAW_SUFFIX = '#raw'
export const tileKey = (photoId: string, raw: boolean) => (raw ? photoId + RAW_SUFFIX : photoId)

type PhotoRow = PreviewInfo & { id: string; storageKey: string | null; scanRoot: string | null; previewUrl: string | null }

type Source = { id: string; storageKey: string; raw: boolean }

function findPhoto(key: string): Source {
  if (key.endsWith(RAW_SUFFIX)) {
    const raw = getDB().prepare('SELECT rawKey FROM photos WHERE id = ?').pluck().get(key.slice(0, -RAW_SUFFIX.length)) as string | null | undefined
    if (!raw) throw new TileError(404, '这张照片没有 RAW 文件')
    return { id: key, storageKey: raw, raw: true }
  }
  const row = getDB()
    .prepare('SELECT id, storageKey, scanRoot, width, height, mimeType, previewUrl FROM photos WHERE id = ?')
    .get(key) as PhotoRow | undefined
  if (!row) throw new TileError(404, '照片不存在')
  // 只有查看器在用屏幕尺寸预览的照片才做瓦片：小图、以及关闭预览且没生成过预览的照片直接用原图
  if (!row.storageKey || !planScreenPreview(row) || !photoPreviewUrl(row)) throw new TileError(404, '这张照片不需要瓦片，直接用原图')
  return { id: row.id, storageKey: row.storageKey, raw: false }
}

async function versionOf(file: string): Promise<string> {
  try {
    const st = await fs.promises.stat(file)
    return `${st.size}:${st.mtimeMs}`
  } catch {
    throw new TileError(404, '原图文件不存在')
  }
}

async function sourceOf(row: Source): Promise<string | Buffer> {
  if (!row.raw) return imageSource(row.storageKey)
  const { preview } = await loadRawImage(row.storageKey)
  if (!preview || preview.width * preview.height <= PREVIEW_MIN_PIXELS) throw new TileError(404, '这张照片不需要瓦片，直接用原图')
  return preview.jpeg
}

async function decodeWhole(row: Source): Promise<Entry> {
  const version = await versionOf(row.storageKey)
  try {
    // 只读文件头：先看像素数，太大就不解码
    const src = await sourceOf(row)
    const meta = await sharp(src).metadata()
    const swap = (meta.orientation ?? 1) >= 5
    const w0 = (swap ? meta.height : meta.width) ?? 0
    const h0 = (swap ? meta.width : meta.height) ?? 0
    if (!w0 || !h0) throw new Error('读不出图片尺寸')
    if (w0 * h0 > TILE_LIMITS.maxPixels) throw new TileError(413, `图片 ${(w0 * h0 / 1e6).toFixed(0)}MP 太大，不做瓦片`)

    const { data, info } = await sharp(src, { limitInputPixels: TILE_LIMITS.maxPixels + 1 })
      .rotate()
      .removeAlpha()
      .toColourspace('srgb') // 带 ICC 描述文件的（AdobeRGB、P3 等）在这里转成 sRGB，瓦片不再带描述文件
      .raw({ depth: 'uchar' })
      .toBuffer({ resolveWithObject: true })
    const maxLevel = Math.min(TILE_MAX_LEVEL, Math.max(0, Math.floor(Math.log2(Math.max(info.width, info.height) / TILE_SIZE))))
    return {
      photoId: row.id, width: info.width, height: info.height, tileSize: TILE_SIZE, maxLevel,
      data, channels: info.channels, version, lastUsed: Date.now(),
    }
  } catch (e) {
    if (e instanceof TileError) throw e
    throw new TileError(500, `原图解码失败：${(e as Error).message || e}`)
  }
}

/**
 * 保证这张照片的整图在内存里（没有就解码）。返回它的尺寸信息。
 * 另一张照片的整图会先被丢掉。解码期间被 releaseTileSource 放弃的，解码完不会留下，但仍把结果交给等着的请求。
 */
export async function acquireTileSource(photoId: string): Promise<Entry> {
  if (entry && entry.photoId === photoId) {
    entry.lastUsed = Date.now()
    armTimer()
    return entry
  }
  if (decoding && decoding.photoId === photoId) return decoding.promise

  const row = findPhoto(photoId)
  // 换了一张：旧的先丢掉，不等新的解码完，内存里不会同时有两张整图
  if (entry) releaseTileSource()

  const prev = decodeChain
  const job: { photoId: string; promise: Promise<Entry> } = { photoId, promise: null as unknown as Promise<Entry> }
  job.promise = (async () => {
    await prev.catch(() => {}) // 解码一次只进行一个
    // 排队期间已经被放弃（又换张、被释放）：不用再解码
    if (decoding !== job) throw new TileError(500, '解码已取消')
    const e = await decodeWhole(row)
    if (decoding === job) {
      entry = e
      decoding = null
      armTimer()
    }
    return e
  })()
  decoding = job
  decodeChain = job.promise.then(() => {}, () => {}) // 不留着解码结果，否则整图一直被它引用
  try {
    return await job.promise
  } catch (e) {
    if (decoding === job) decoding = null
    throw e
  }
}

/** 瓦片 (level, x, y) 对应的原图区域：origin 为左上角（原图像素），src 为区域宽高，out 为输出尺寸 */
export function tileGeometry(src: { width: number; height: number }, level: number, x: number, y: number) {
  const step = 2 ** level
  const span = TILE_SIZE * step
  const left = x * span
  const top = y * span
  if (!Number.isInteger(level) || level < 0 || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || left >= src.width || top >= src.height) return null
  // 右边和下边多取一个输出像素（step 个原图像素）：相邻瓦片重叠一格，拼起来没有缝
  const srcW = Math.min(span + step, src.width - left)
  const srcH = Math.min(span + step, src.height - top)
  return { left, top, srcW, srcH, outW: Math.max(1, Math.round(srcW / step)), outH: Math.max(1, Math.round(srcH / step)) }
}

/** 裁出一个瓦片并编码成 JPEG；坐标不在图内返回 null */
export async function renderTile(photoId: string, level: number, x: number, y: number, opts: { isCancelled?: () => boolean } = {}): Promise<Buffer | null> {
  const src = await acquireTileSource(photoId)
  if (level > src.maxLevel) return null
  const g = tileGeometry(src, level, x, y)
  if (!g) return null
  // 排队等候期间请求已被放弃（界面滚走了）就不做
  if (opts.isCancelled?.()) return null
  src.lastUsed = Date.now()
  let img = sharp(src.data, { raw: { width: src.width, height: src.height, channels: src.channels as 3 } })
    .extract({ left: g.left, top: g.top, width: g.srcW, height: g.srcH })
  if (g.outW !== g.srcW || g.outH !== g.srcH) img = img.resize(g.outW, g.outH, { fit: 'fill' })
  return img.jpeg({ quality: TILE_QUALITY }).toBuffer()
}
