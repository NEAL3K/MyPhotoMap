/**
 * 相机 RAW 的唯一读取入口。软件不解码 RAW，画面只用文件里相机自带的 JPEG 预览图：
 * 用 ExifTool 列出全部内嵌数据和各层小图，取像素最多的那张（多数是 JPEG），方向按 RAW 主信息写进取出的 JPEG，
 * 之后缩略图、预览、放大瓦片、浏览器都当普通 JPEG 处理。不按品牌分别写规则，只读原文件。
 */
import crypto from 'node:crypto'
import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { exiftool } from 'exiftool-vendored'
import { PATHS } from '../config'
import { readExifTags } from './exif'
import { fileNameOf } from '../utils/fileName'
import { isRawPath, rawKindOf, type RawKind } from '../utils/rawFile'

/** 只有 RAW 文件的照片，photos.mimeType 记这个值 */
export const RAW_MIME = 'image/x-raw'

export { isRawPath }

export type Size = { width: number; height: number }

/** 方向 5–8 要转 90 度，宽高对调 */
export const displaySize = (s: Size, orientation: unknown): Size =>
  [5, 6, 7, 8].includes(Number(orientation)) ? { width: s.height, height: s.width } : s

/** 自带预览图的长边不到照片长边的这个比例，算「预览较小」 */
export const SMALL_PREVIEW_RATIO = 0.8
export const isSmallPreview = (preview: Size, photo: Size): boolean =>
  Math.max(preview.width, preview.height) < Math.max(photo.width, photo.height) * SMALL_PREVIEW_RATIO

// ---------- JPEG 字节处理 ----------

type Segment = { marker: number; start: number; end: number }

// 图像数据之前的各段；不是 JPEG 或结构不对返回 null
function jpegSegments(buf: Buffer): Segment[] | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  const out: Segment[] = []
  let i = 2
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null
    const marker = buf[i + 1]
    if (marker === 0xff) { i++; continue } // 填充字节
    const end = i + 2 + buf.readUInt16BE(i + 2)
    if (end > buf.length || end < i + 4) return null
    out.push({ marker, start: i, end })
    if (marker === 0xda) return out
    i = end
  }
  return null
}

/** 普通 JPEG（基线、扩展、渐进）的尺寸。无损 JPEG 是 RAW 数据本身，不算 */
export function jpegSize(buf: Buffer): Size | null {
  const sof = jpegSegments(buf)?.find((s) => s.marker >= 0xc0 && s.marker <= 0xc2)
  if (!sof || sof.end - sof.start < 9) return null
  const height = buf.readUInt16BE(sof.start + 5)
  const width = buf.readUInt16BE(sof.start + 7)
  return width && height ? { width, height } : null
}

/** 去掉 JPEG 自己的 Exif（方向可能缺失或和 RAW 不一致），换成只含给定方向的一段；画面数据不重新压缩 */
export function withOrientation(jpeg: Buffer, orientation: number): Buffer {
  const segs = jpegSegments(jpeg)
  if (!segs) throw new Error('unsupported image format')
  const app1 = Buffer.from([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // APP1，长度 34，"Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, // 大端 TIFF 头，IFD0 有 1 项
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation，SHORT
    0x00, 0x00, 0x00, 0x00,
  ])
  const parts = [jpeg.subarray(0, 2), app1]
  for (const s of segs) {
    if (s.marker === 0xe1 && jpeg.toString('latin1', s.start + 4, s.start + 8) === 'Exif') continue
    parts.push(s.marker === 0xda ? jpeg.subarray(s.start) : jpeg.subarray(s.start, s.end))
  }
  return Buffer.concat(parts)
}

// ---------- 读取 ----------

export type RawImage = {
  /** 读拍摄信息用的标签，与 readExifTags 的结果相同 */
  tags: Record<string, any>
  /** 照片本身的尺寸（按显示方向）；读不出时为 null */
  photo: Size | null
  /** 自带预览图，方向已写进 JPEG；没有可用的为 null */
  preview: (Size & { jpeg: Buffer }) | null
}

