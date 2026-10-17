import crypto from 'node:crypto'
import path from 'node:path'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import sharp, { type Metadata } from 'sharp'
import { exiftool } from 'exiftool-vendored'

export interface NeededExif {
  DateTimeOriginal?: string
  DateTimeDigitized?: string
  CreateDate?: string
  DateCreated?: string
  CreationTime?: string
  OffsetTime?: string
  OffsetTimeOriginal?: string
  OffsetTimeDigitized?: string
  ImageWidth?: number
  ImageHeight?: number
  GPSLatitude?: number
  GPSLongitude?: number
  Orientation?: number
  Make?: string
  Model?: string
  LensMake?: string
  LensModel?: string
  ColorSpace?: string
  ExposureTime?: number
  FNumber?: number
  ISO?: number
  FocalLength?: number
}

// 安全格式化日期：支持 ExifDateTime / ExifDate / string，无效时返回 undefined 而不是抛错
const formatDate = (d?: unknown): string | undefined => {
  if (!d) return undefined
  try {
    const anyD = d as any
    const raw = typeof d === 'string' ? d : (anyD.toISOString?.() ?? anyD.toString?.())
    if (!raw) return undefined
    const t = new Date(raw)
    return Number.isNaN(t.getTime()) ? undefined : t.toISOString()
  } catch {
    return undefined
  }
}

function inferColorSpace(metadata: Metadata): string | undefined {
  if (metadata.space) {
    const sp = String(metadata.space)
    switch (sp) {
      case 'srgb':
        return 'sRGB'
      case 'rgb16':
        return 'RGB'
      case 'cmyk':
        return 'CMYK'
      case 'lab':
        return 'Lab'
      case 'xyz':
        return 'XYZ'
      case 'b-w':
      case 'grey16':
        return 'Grayscale'
    }
  }
  if (metadata.format) {
    const fmt = metadata.format.toLowerCase()
    if (['jpeg', 'jpg', 'png', 'webp', 'bmp', 'gif'].includes(fmt)) return 'sRGB'
    if (['heic', 'heif'].includes(fmt)) return 'Display P3'
  }
  return undefined
}

/**
 * 按 sharp 读到的真实内容判断 MIME 类型（不看扩展名）
 * heif 容器需再看 compression：hevc => HEIC，av1 => AVIF
 */
export function detectMimeType(metadata: Metadata): string | undefined {
  const fmt = metadata.format
  if (!fmt) return undefined
  if (fmt === 'heif') {
    if (metadata.compression === 'av1') return 'image/avif'
    if (metadata.compression === 'hevc') return 'image/heic'
    return 'image/heif'
  }
  const map: Record<string, string> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    tiff: 'image/tiff',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
  }
  return map[fmt]
}

/**
 * 提取EXIF数据和元数据
 * @param input - 可以是Buffer或文件路径
 * - 文件路径模式：直接读取，无需临时文件（性能优化）
 * - Buffer模式：向后兼容，使用临时文件
 */
