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

// 只統一路徑分隔符，不移除開頭的斜杠（Mac需要）
const normalizeKey = (key: string) => key.replace(/\\/g, '/')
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

export async function scanOnce(folderPath?: string): Promise<ScanResult> {
  let added = 0, updated = 0, skipped = 0, errors = 0
  const base = folderPath ? folderPath : PATHS.PHOTOS_BASE_PATH

  for await (const file of walk(base)) {
    // 使用完整絕對路徑作為唯一標識，支持多磁盤
    const absPath = normalizeKey(file)
    if (!IMAGE.ALLOWED_EXT.test(absPath)) continue
    try {
      const buf = await fsp.readFile(file)
      const stat = await fsp.stat(file)

      // 存儲鍵使用完整路徑，確保跨磁盤唯一性
      const storageKey = absPath
      const id = crypto.createHash('sha1').update(storageKey).digest('hex')

      const { exif, metadata } = await extractExifData(buf)
      const dateTaken = extractDateTaken(path.basename(file), exif || undefined)
      const width = exif?.ImageWidth || metadata.width || undefined
      const height = exif?.ImageHeight || metadata.height || undefined
      const aspectRatio = width && height ? width / height : undefined

      // Store thumbnails with a safe filename based on absolute path
      // 將完整路徑轉換為安全的文件名，保留所有路徑信息
      const thumbName = absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '.webp')
      const thumbAbs = path.join(PATHS.THUMBS_BASE_PATH, thumbName)
      await fsp.mkdir(path.dirname(thumbAbs), { recursive: true })

      console.log('生成縮略圖:', {
        原始路徑: file,
        絕對路徑: absPath,
        縮略圖名稱: thumbName,
        縮略圖路徑: thumbAbs
      })

      const { thumbnailBuffer, thumbnailHash } = await generateThumbnail(buf)
      await fsp.writeFile(thumbAbs, thumbnailBuffer)

      // 使用原始文件路徑，不複製文件
      const originalUrl = `/local-image/${encodeURIComponent(absPath)}`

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
        thumbnailKey: thumbName,
        fileSize: stat.size,
        lastModified: stat.mtime.toISOString(),
        originalUrl,
        thumbnailUrl: `/thumb/${thumbName}`,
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