/** 扫描用：先只查各张预览图的尺寸，要用哪张再读哪张 */
export type RawPictures = {
  tags: Record<string, any>
  photo: Size | null
  /** 像素最多的那张，和 RawImage.preview 是同一张 */
  best: RawPicture | null
  /** 其余的，从小到大 */
  smaller: RawPicture[]
}
export type RawPicture = Size & { read: () => Promise<Buffer> }

/** 佳能早期的 CRW 没有通用的方向标签，只写要顺时针转多少度 */
export const orientationFromRotation = (degrees: unknown): number | undefined =>
  ({ 90: 6, 180: 3, 270: 8 } as Record<string, number>)[String(degrees)]

const validOrientation = (v: unknown): number => {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 8 ? n : 1
}

/** 文件里的一层图（TIFF 的 IFD0、SubIFD……）：带组名标签里同一组的那几项 */
function imageLayers(raw: Record<string, any>) {
  const groups = Object.keys(raw).filter((k) => /^(Sub)?IFD\d*:ImageWidth$/.test(k)).map((k) => k.slice(0, k.indexOf(':') + 1))
  return groups.map((g) => ({
    width: Number(raw[`${g}ImageWidth`]),
    height: Number(raw[`${g}ImageHeight`]),
    compression: String(raw[`${g}Compression`] ?? ''),
    color: String(raw[`${g}BitsPerSample`] ?? '') === '8 8 8',
    // 分成多段存的是列表，不是数字
    offset: Number(raw[`${g}StripOffsets`]),
    bytes: Number(raw[`${g}StripByteCounts`]),
  }))
}
type Layer = ReturnType<typeof imageLayers>[number]

// ExifImageWidth 有的机型写的是自带预览图的尺寸，ImageSize 有的机型带着边缘的无效像素：两者接近时用前者，否则用后者。
// 有的机型 ImageSize 写的是最小的缩略图，所以再和各层里最大的比一下
function sensorSize(tags: Record<string, any>, layers: Layer[]): Size | null {
  const m = /^(\d+)\s*x\s*(\d+)$/.exec(String(tags.ImageSize ?? '').trim())
  let full = m ? { width: Number(m[1]), height: Number(m[2]) } : null
  for (const l of layers) if (full && l.width * l.height > full.width * full.height * 2) full = { width: l.width, height: l.height }
  const exif = { width: Number(tags.ExifImageWidth), height: Number(tags.ExifImageHeight) }
  if (!(exif.width > 0 && exif.height > 0)) return full
  return full && exif.width < full.width * 0.9 ? full : exif
}

async function extractTag(file: string, tag: string): Promise<Buffer | null> {
  await fsp.mkdir(PATHS.EXIF_WORKDIR, { recursive: true })
  const tmp = path.resolve(PATHS.EXIF_WORKDIR, `${crypto.randomUUID()}.bin`)
  try {
    await exiftool.extractBinaryTag(tag, file, tmp)
    return await fsp.readFile(tmp)
  } catch (e) {
    console.warn(`[raw] 取不出 ${tag}：${(e as Error).message}`)
    return null
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {})
  }
}

/** 没有压缩的小图比这还小（长边）就不用：放大后看不清，不如占位图 */
const MIN_PLAIN_EDGE = 300

