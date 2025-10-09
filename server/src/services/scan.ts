import { promises as fsp } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { PATHS, IMAGE } from '../config'
import { extractExifData, extractDateTaken, type NeededExif } from './exif'
import { generateThumbnail } from './thumbnail'
import { getDB } from '../db'
import { reverseGeocode } from './geo'
import { MAPBOX } from '../config'

const normalizeKey = (key: string) => key.replace(/^\/+/, '').replace(/\\/g, '/')
const safeJoin = (base: string, key: string) => {
  const resolved = path.resolve(base, key)
  const normalizedBase = path.resolve(base)
  if (!resolved.startsWith(normalizedBase)) throw new Error('Path traversal detected')
  return resolved
}

async function* walk(dir: string): AsyncGenerator<string> {
  const entries = await fsp.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      yield* walk(full)
    } else {
      yield full
    }
  }
}

export type ScanResult = { added: number; updated: number; skipped: number; errors: number }

export async function scanOnce(): Promise<ScanResult> {
  let added = 0, updated = 0, skipped = 0, errors = 0
  const base = PATHS.PHOTOS_BASE_PATH

  for await (const file of walk(base)) {
    const rel = normalizeKey(path.relative(base, file))
    if (!IMAGE.ALLOWED_EXT.test(rel)) continue
    try {
      const buf = await fsp.readFile(file)
      const stat = await fsp.stat(file)
      const storageKey = rel
      const id = crypto.createHash('sha1').update(storageKey).digest('hex')

      const { exif, metadata } = await extractExifData(buf)
      const dateTaken = extractDateTaken(path.basename(file), exif || undefined)
      const width = exif?.ImageWidth || metadata.width || undefined
      const height = exif?.ImageHeight || metadata.height || undefined
      const aspectRatio = width && height ? width / height : undefined

      // Store thumbnails directly under THUMBS_BASE_PATH mirroring original subdirs
      const thumbRel = normalizeKey(rel.replace(/\.[^.]+$/, '.webp'))
      const thumbAbs = safeJoin(PATHS.THUMBS_BASE_PATH, thumbRel)
      await fsp.mkdir(path.dirname(thumbAbs), { recursive: true })
      const { thumbnailBuffer, thumbnailHash } = await generateThumbnail(buf)
      await fsp.writeFile(thumbAbs, thumbnailBuffer)

      const db = getDB()
      const exists = db.prepare('SELECT id FROM photos WHERE id = ?').get(id) as { id: string } | undefined
      let country: string | null = null
      let city: string | null = null
      let locationName: string | null = null
      if (exif?.GPSLongitude != null && exif?.GPSLatitude != null && MAPBOX.TOKEN) {
        const geo = await reverseGeocode(exif.GPSLongitude, exif.GPSLatitude, 'zh')
        country = geo.country ?? null
        city = geo.city ?? null
        locationName = geo.locationName ?? null
      }

      const row = {
        id,
        title: path.basename(file, path.extname(file)),
        description: '',
        width,
        height,
        aspectRatio,
        dateTaken,
        storageKey,
        thumbnailKey: thumbRel,
        fileSize: stat.size,
        lastModified: stat.mtime.toISOString(),
        originalUrl: `/image/${storageKey}`,
        thumbnailUrl: `/thumb/${thumbRel}`,
        thumbnailHash,
        tags: JSON.stringify([]),
        exif: JSON.stringify(exif || {} satisfies NeededExif),
        latitude: exif?.GPSLatitude,
        longitude: exif?.GPSLongitude,
        country,
        city,
        locationName,
        isLivePhoto: 0,
        livePhotoVideoUrl: null,
        livePhotoVideoKey: null,
      }

      if (exists) {
        const stmt = db.prepare(`UPDATE photos SET
          title=@title, description=@description,
          width=@width, height=@height, aspectRatio=@aspectRatio,
          dateTaken=@dateTaken, storageKey=@storageKey, thumbnailKey=@thumbnailKey,
          fileSize=@fileSize, lastModified=@lastModified,
          originalUrl=@originalUrl, thumbnailUrl=@thumbnailUrl, thumbnailHash=@thumbnailHash,
          tags=@tags, exif=@exif, latitude=@latitude, longitude=@longitude,
          country=@country, city=@city, locationName=@locationName,
          isLivePhoto=@isLivePhoto, livePhotoVideoUrl=@livePhotoVideoUrl, livePhotoVideoKey=@livePhotoVideoKey
          WHERE id=@id`)
        stmt.run(row)
        updated++
      } else {
        const keys = Object.keys(row)
        const placeholders = keys.map((k) => `@${k}`).join(',')
        const stmt = db.prepare(`INSERT INTO photos (${keys.join(',')}) VALUES (${placeholders})`)
        stmt.run(row)
        added++
      }
    } catch (e) {
      errors++
      console.error('Scan error for', file, e)
    }
  }

  // Cleanup thumbs for deleted files (optional minimal pass)
  try {
    const db = getDB()
    const rows = db.prepare('SELECT id, storageKey, thumbnailKey FROM photos').all() as any[]
    for (const r of rows) {
      const src = safeJoin(PATHS.PHOTOS_BASE_PATH, r.storageKey)
      if (!fs.existsSync(src)) {
        db.prepare('DELETE FROM photos WHERE id = ?').run(r.id)
        const thumb = safeJoin(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)
        fs.existsSync(thumb) && fs.unlinkSync(thumb)
      }
    }
  } catch (e) {
    // ignore cleanup failures
  }

  return { added, updated, skipped, errors }
}
