import fs from 'node:fs'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB, getSetting, setSetting } from '../db'
import { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } from '../utils/cacheNames'
import { normalizeKey } from '../utils/keys'

/**
 * 缓存文件命名一次性迁移：从旧的「路径转义名」迁到「照片 id 名」（cacheNaming = 'id-v1'）。
 *
 * 规则：
 * - 完成后在 settings 写 cacheNaming = 'id-v1'，以后启动跳过。
 * - 旧文件在、新文件不在 → 同目录 renameSync。
 * - 新文件已在（上次中断过）→ 不动文件，只更新库。
 * - 旧文件也不在 → 只把库里的 key / URL 改成新名（文件原本缺失，交给「补齐」）。
 * - 同一个旧文件名被 2 张及以上照片引用（撞名）→ 无法确定归属，删掉该旧文件，库里各自改成新名（由用户在「补齐」里补齐）。
 * - 磁盘上未被任何照片引用的旧文件：不删，只在日志里写数量。
 * - 按批（500 张）一个事务更新数据库；标记最后写入，所以中途崩溃下次启动重跑可续做。
 */

export const CACHE_NAMING_SETTING_KEY = 'cacheNaming'
export const CACHE_NAMING_VERSION = 'id-v1'
const BATCH_SIZE = 500

// 私有的旧路径转义算法，仅用于本次迁移
const legacyEscapeKey = (absPath: string) => absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '')
const stripThumbsPrefix = (key: string) => normalizeKey(key).replace(/^thumbs\//, '')
const fold = (name: string) => (process.platform === 'win32' ? name.toLowerCase() : name)

const withQueryOf = (oldUrl: string | null, base: string) => {
  const i = oldUrl ? oldUrl.indexOf('?') : -1
  return i >= 0 ? base + oldUrl!.slice(i) : base
}

type Category = 'thumbs' | 'miniThumbs' | 'previews' | 'screenPreviews'

type PhotoRow = {
  id: string
  storageKey: string | null
  mimeType: string | null
  originalUrl: string | null
  thumbnailKey: string | null
  thumbnailUrl: string | null
  miniThumbnailKey: string | null
  miniThumbnailUrl: string | null
  previewKey: string | null
  previewUrl: string | null
}

type FileEntry = {
  photoId: string
  /** 去掉可能的 thumbs/ 前缀后的旧文件名 */
  oldName: string
  /** 库里原来的规范化 key（可能带 thumbs/ 前缀），用于兼容旧文件实际放在 thumbs/ 子目录的情况 */
  oldRaw: string
  newName: string
}

export type CacheMigrationResult = {
  skipped: boolean
  totalPhotos: number
  updatedPhotos: number
  renamedFiles: number
  collidingFilesDeleted: number
  collidingPhotos: number
  unreferencedFiles: number
}

function tryUnlink(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false
    fs.unlinkSync(filePath)
    return true
  } catch {
    return false
  }
}

function findOldFile(baseDir: string, entry: FileEntry): string | null {
  const primary = path.join(baseDir, entry.oldName)
  if (fs.existsSync(primary)) return primary
  if (entry.oldRaw !== entry.oldName) {
    const rawPath = path.join(baseDir, entry.oldRaw)
    if (fs.existsSync(rawPath)) return rawPath
  }
  return null
}

function countUnreferenced(baseDir: string, knownNewNames: Set<string>): number {
  let count = 0
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(dir, e.name), r)
      else if (!knownNewNames.has(fold(r))) count++
    }
  }
  walk(baseDir, '')
  return count
}