export async function extractExifData(input: Buffer | string): Promise<{
  exif: NeededExif | null
  metadata: Metadata
}> {
  // 路径模式：直接从文件读取，避免临时文件I/O
  if (typeof input === 'string') {
    const metadata = await sharp(input).metadata()

    try {
      const tags = await exiftool.read(input)
      // console.log('tags',tags)

      const exif: NeededExif = {
        DateTimeOriginal: formatDate(tags.DateTimeOriginal),
        DateTimeDigitized: formatDate(tags.DateTimeDigitized),
        CreateDate: formatDate((tags as any).CreateDate),
        DateCreated: formatDate((tags as any).DateCreated),
        CreationTime: formatDate((tags as any).CreationTime),
        OffsetTime: (tags as any).OffsetTime,
        OffsetTimeOriginal: (tags as any).OffsetTimeOriginal,
        OffsetTimeDigitized: (tags as any).OffsetTimeDigitized,
        ImageWidth: (tags as any).ExifImageWidth || metadata.width,
        ImageHeight: (tags as any).ExifImageHeight || metadata.height,
        GPSLatitude: (tags as any).GPSLatitude,
        GPSLongitude: (tags as any).GPSLongitude,
        Orientation: (tags as any).Orientation,
        Make: (tags as any).Make,
        Model: (tags as any).Model,
        LensMake: (tags as any).LensMake,
        LensModel: (tags as any).LensModel,
        ColorSpace: inferColorSpace(metadata),
        ExposureTime: (tags as any).ExposureTime,
        FNumber: (tags as any).FNumber,
        ISO: (tags as any).ISO,
        FocalLength: (tags as any).FocalLength,
      }

      return { exif, metadata }
    } catch {
      // fallback with minimal info
      const exif: NeededExif = {
        ImageWidth: metadata.width,
        ImageHeight: metadata.height,
        ColorSpace: inferColorSpace(metadata),
      }
      return { exif, metadata }
    }
  }

  // Buffer模式：保持向后兼容，使用临时文件
  const metadata = await sharp(input).metadata()

  let tmp: string | null = null
  try {
    const tempDir = path.resolve(process.cwd(), 'data/.exif_workdir')
    await mkdir(tempDir, { recursive: true })
    tmp = path.resolve(tempDir, `${crypto.randomUUID()}.img`)
    await writeFile(tmp, input)
    const tags = await exiftool.read(tmp)

    const exif: NeededExif = {
      DateTimeOriginal: formatDate(tags.DateTimeOriginal),
      DateTimeDigitized: formatDate(tags.DateTimeDigitized),
      CreateDate: formatDate((tags as any).CreateDate),
      DateCreated: formatDate((tags as any).DateCreated),
      CreationTime: formatDate((tags as any).CreationTime),
      OffsetTime: (tags as any).OffsetTime,
      OffsetTimeOriginal: (tags as any).OffsetTimeOriginal,
      OffsetTimeDigitized: (tags as any).OffsetTimeDigitized,
      ImageWidth: (tags as any).ExifImageWidth || metadata.width,
      ImageHeight: (tags as any).ExifImageHeight || metadata.height,
      GPSLatitude: (tags as any).GPSLatitude,
      GPSLongitude: (tags as any).GPSLongitude,
      Orientation: (tags as any).Orientation,
      Make: (tags as any).Make,
      Model: (tags as any).Model,
      LensMake: (tags as any).LensMake,
      LensModel: (tags as any).LensModel,
      ColorSpace: inferColorSpace(metadata),
    }

    return { exif, metadata }
  } catch {
    // fallback with minimal info
    const exif: NeededExif = {
      ImageWidth: metadata.width,
      ImageHeight: metadata.height,
      ColorSpace: inferColorSpace(metadata),
    }
    return { exif, metadata }
  } finally {
    if (tmp) await unlink(tmp).catch(() => {})
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

// 按本地时间构造并校验各字段范围，无效返回 undefined
function buildLocalDate(y: number, mo: number, d: number, h = 0, mi = 0, sec = 0): string | undefined {
  if (y < 1990 || y > new Date().getFullYear() + 1) return undefined
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return undefined
  const dt = new Date(y, mo - 1, d, h, mi, sec)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined
  return dt.toISOString()
}

/** 从文件名解析时间（按本地时间解释），失败返回 undefined */
export function parseDateFromFileName(fileName: string): string | undefined {
  const base = path.basename(fileName)
  const n = (s?: string) => (s ? Number(s) : 0)
  let m: RegExpMatchArray | null
  // 2025_04_15_00_36(_ss)
  m = base.match(/(?<!\d)(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})(?:_(\d{2}))?(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  // 20230105_205200 / 20230105-205200
  m = base.match(/(?<!\d)(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  // 2024-03-13 (可带 HH.mm.ss / HH-mm-ss / HH:mm:ss)
  m = base.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[ _T](\d{2})[.\-:](\d{2})(?:[.\-:](\d{2}))?)?(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  return undefined
}

// 拍摄时间回退顺序：EXIF/XMP/PNG 日期 → 文件名 → 文件修改时间 → 当前时间
// 不使用文件创建/访问时间（复制文件时会被改掉）
export function extractDateTaken(fileName: string, exif?: NeededExif | null, mtime?: Date): string {
  const tags = ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'DateCreated', 'CreationTime'] as const
  for (const k of tags) {
    const v = exif?.[k]
    if (v) return v
  }
  const fromName = parseDateFromFileName(fileName)
  if (fromName) return fromName
  if (mtime && !Number.isNaN(mtime.getTime())) return mtime.toISOString()
  return new Date().toISOString()
}
