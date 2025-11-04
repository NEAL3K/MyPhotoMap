import { promises as fsp } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { PATHS, IMAGE, MAPBOX } from '../config'
import { extractExifData, extractDateTaken, type NeededExif } from './exif'
import { generateThumbnail } from './thumbnail'
import { getDB } from '../db'
import { reverseGeocode } from './geo'
// MAPBOX 已合并至上方的 config 导入

// 只統一路徑分隔符，不移除開頭的斜杠（Mac需要）
const normalizeKey = (key: string) => key.replace(/\\/g, '/')
const safeJoin = (base: string, key: string) => {
  const resolved = path.resolve(base, key)
  const normalizedBase = path.resolve(base)
  if (!resolved.startsWith(normalizedBase)) throw new Error('Path traversal detected')
  return resolved
}

async function* walk(dir: string): AsyncGenerator<string> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      const full = path.join(dir, e.name)
      try {
        if (e.isDirectory()) {
          yield* walk(full)
        } else {
          yield full
        }
      } catch (error: any) {
        // 跳過無法訪問的子目錄，繼續處理其他文件
        console.warn(`無法訪問 ${full}:`, error.message)
        continue
      }
    }
  } catch (error: any) {
    // 如果無法讀取目錄，記錄錯誤但不中斷整個掃描
    console.error(`無法讀取目錄 ${dir}:`, error.message)
    // 生成器結束，不會yield任何內容
  }
}