function migrateCategory(
  label: Category,
  baseDir: string,
  entries: FileEntry[],
  collidingPhotoIds: Set<string>,
): { renamed: number; collidingDeleted: number } {
  // 按旧文件名（Windows 不区分大小写）分组，找出被 >= 2 张照片引用的撞名文件
  const groups = new Map<string, FileEntry[]>()
  for (const e of entries) {
    if (fold(e.oldName) === fold(e.newName) && e.oldRaw === e.oldName) continue
    const k = fold(e.oldName)
    let list = groups.get(k)
    if (!list) groups.set(k, (list = []))
    list.push(e)
  }

  let renamed = 0
  let collidingDeleted = 0

  for (const list of groups.values()) {
    if (list.length >= 2) {
      // 撞名：不把旧文件分给任何一张，删掉所有对应的旧文件
      const deletedPaths = new Set<string>()
      for (const e of list) {
        collidingPhotoIds.add(e.photoId)
        for (const rel of [e.oldName, e.oldRaw]) {
          const p = path.join(baseDir, rel)
          const pk = fold(path.resolve(p))
          if (deletedPaths.has(pk)) continue
          deletedPaths.add(pk)
          if (tryUnlink(p)) collidingDeleted++
        }
      }
      continue
    }

    const e = list[0]
    const newAbs = path.join(baseDir, e.newName)
    if (fs.existsSync(newAbs)) continue // 新文件已在（上次中断过）：不动文件

    const oldAbs = findOldFile(baseDir, e)
    if (!oldAbs) continue // 旧文件也不在：交给「补齐」

    try {
      fs.mkdirSync(path.dirname(newAbs), { recursive: true })
      fs.renameSync(oldAbs, newAbs)
      renamed++
    } catch (err) {
      console.warn(`[CacheMigration] 重命名失败 (${label}) ${oldAbs} -> ${newAbs}:`, err)
    }
  }

  return { renamed, collidingDeleted }
}

