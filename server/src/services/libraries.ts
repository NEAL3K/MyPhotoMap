import fs from 'node:fs'
import { getDB } from '../db'
import { PATHS } from '../config'
import { escapeKey, normalizeKey, safeJoin } from './scan'
import { recomputeEditDetection } from './editDetection'
import { assignPlaceGroups, resolvePhotos } from './places'

export type LibraryInfo = {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  covers: { id: string; thumbnailUrl: string }[]
}

export type RemoveLibraryResult = {
  removedPhotos: number
  thumbnailsDeleted: number
  previewsDeleted: number
  placeGroupsRemoved: number
}

// 删除文件，不存在或失败都忽略；返回是否实际删掉
function tryUnlink(file: string): boolean {
  try {
    if (!fs.existsSync(file)) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

// 移除图库：只删数据库记录和自己生成的缩略图/预览图，不碰原图
export function removeLibrary(root: string | null): RemoveLibraryResult | null {
  const db = getDB()
  const where = root === null ? 'scanRoot IS NULL' : 'scanRoot = ?'
  const args = root === null ? [] : [root]

  const rows = db.prepare(`SELECT storageKey, thumbnailKey FROM photos WHERE ${where}`).all(...args) as any[]
  if (rows.length === 0) return null

  const removedPhotos = db.transaction(() => db.prepare(`DELETE FROM photos WHERE ${where}`).run(...args).changes)()

  let thumbnailsDeleted = 0
  let previewsDeleted = 0
  for (const r of rows) {
    try {
      if (r.thumbnailKey && tryUnlink(safeJoin(PATHS.THUMBS_BASE_PATH, r.thumbnailKey))) thumbnailsDeleted++
    } catch {
      // 路径异常则跳过
    }
    try {
      if (r.storageKey) {
        const name = escapeKey(normalizeKey(r.storageKey)) + '.jpg'
        if (tryUnlink(safeJoin(PATHS.PREVIEWS_BASE_PATH, name))) previewsDeleted++
      }
    } catch {
      // 路径异常则跳过
    }
  }

  // 被移除的照片可能是别的照片的原片，也可能让地点组变空
  try {
    recomputeEditDetection()
  } catch (e) {
    console.error('[Library] 重算修图判定失败:', e)
  }
  let placeGroupsRemoved = 0
  try {
    placeGroupsRemoved = assignPlaceGroups().removed
  } catch (e) {
    console.error('[Library] 重算地点组失败:', e)
  }
  try {
    resolvePhotos()
  } catch (e) {
    console.error('[Library] 重算地点名失败:', e)
  }

  return { removedPhotos, thumbnailsDeleted, previewsDeleted, placeGroupsRemoved }
}

// 目录名：最后一段；盘符根目录等没有最后一段时用 root 本身
function dirName(root: string): string {
  const parts = root.split('/').filter(Boolean)
  const last = parts[parts.length - 1]
  if (!last || /^[A-Za-z]:$/.test(last) && parts.length === 1) return root
  return last
}

async function isOnline(root: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(root)).isDirectory()
  } catch {
    return false
  }
}

export async function listLibraries(): Promise<LibraryInfo[]> {
  const db = getDB()
  const stats = db.prepare(`
    SELECT scanRoot AS root,
      COUNT(*) AS photoCount,
      COALESCE(SUM(fileSize), 0) AS totalSize,
      MIN(dateTaken) AS dateFrom,
      MAX(dateTaken) AS dateTo,
      SUM(CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN 1 ELSE 0 END) AS gpsCount,
      SUM(CASE WHEN locationName IS NOT NULL AND locationName <> '' THEN 1 ELSE 0 END) AS namedCount,
      SUM(CASE WHEN isEdited = 1 THEN 1 ELSE 0 END) AS editedCount
    FROM photos GROUP BY scanRoot
  `).all() as any[]

  const coverRows = db.prepare(`
    SELECT scanRoot AS root, id, thumbnailUrl FROM (
      SELECT scanRoot, id, thumbnailUrl,
        ROW_NUMBER() OVER (
          PARTITION BY scanRoot
          ORDER BY (dateTaken IS NULL), dateTaken DESC, id
        ) AS rn
      FROM photos
    ) WHERE rn <= 4 ORDER BY root, rn
  `).all() as any[]

  const coverMap = new Map<string | null, { id: string; thumbnailUrl: string }[]>()
  for (const r of coverRows) {
    const list = coverMap.get(r.root) ?? []
    list.push({ id: r.id, thumbnailUrl: r.thumbnailUrl })
    coverMap.set(r.root, list)
  }

  const list: LibraryInfo[] = await Promise.all(stats.map(async (s) => {
    const root: string | null = s.root ?? null
    return {
      root,
      name: root === null ? null : dirName(root),
      online: root === null ? false : await isOnline(root),
      photoCount: s.photoCount,
      totalSize: s.totalSize,
      dateFrom: s.dateFrom ?? null,
      dateTo: s.dateTo ?? null,
      gpsCount: s.gpsCount,
      namedCount: s.namedCount,
      editedCount: s.editedCount,
      covers: coverMap.get(root) ?? [],
    }
  }))

  // 有 root 的按不区分大小写升序，NULL 排最后
  return list.sort((a, b) => {
    if (a.root === null) return 1
    if (b.root === null) return -1
    const x = a.root.toLowerCase()
    const y = b.root.toLowerCase()
    return x < y ? -1 : x > y ? 1 : 0
  })
}