export type ScanResult = {
  added: number
  updated: number
  skippedFiles: number
  existingPhotos: number
  errors: number
  cleaned: number
  // 新增: 详细文件记录
  fileDetails?: {
    added: string[]
    updated: string[]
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

export async function scanOnce(
  folderPath?: string,
  progressCallback?: ProgressCallback
): Promise<ScanResult> {
  let added = 0, updated = 0, skippedFiles = 0, existingPhotos = 0, errors = 0, cleaned = 0
  const base = folderPath ? folderPath : PATHS.PHOTOS_BASE_PATH

  // 收集详细文件名
  const addedFiles: string[] = []
  const updatedFiles: string[] = []
  const existingFiles: string[] = []
  const skippedFilesList: string[] = []
  const errorFiles: string[] = []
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
  const allFiles: string[] = []
  for await (const file of walk(base)) {
    allFiles.push(file)
  }

  const totalFiles = allFiles.length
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

  // 第二遍：处理文件并报告进度
  for (const file of allFiles) {
    processedFiles++
    // 使用完整絕對路徑作為唯一標識，支持多磁盤
    const absPath = normalizeKey(file)
    const fileName = path.basename(file)
    if (!IMAGE.ALLOWED_EXT.test(absPath)) {
      skippedFiles++
      skippedFilesList.push(fileName)
      reportProgress('scanning', file)
      continue
    }
    try {
      // 先讀取 stat，便於與資料庫比對，避免不必要處理
      const stat = await fsp.stat(file)

      // 存儲鍵使用完整路徑，確保跨磁盤唯一性
      const storageKey = absPath
      const id = crypto.createHash('sha1').update(storageKey).digest('hex')

      // 預計縮略圖文件名與路徑（由絕對路徑轉義）
      const expectedThumbName = absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '.webp')
      const expectedThumbAbs = path.join(PATHS.THUMBS_BASE_PATH, expectedThumbName)

      // 如資料庫已存在且文件未變更，且縮略圖仍存在 => 跳過
      const db = getDB()
      const existing = db.prepare('SELECT id, fileSize, lastModified, thumbnailKey FROM photos WHERE id = ?').get(id) as { id: string, fileSize: number, lastModified: string, thumbnailKey?: string } | undefined
      const sameMeta = existing && existing.fileSize === stat.size && existing.lastModified === stat.mtime.toISOString()
      const existingThumbName = existing?.thumbnailKey || expectedThumbName
      const hasThumb = fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, existingThumbName))
      if (existing && sameMeta && hasThumb) {
        existingPhotos++
        existingFiles.push(fileName)
        reportProgress('scanning', file)
        continue
      }

      // 需要處理（新增或變更）：再讀文件與提取 EXIF
      const buf = await fsp.readFile(file)
      const { exif, metadata } = await extractExifData(buf)
      const dateTaken = extractDateTaken(path.basename(file), exif || undefined)
      let width = exif?.ImageWidth || metadata.width || undefined
      let height = exif?.ImageHeight || metadata.height || undefined

      // 處理 EXIF Orientation：如果照片需要旋轉90°或270°，交換寬高
      // Orientation 值說明：
      // 1: 正常 (0°)
      // 3: 旋轉180°
      // 6: 順時針旋轉90° (需要交換寬高)
      // 8: 逆時針旋轉90° (需要交換寬高)
      // 5,7: 翻轉+旋轉 (需要交換寬高)
      const orientation = exif?.Orientation || 1
      if ([5, 6, 7, 8].includes(orientation)) {
        // 交換寬高以反映旋轉後的實際尺寸
        ;[width, height] = [height, width]
      }

      const aspectRatio = width && height ? width / height : undefined

      // Store thumbnails with a safe filename based on absolute path
      // 將完整路徑轉換為安全的文件名，保留所有路徑信息
      const thumbName = expectedThumbName
      const thumbAbs = expectedThumbAbs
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

      // 复用已获取的 db，并根据 earlier existing 判断是否存在
      const exists = existing ? ({ id } as { id: string }) : undefined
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
        updatedFiles.push(fileName)
      } else {
        const keys = Object.keys(row)
        const placeholders = keys.map((k) => `@${k}`).join(',')
        const stmt = db.prepare(`INSERT INTO photos (${keys.join(',')}) VALUES (${placeholders})`)
        stmt.run(row)
        added++
        addedFiles.push(fileName)
      }
    } catch (e) {
      errors++
      errorFiles.push(fileName)
      console.error('Scan error for', file, e)
      // 即使出错也要报告进度
      reportProgress('scanning', file)
      continue
    }

    // 报告进度（成功处理的文件）
    reportProgress('scanning', file)
  }

  // Cleanup for deleted files within the scanned folder only (no global cleanup)
  console.log('[Scan] Step 3: Cleanup - checking for deleted files...')
  try {
    const db = getDB()
    // Normalize scanned base to forward slashes for prefix checks
    const baseAbs = path.resolve(base)
    const baseNorm = normalizeKey(baseAbs)

    // 优化：使用 LIKE 查询，只获取当前文件夹下的记录
    // 注意：需要转义 LIKE 通配符 (%, _)
    const likePattern = baseNorm.replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
    const rows = db.prepare('SELECT id, storageKey, thumbnailKey FROM photos WHERE storageKey LIKE ?').all(likePattern) as any[]

    console.log(`[Scan] Cleanup: Found ${rows.length} records to check`)

    for (const r of rows) {
      const rawKey: string = r.storageKey
      // Resolve to absolute path; tolerate old records that may be relative
      let absKey = normalizeKey(rawKey)
      if (!path.isAbsolute(absKey)) {
        absKey = normalizeKey(path.resolve(baseAbs, absKey))
      }
      // Double-check the prefix (LIKE might match more than we want)
      if (!absKey.startsWith(baseNorm)) continue
      // Check existence using the absolute key directly (no PHOTOS_BASE_PATH dependency)
      const fsPath = path.normalize(absKey)
      if (!fs.existsSync(fsPath)) {
        db.prepare('DELETE FROM photos WHERE id = ?').run(r.id)
        try {
          const thumb = safeJoin(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)
          if (fs.existsSync(thumb)) {
            fs.unlinkSync(thumb)
            cleaned++
            cleanedFiles.push(path.basename(rawKey))
          }
        } catch {
          // ignore thumb cleanup failures
        }
      }
    }
    console.log(`[Scan] Cleanup completed: ${cleaned} files cleaned`)
  } catch (e) {
    console.error('[Scan] Cleanup error:', e)
    // ignore cleanup failures
  }

  console.log('[Scan] All steps completed')

  // 报告完成
  reportProgress('complete')

  return {
    added,
    updated,
    skippedFiles,
    existingPhotos,
    errors,
    cleaned,
    fileDetails: {
      added: addedFiles,
      updated: updatedFiles,
      existingPhotos: existingFiles,
      skippedFiles: skippedFilesList,
      errors: errorFiles,
      cleaned: cleanedFiles
    }
  }
}
