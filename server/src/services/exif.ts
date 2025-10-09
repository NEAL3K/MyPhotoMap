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

export async function extractExifData(buffer: Buffer): Promise<{
  exif: NeededExif | null
  metadata: Metadata
}> {
  const metadata = await sharp(buffer).metadata()

  // If no EXIF is embedded, try exiftool on a temp file anyway
  let tmp: string | null = null
  try {
    const tempDir = path.resolve(process.cwd(), 'data/.exif_workdir')
    await mkdir(tempDir, { recursive: true })
    tmp = path.resolve(tempDir, `${crypto.randomUUID()}.img`)
    await writeFile(tmp, buffer)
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