/** 有的机型把预览图直接存成 TIFF 的一层，ExifTool 不当内嵌数据列出（如哈苏 3FR）：按它给的位置从文件里读 */
async function readLayer(file: string, l: Layer): Promise<Buffer | null> {
  const handle = await fsp.open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(l.bytes), 0, l.bytes, l.offset)
    if (bytesRead < l.bytes) return null
    if (l.compression === 'JPEG') return buffer
    return await sharp(buffer, { raw: { width: l.width, height: l.height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer()
  } finally {
    await handle.close()
  }
}

/** 这一层是不是能直接当画面的彩色图：整段存放的 JPEG，或没有压缩的 RGB */
const isPictureLayer = (l: Layer): boolean =>
  l.color && l.offset > 0 && l.bytes > 0 &&
  (l.compression === 'JPEG' || (l.compression === 'Uncompressed' && l.bytes === l.width * l.height * 3 && Math.max(l.width, l.height) >= MIN_PLAIN_EDGE))

// 尺寸写在 JPEG 开头，读这么多够了
const JPEG_HEAD_BYTES = 128 * 1024

/** 按 ExifTool 给出的位置只读 JPEG 开头，查出尺寸；位置不对、读不出返回 null */
async function sizeAt(file: string, offset: number, bytes: number): Promise<Size | null> {
  if (!(offset > 0)) return null
  const handle = await fsp.open(file, 'r')
  try {
    if (offset + bytes > (await handle.stat()).size) return null // 文件不完整
    const head = Buffer.alloc(Math.min(bytes, JPEG_HEAD_BYTES))
    const { bytesRead } = await handle.read(head, 0, head.length, offset)
    return jpegSize(head.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

async function readAt(file: string, offset: number, bytes: number): Promise<Buffer> {
  const handle = await fsp.open(file, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, offset)
    if (bytesRead < bytes) throw new Error('unexpected end of file')
    return buffer
  } finally {
    await handle.close()
  }
}

/** 读一个 RAW 文件。文件读不了或不是 RAW 时抛错；是 RAW 但没有自带预览图时 preview 为 null */
export async function readRawImage(file: string): Promise<RawImage> {
  const { tags, photo, best } = await listRawPictures(file)
  return { tags, photo, preview: best && { width: best.width, height: best.height, jpeg: await best.read() } }
}

/** 列出 RAW 里能用的预览图。抛错的规则同 readRawImage */
export async function listRawPictures(file: string): Promise<RawPictures> {
  await fsp.access(file, fs.constants.R_OK)
  const { tags, raw } = await readExifTags(file, true)
  // 个别格式（ARQ）ExifTool 认得出，但没有给它图片类的 MIME
  const recognized = /^image\//.test(String(raw['File:MIMEType'] ?? '')) || isRawPath(`.${raw['File:FileType']}`)
  if (!recognized || raw['ExifTool:Error']) throw new Error(`unsupported image format: ${raw['ExifTool:Error'] ?? 'not a RAW file'}`)

  tags.Orientation ??= orientationFromRotation(tags.Rotation)
  const orientation = validOrientation(tags.Orientation)
  const layers = imageLayers(raw)
  const sensor = sensorSize(tags, layers)
  const tagged = Object.entries(raw)
    .map(([tag, v]) => ({ tag, bytes: Number((v as { bytes?: unknown } | null)?.bytes) }))
    .filter((c) => c.bytes > 0 && !/(Offsets|ByteCounts)$/.test(c.tag))
  const candidates = [
    ...tagged.map((c) => ({ bytes: c.bytes, offset: Number(raw[`${c.tag}Start`]), read: () => extractTag(file, c.tag) })),
    // 大小相同的就是上面已经列出的那一份
    ...layers.filter((l) => isPictureLayer(l) && !tagged.some((c) => c.bytes === l.bytes))
      .map((l) => ({ bytes: l.bytes, offset: l.compression === 'JPEG' ? l.offset : 0, read: () => readLayer(file, l) })),
  ].sort((a, b) => b.bytes - a.bytes)

  const found: RawPicture[] = []
  let best: RawPicture | null = null
  for (const c of candidates) {
    // 已经和照片一样大，不会有更大的了；再往后只为找小图
    const enough = !!(best && sensor && best.width * best.height >= sensor.width * sensor.height * 0.95)
    // 有位置的只读开头查尺寸；没有位置的只能整张取出来，够大了就不再取
    let size = await sizeAt(file, c.offset, c.bytes)
    let read = () => readAt(file, c.offset, c.bytes)
    if (!size) {
      if (enough) continue
      const data = await c.read()
      size = data && jpegSize(data)
      if (!data || !size) continue
      read = async () => data
    }
    const picture: RawPicture = { ...displaySize(size, orientation), read: async () => withOrientation(await read(), orientation) }
    found.push(picture)
    if (!best || (!enough && size.width * size.height > best.width * best.height)) best = picture
  }
  return {
    tags,
    photo: sensor ? displaySize(sensor, orientation) : null,
    best,
    smaller: found.filter((p) => p !== best).sort((a, b) => a.width * a.height - b.width * b.height),
  }
}

/** 没有自带预览图时代替画面的占位图：灰底加「没有图片」图标，比例同照片 */
export async function rawPlaceholder(photo: Size | null): Promise<Size & { jpeg: Buffer }> {
  const ratio = photo ? Math.min(3, Math.max(1 / 3, photo.width / photo.height)) : 1.5
  const width = Math.round(ratio >= 1 ? 1200 : 1200 * ratio)
  const height = Math.round(ratio >= 1 ? 1200 / ratio : 1200)
  const icon = 240
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#6b6a68"/>
    <g transform="translate(${(width - icon) / 2} ${(height - icon) / 2}) scale(10)" fill="none" stroke="#d6d4d0" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
    <path d="M7 5h12a2 2 0 0 1 2 2v10M17 19H5a2 2 0 0 1-2-2V7M3.5 16l4.5-4.5 6 6M3 3l18 18"/></g></svg>`
  return { width, height, jpeg: await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer() }
}

// ---------- 查看时的短期缓存 ----------
// 打开一张照片会先后用到尺寸、预览、瓦片。取出的 JPEG 在内存里留一会儿，不写硬盘

const CACHE_MAX = 3
const CACHE_MS = 60_000
const cache = new Map<string, { promise: Promise<RawImage>; timer: NodeJS.Timeout }>()

function drop(key: string) {
  clearTimeout(cache.get(key)?.timer)
  cache.delete(key)
}

/** 同 readRawImage，结果在内存里短期保留；文件改过会重新读 */
export async function loadRawImage(file: string): Promise<RawImage> {
  const st = await fsp.stat(file)
  const key = `${file}\n${st.size}:${st.mtimeMs}`
  const promise = cache.get(key)?.promise ?? readRawImage(file)
  drop(key)
  const timer = setTimeout(() => drop(key), CACHE_MS)
  timer.unref()
  cache.set(key, { promise, timer })
  if (cache.size > CACHE_MAX) drop(cache.keys().next().value!)
  try {
    return await promise
  } catch (e) {
    drop(key)
    throw e
  }
}

/**
 * 照片画面从哪里读：普通照片就是文件路径，RAW 是取出的自带预览图（没有时为占位图）。
 * 凡是要解码原图的地方都先经过这里，sharp 不直接打开 RAW（DNG 会被当成很小的 TIFF 打开，不报错）
 */
export async function imageSource(file: string): Promise<string | Buffer> {
  if (!isRawPath(file)) return file
  const r = await loadRawImage(file)
  return r.preview?.jpeg ?? (await rawPlaceholder(r.photo)).jpeg
}

// ---------- 同名配对 ----------

const DNG = /\.dng$/i
const JPEG = /\.jpe?g$/i

export const isJpegPath = (p: string) => JPEG.test(p)

/** 同一文件夹、去掉扩展名后同名（不分大小写）的比较键。路径为正斜杠 */
export const stemKey = (p: string): string => p.replace(/\.[^./]+$/, '').toLowerCase()

/**
 * 给一批文件配对：JPEG 路径 → 同名 RAW 路径。一张 JPEG 只配一个 RAW：
 * 相机原始格式（ARW 等）优先于 DNG，再按文件名；其余同名 RAW 各自单独成为一张照片，不会消失。
 * 同名 .jpg 与 .jpeg 都在时配按文件名排在前面的那个。HEIC、PNG 等不参与配对。
 */
export function pairRawFiles(files: string[]): Map<string, string> {
  const groups = new Map<string, { jpegs: string[]; raws: string[] }>()
  for (const f of files) {
    const raw = isRawPath(f)
    if (!raw && !JPEG.test(f)) continue
    const k = stemKey(f)
    let g = groups.get(k)
    if (!g) groups.set(k, (g = { jpegs: [], raws: [] }))
    ;(raw ? g.raws : g.jpegs).push(f)
  }
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const pairs = new Map<string, string>()
  for (const { jpegs, raws } of groups.values()) {
    if (!jpegs.length || !raws.length) continue
    raws.sort((a, b) => Number(DNG.test(a)) - Number(DNG.test(b)) || byName(a, b))
    pairs.set(jpegs.sort(byName)[0], raws[0])
  }
  return pairs
}

// ---------- 给界面的数据 ----------

type RawRow = { storageKey?: string | null; rawKey?: string | null; width?: number | null; height?: number | null; exif?: string | null }

export type RawLabels = {
  fileKind: RawKind
  /** 只有 RAW 时照片本身的尺寸（按显示方向）；width / height 是自带预览图的 */
  shotWidth: number | null
  shotHeight: number | null
}

/** 随照片接口给出，界面据此显示标记和分辨率，不自己看扩展名 */
export function rawLabels(row: RawRow): RawLabels {
  const fileKind = rawKindOf(row.storageKey, row.rawKey)
  if (fileKind !== 'raw') return { fileKind, shotWidth: null, shotHeight: null }
  let exif: { ImageWidth?: number; ImageHeight?: number; Orientation?: number } = {}
  try {
    exif = JSON.parse(row.exif || '{}') ?? {}
  } catch {
    // 损坏时按没有记录处理
  }
  const shot = exif.ImageWidth && exif.ImageHeight ? displaySize({ width: exif.ImageWidth, height: exif.ImageHeight }, exif.Orientation) : null
  return { fileKind, shotWidth: shot?.width ?? null, shotHeight: shot?.height ?? null }
}

type FileInfo = { name: string; size: number | null }
export type PhotoFiles = {
  jpg: FileInfo | null
  /** small：自带预览图明显小于照片；preview 为 null 是没有自带预览图；readable 为 false 是文件不在或读不了 */
  raw: (FileInfo & { readable: boolean; preview: Size | null; small: boolean }) | null
  /** 实况照片的视频 */
  video: FileInfo | null
}

/** 查看器「文件」一组：现查文件大小和自带预览图尺寸 */
export async function photoFiles(row: RawRow & { fileSize?: number | null; livePhotoVideoKey?: string | null }): Promise<PhotoFiles> {
  const file = row.rawKey ?? (isRawPath(row.storageKey) ? row.storageKey! : null)
  const jpg = file && !row.rawKey ? null : { name: fileNameOf(row.storageKey), size: row.fileSize ?? null }
  const sizeOf = (f: string) => fsp.stat(f).then((s) => s.size, () => null)
  const video = row.livePhotoVideoKey ? { name: fileNameOf(row.livePhotoVideoKey), size: await sizeOf(row.livePhotoVideoKey) } : null
  if (!file) return { jpg, raw: null, video }
  const size = await sizeOf(file)
  const image = await loadRawImage(file).catch(() => null)
  const preview = image?.preview ? { width: image.preview.width, height: image.preview.height } : null
  return {
    jpg,
    video,
    raw: { name: fileNameOf(file), size, readable: !!image, preview, small: !!(preview && image?.photo && isSmallPreview(preview, image.photo)) },
  }
}