export function migrateCacheNaming(): CacheMigrationResult {
  if (getSetting(CACHE_NAMING_SETTING_KEY) === CACHE_NAMING_VERSION) {
    return {
      skipped: true,
      totalPhotos: 0,
      updatedPhotos: 0,
      renamedFiles: 0,
      collidingFilesDeleted: 0,
      collidingPhotos: 0,
      unreferencedFiles: 0,
    }
  }

  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, storageKey, mimeType, originalUrl,
              thumbnailKey, thumbnailUrl,
              miniThumbnailKey, miniThumbnailUrl,
              previewKey, previewUrl
       FROM photos`,
    )
    .all() as PhotoRow[]

  const entriesByCat: Record<Category, FileEntry[]> = {
    thumbs: [],
    miniThumbs: [],
    previews: [],
    screenPreviews: [],
  }
  const newNamesByCat: Record<Category, Set<string>> = {
    thumbs: new Set(),
    miniThumbs: new Set(),
    previews: new Set(),
    screenPreviews: new Set(),
  }

  type DbUpdate = {
    id: string
    originalUrl: string | null
    thumbnailKey: string | null
    thumbnailUrl: string | null
    miniThumbnailKey: string | null
    miniThumbnailUrl: string | null
    previewKey: string | null
    previewUrl: string | null
  }
  const dbUpdates: DbUpdate[] = []

  for (const r of rows) {
    let changed = false

    let nextThumbKey = r.thumbnailKey
    let nextThumbUrl = r.thumbnailUrl
    if (r.thumbnailKey) {
      const oldRaw = normalizeKey(r.thumbnailKey)
      const oldName = stripThumbsPrefix(oldRaw)
      const newName = thumbFileName(r.id)
      entriesByCat.thumbs.push({ photoId: r.id, oldName, oldRaw, newName })
      newNamesByCat.thumbs.add(fold(newName))
      nextThumbKey = newName
      nextThumbUrl = r.thumbnailUrl ? withQueryOf(r.thumbnailUrl, `/thumb/${newName}`) : r.thumbnailUrl
      if (nextThumbKey !== r.thumbnailKey || nextThumbUrl !== r.thumbnailUrl) changed = true
    }

    let nextMiniKey = r.miniThumbnailKey
    let nextMiniUrl = r.miniThumbnailUrl
    if (r.miniThumbnailKey) {
      const oldRaw = normalizeKey(r.miniThumbnailKey)
      const oldName = stripThumbsPrefix(oldRaw)
      const newName = miniThumbFileName(r.id)
      entriesByCat.miniThumbs.push({ photoId: r.id, oldName, oldRaw, newName })
      newNamesByCat.miniThumbs.add(fold(newName))
      nextMiniKey = newName
      nextMiniUrl = r.miniThumbnailUrl ? withQueryOf(r.miniThumbnailUrl, `/mini-thumb/${newName}`) : r.miniThumbnailUrl
      if (nextMiniKey !== r.miniThumbnailKey || nextMiniUrl !== r.miniThumbnailUrl) changed = true
    }

    let nextPreviewKey = r.previewKey
    let nextPreviewUrl = r.previewUrl
    if (r.previewKey) {
      const oldRaw = normalizeKey(r.previewKey)
      const oldName = stripThumbsPrefix(oldRaw)
      const newName = screenPreviewFileName(r.id)
      entriesByCat.screenPreviews.push({ photoId: r.id, oldName, oldRaw, newName })
      newNamesByCat.screenPreviews.add(fold(newName))
      nextPreviewKey = newName
      nextPreviewUrl = r.previewUrl ? withQueryOf(r.previewUrl, `/screen/${encodeURIComponent(newName)}`) : r.previewUrl
      if (nextPreviewKey !== r.previewKey || nextPreviewUrl !== r.previewUrl) changed = true
    }

    let nextOriginalUrl = r.originalUrl
    const heicBacked = !!r.originalUrl && r.originalUrl.startsWith('/preview/')
    if (r.mimeType === 'image/heic' || heicBacked) {
      const newName = heicPreviewFileName(r.id)
      newNamesByCat.previews.add(fold(newName))
      if (r.storageKey) {
        const oldName = legacyEscapeKey(normalizeKey(r.storageKey)) + '.jpg'
        entriesByCat.previews.push({ photoId: r.id, oldName, oldRaw: oldName, newName })
      }
      if (heicBacked) {
        nextOriginalUrl = withQueryOf(r.originalUrl, `/preview/${encodeURIComponent(newName)}`)
        if (nextOriginalUrl !== r.originalUrl) changed = true
      }
    }

    if (changed) {
      dbUpdates.push({
        id: r.id,
        originalUrl: nextOriginalUrl,
        thumbnailKey: nextThumbKey,
        thumbnailUrl: nextThumbUrl,
        miniThumbnailKey: nextMiniKey,
        miniThumbnailUrl: nextMiniUrl,
        previewKey: nextPreviewKey,
        previewUrl: nextPreviewUrl,
      })
    }
  }

  // 先处理文件（非撞名改名、撞名删除），再分批事务更新数据库：
  // 即使任何时刻中断，下次重跑也不会把撞名旧文件误分给某一张。
  const collidingPhotoIds = new Set<string>()
  const dirs: Record<Category, string> = {
    thumbs: PATHS.THUMBS_BASE_PATH,
    miniThumbs: PATHS.MINI_THUMBS_BASE_PATH,
    previews: PATHS.PREVIEWS_BASE_PATH,
    screenPreviews: PATHS.SCREEN_PREVIEWS_BASE_PATH,
  }
  let renamedFiles = 0
  let collidingFilesDeleted = 0
  for (const cat of ['thumbs', 'miniThumbs', 'previews', 'screenPreviews'] as const) {
    const res = migrateCategory(cat, dirs[cat], entriesByCat[cat], collidingPhotoIds)
    renamedFiles += res.renamed
    collidingFilesDeleted += res.collidingDeleted
  }

  const updateStmt = db.prepare(`UPDATE photos SET
    originalUrl = @originalUrl,
    thumbnailKey = @thumbnailKey, thumbnailUrl = @thumbnailUrl,
    miniThumbnailKey = @miniThumbnailKey, miniThumbnailUrl = @miniThumbnailUrl,
    previewKey = @previewKey, previewUrl = @previewUrl
    WHERE id = @id`)
  const applyBatch = db.transaction((batch: DbUpdate[]) => {
    for (const u of batch) updateStmt.run(u)
  })
  for (let i = 0; i < dbUpdates.length; i += BATCH_SIZE) {
    applyBatch(dbUpdates.slice(i, i + BATCH_SIZE))
  }

  let unreferencedFiles = 0
  for (const cat of ['thumbs', 'miniThumbs', 'previews', 'screenPreviews'] as const) {
    unreferencedFiles += countUnreferenced(dirs[cat], newNamesByCat[cat])
  }

  setSetting(CACHE_NAMING_SETTING_KEY, CACHE_NAMING_VERSION)

  console.log(
    `[CacheMigration] 缓存命名迁移完成（${CACHE_NAMING_VERSION}）：` +
      `照片 ${rows.length} 张，更新记录 ${dbUpdates.length} 张，改名文件 ${renamedFiles} 个，` +
      `撞名照片 ${collidingPhotoIds.size} 张（删除旧文件 ${collidingFilesDeleted} 个），未引用旧文件 ${unreferencedFiles} 个（已保留）`,
  )

  return {
    skipped: false,
    totalPhotos: rows.length,
    updatedPhotos: dbUpdates.length,
    renamedFiles,
    collidingFilesDeleted,
    collidingPhotos: collidingPhotoIds.size,
    unreferencedFiles,
  }
}
