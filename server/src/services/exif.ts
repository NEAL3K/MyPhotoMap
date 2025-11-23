import crypto from 'node:crypto'
import path from 'node:path'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import sharp, { type Metadata } from 'sharp'
import { exiftool } from 'exiftool-vendored'

export interface NeededExif {
  DateTimeOriginal?: string
  DateTimeDigitized?: string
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

const formatDate = (d?: string) => (d ? new Date(d).toISOString() : undefined)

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
    console.log('metadata',metadata)

    try {
      const tags = await exiftool.read(input)
      // console.log('tags',tags)

      const exif: NeededExif = {
        DateTimeOriginal: formatDate(tags.DateTimeOriginal as any),
        DateTimeDigitized: formatDate(tags.DateTimeDigitized as any),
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
      DateTimeOriginal: formatDate(tags.DateTimeOriginal as any),
      DateTimeDigitized: formatDate(tags.DateTimeDigitized as any),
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

export function extractDateTaken(fileName: string, exif?: NeededExif | null): string {
  if (exif?.DateTimeOriginal) return exif.DateTimeOriginal
  const base = path.basename(fileName)
  const m = base.match(/(\d{4}-\d{2}-\d{2})/)
  if (m) return new Date(m[1]).toISOString()
  return new Date().toISOString()
}
