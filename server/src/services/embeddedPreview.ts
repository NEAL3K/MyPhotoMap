/**
 * 相机写在 JPEG 里的小预览图（约 1616×1080），扫描时拿它做缩略图，不必读完整张原图。
 * 位置记在 MPF 段（CIPA DC-007）里，只读文件开头和预览图这两小段。
 * 任何一处对不上都返回 null，由调用方照旧读原图。
 */
import { promises as fsp } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import sharp from 'sharp'
import { displaySize, withOrientation, type Size } from './raw'
import type { EditSignals, extractExifData } from './exif'
import { tagDate } from './captureTime'
import { EDITING_SOFTWARE_RE } from './editDetection'
import { THUMB_WIDTH } from './thumbnail'

// Exif 段最多 64 KB，MPF 段紧跟其后
const HEAD_BYTES = 256 * 1024
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024
// 长宽比例允许的误差：1616×1080 和 3:2 的原图本来就差 0.25%
const RATIO_TOLERANCE = 0.01
// MPF 的图像类型：大缩略图（VGA、全高清两档）。手机的亮度增益图、全景、多视角也用 MPF，类型不同，不能当预览
const LARGE_THUMBNAIL = [0x010001, 0x010002]

/** 小图能不能代替原图做缩略图：短边够缩略图用，比例和原图一致（两者方向要相同） */
export function fitsThumbnail(preview: Size, photo: Size): boolean {
  if (Math.min(preview.width, preview.height) < THUMB_WIDTH) return false
  return Math.abs((preview.width / preview.height) / (photo.width / photo.height) - 1) <= RATIO_TOLERANCE
}

/** 文件里 MPF 登记的大缩略图的位置；没有返回空数组 */
export function mpfPreviews(head: Buffer): { offset: number; bytes: number }[] {
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return []
  for (let i = 2; i + 8 <= head.length && head[i] === 0xff; ) {
    const marker = head[i + 1]
    if (marker === 0xff) { i++; continue } // 填充字节
    if (marker === 0xda) return []
    const end = i + 2 + head.readUInt16BE(i + 2)
    if (marker === 0xe2 && head.toString('latin1', i + 4, i + 8) === 'MPF\0') {
      try {
        return readMpf(head, i + 8, Math.min(end, head.length))
      } catch {
        return [] // 结构损坏，读越界
      }
    }
    i = end
  }
  return []
}

function readMpf(head: Buffer, base: number, end: number) {
  const seg = head.subarray(base, end)
  const le = seg.toString('latin1', 0, 2) === 'II'
  const u16 = (p: number) => (le ? seg.readUInt16LE(p) : seg.readUInt16BE(p))
  const u32 = (p: number) => (le ? seg.readUInt32LE(p) : seg.readUInt32BE(p))
  const ifd = u32(4)
  const out: { offset: number; bytes: number }[] = []
  for (let n = 0; n < u16(ifd); n++) {
    const entry = ifd + 2 + n * 12
    if (u16(entry) !== 0xb002) continue
    const list = u32(entry + 8)
    // 每张图 16 字节：属性、大小、相对 MPF 头的位置；第 1 张是照片本身
    for (let p = list + 16; p + 16 <= list + u32(entry + 4); p += 16) {
      if (LARGE_THUMBNAIL.includes(u32(p) & 0xffffff)) out.push({ bytes: u32(p + 4), offset: base + u32(p + 8) })
    }
  }
  return out
}

/** 留下过后期软件痕迹的照片：预览图可能还是修改前的画面 */
function wasEdited(s: EditSignals, tags: Record<string, unknown>): boolean {
  if (s.crsHasSettings || s.crsProcessVersion || s.xmpHistory || s.derivedFrom || s.creatorTool) return true
  if (s.software && EDITING_SOFTWARE_RE.test(s.software)) return true
  // 只比 EXIF 里的当地钟点。两边都按零时区算差值，不受单侧时区或本机夏令时影响。
  const modified = tagDate(tags.ModifyDate)?.wall
  const taken = tagDate(tags.DateTimeOriginal)?.wall
  return !!modified && !!taken && Math.abs(Date.parse(modified + 'Z') - Date.parse(taken + 'Z')) > 60_000
}

const sameIcc = (a?: Buffer, b?: Buffer): boolean => (a && b ? a.equals(b) : !a && !b)

/**
 * 读 JPEG 自带的小预览图，方向已按原图写进去；没有合适的返回 null。
 * 读不到照片信息时，无法核对修图记录和方向，交给原图解码。
 */
export async function readEmbeddedPreview(
  file: string,
  { metadata: photo, exif, editSignals, tags }: Awaited<ReturnType<typeof extractExifData>>,
): Promise<Buffer | null> {
  if (photo.format !== 'jpeg' || !tags || wasEdited(editSignals, tags)) return null
  const orientation = exif?.Orientation || photo.orientation || 1
  let handle: FileHandle | undefined
  try {
    handle = await fsp.open(file, 'r')
    const head = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    for (const p of mpfPreviews(head.subarray(0, bytesRead))) {
      if (p.bytes < 4 || p.bytes > MAX_PREVIEW_BYTES) continue
      const jpeg = Buffer.alloc(p.bytes)
      if ((await handle.read(jpeg, 0, p.bytes, p.offset)).bytesRead < p.bytes || jpeg.readUInt16BE(0) !== 0xffd8) continue
      const meta = await sharp(jpeg).metadata()
      const size = { width: meta.width, height: meta.height }
      if (meta.channels !== 3 || !sameIcc(photo.icc, meta.icc)) continue
      if (fitsThumbnail(displaySize(size, orientation), displaySize(photo, orientation))) return withOrientation(jpeg, orientation)
    }
  } catch (e) {
    console.warn(`[Scan] 读不出自带预览图，改读原图：${(e as Error).message}`)
  } finally {
    await handle?.close().catch(() => {})
  }
  return null
}
