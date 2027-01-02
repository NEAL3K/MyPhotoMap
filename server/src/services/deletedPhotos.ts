/**
 * 由软件删除的照片，手动数据保留 30 天：手动成片标记、星级、标签、手动地名（单张和整组），以及相册里的手动加入和移出、人物的确认和更正（那些记录本来就按 id 单独存着）。
 * 30 天内从回收站还原到原处并重新扫描，用回原来的 id，全部接上；到期后一起清除，再还原就是新照片。
 * 文件夹里自己删掉、移除图库的照片不归这里管。
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getDB } from '../db'
import type { RecycleFailure } from './recycleBin'

export const KEEP_DAYS = 30

const has = (sql: string, ...args: unknown[]) => !!getDB().prepare(sql).get(...args)

/** 这个 id 属于一张还在保留期的已删除照片 */
export const isDeletedPhotoId = (id: string): boolean => has('SELECT 1 FROM deleted_photos WHERE photoId = ?', id)

export type FileStamp = { path: string; fileSize: number | null; lastModified: string | null }

/** 一张照片的全部文件：照片本身、同名 RAW、实况视频 */
export const filesOf = (p: { storageKey: string; rawKey: string | null; livePhotoVideoKey: string | null }): string[] =>
  [p.storageKey, p.rawKey, p.livePhotoVideoKey].filter((f): f is string => !!f)

export async function stampOf(file: string): Promise<FileStamp & { failure?: RecycleFailure }> {
  try {
    const s = await fsp.stat(path.normalize(file))
    if (!s.isFile()) return { path: file, fileSize: null, lastModified: null, failure: 'failed' }
    return { path: file, fileSize: s.size, lastModified: s.mtime.toISOString() }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const failure = code === 'ENOENT' || code === 'ENOTDIR' ? 'missing'
      : code === 'EACCES' || code === 'EPERM' ? 'denied'
      : code === 'EBUSY' ? 'in-use' : 'failed'
    return { path: file, fileSize: null, lastModified: null, failure }
  }
}

/** 与照片搬家共用事务。只改路径，保留原文件的大小、修改时间和删除时间。 */
export function moveTrashPaths(remap: (id: string, file: string, retained: boolean) => string | null): void {
  const db = getDB()
  const save = db.prepare('UPDATE trash SET filesAtAdd = ? WHERE photoId = ?')
  const rows = db.prepare('SELECT photoId, filesAtAdd FROM trash WHERE filesAtAdd IS NOT NULL').all() as { photoId: string; filesAtAdd: string }[]
  for (const { photoId, filesAtAdd } of rows) {
    const files: FileStamp[] = JSON.parse(filesAtAdd)
    let changed = false
    for (const file of files) {
      const next = remap(photoId, file.path, false)
      if (!next || next === file.path) continue
      file.path = next
      changed = true
    }
    if (changed) save.run(JSON.stringify(files), photoId)
  }

  // 目标已有还原记录时不能覆盖。
  const move = db.prepare('UPDATE OR IGNORE deleted_files SET path = ? WHERE path = ? AND photoId = ?')
  const retained = db.prepare('SELECT photoId, path FROM deleted_files').all() as { photoId: string; path: string }[]
  for (const file of retained) {
    const next = remap(file.photoId, file.path, true)
    if (next && next !== file.path) move.run(next, file.path, file.photoId)
  }
}

/** 记下一个已放进回收站的文件，还原时凭它认出是哪张照片 */
export function keepDeletedFile(photoId: string, f: FileStamp): void {
  getDB()
    .prepare('INSERT OR REPLACE INTO deleted_files (path, photoId, fileSize, lastModified, deletedAt) VALUES (?, ?, ?, ?, ?)')
    .run(f.path, photoId, f.fileSize, f.lastModified, new Date().toISOString())
}

/** 照片的记录要删了：先把写在那一行上的手动数据留一份。在删 photos 那一行之前调用 */
export function keepDeletedPhoto(photoId: string): void {
  const db = getDB()
  const row = db.prepare('SELECT storageKey AS path, fileSize, lastModified FROM photos WHERE id = ?').get(photoId) as FileStamp | undefined
  if (!row) return
  db.prepare(
    `INSERT OR REPLACE INTO deleted_photos (photoId, portfolioPick, rating, userTags, placeOverride, placeGroupId, groupName, deletedAt,
       manualLat, manualLng, manualName, manualCity, manualCountry, gpsArea, placeNameMode)
     SELECT p.id, p.portfolioPick, p.rating, p.userTags, p.placeOverride, p.placeGroupId, g.overrideName, ?,
       p.manualLat, p.manualLng, p.manualName, p.manualCity, p.manualCountry, p.gpsArea, p.placeNameMode
     FROM photos p LEFT JOIN place_groups g ON g.id = p.placeGroupId WHERE p.id = ?`,
  ).run(new Date().toISOString(), photoId)
  if (!has('SELECT 1 FROM deleted_files WHERE path = ? AND photoId = ?', row.path, photoId)) keepDeletedFile(photoId, row)
}

/** 新出现的文件是不是刚删除的某张照片还原回来的：路径、大小、修改时间都要对得上。是就返回原来的 id */
export async function deletedPhotoOf(files: (string | null)[], claimed: Set<string>): Promise<string | null> {
  const find = getDB().prepare(
    'SELECT f.photoId, f.fileSize, f.lastModified FROM deleted_files f JOIN deleted_photos d ON d.photoId = f.photoId WHERE f.path = ? AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id = f.photoId)',
  )
  for (const file of files) {
    const kept = file ? (find.get(file) as { photoId: string; fileSize: number | null; lastModified: string | null } | undefined) : undefined
    if (!kept) continue
    const now = await stampOf(file!)
    // 并行读取时另一份文件可能也已查到这个编号。最后一次 await 之后同步认领，不能等写库。
    if (now.fileSize != null && now.fileSize === kept.fileSize && now.lastModified === kept.lastModified && !claimed.has(kept.photoId)) {
      claimed.add(kept.photoId)
      return kept.photoId
    }
  }
  return null
}

// 先接回手动坐标再分组。原组仍在时优先回到原组，扫描仍会检查距离。
export function applyDeletedMarks(photoId: string): void {
  getDB().prepare(
    `UPDATE photos SET (portfolioPick, rating, userTags, placeOverride, manualLat, manualLng, manualName, manualCity, manualCountry, gpsArea, placeGroupId) =
       (SELECT d.portfolioPick, d.rating, d.userTags, d.placeOverride, d.manualLat, d.manualLng, d.manualName, d.manualCity, d.manualCountry, d.gpsArea, g.id
        FROM deleted_photos d LEFT JOIN place_groups g ON g.id = d.placeGroupId WHERE d.photoId = photos.id)
     WHERE id = ? AND id IN (SELECT photoId FROM deleted_photos)`,
  ).run(photoId)
}

/** 分好地点组之后：原来的组已经随照片删空的，把整组手动地名写到新组上；还原完的保留记录不再需要，删掉 */
export function finishRestores(): void {
  const db = getDB()
  db.transaction(() => {
    db.prepare(
      `UPDATE place_groups SET overrideName = (SELECT d.groupName FROM deleted_photos d JOIN photos p ON p.id = d.photoId WHERE p.placeGroupId = place_groups.id AND d.groupName IS NOT NULL LIMIT 1)
       WHERE overrideName IS NULL AND id IN (
         SELECT p.placeGroupId FROM deleted_photos d JOIN photos p ON p.id = d.photoId
         WHERE d.groupName IS NOT NULL AND NOT EXISTS (SELECT 1 FROM place_groups g WHERE g.id = d.placeGroupId))`,
    ).run()
    // 分组会清空单张的组名例外。只在原组或重建的同名组里接回，不能套用到别的组。
    db.prepare(
      `UPDATE photos AS p SET placeNameMode = d.placeNameMode
       FROM deleted_photos d, place_groups g
       WHERE p.id = d.photoId AND p.placeGroupId = g.id AND d.placeNameMode IS NOT NULL
         AND (g.id = d.placeGroupId OR (g.overrideName IS d.groupName AND NOT EXISTS (SELECT 1 FROM place_groups old WHERE old.id = d.placeGroupId)))`,
    ).run()
    db.prepare('DELETE FROM deleted_files WHERE photoId IN (SELECT d.photoId FROM deleted_photos d JOIN photos p ON p.id = d.photoId)').run()
    db.prepare('DELETE FROM deleted_photos WHERE photoId IN (SELECT id FROM photos)').run()
  })()
}

/**
 * 清除过了保留期的：保留的手动数据、相册里的手动加入和移出、人物的确认和更正、移动记录、手动选的封面。首屏显示或监听满 10 秒后、每天一次、每次扫描开始时各清一次。
 * 返回清除的照片数
 */
export function purgeDeletedPhotos(): number {
  const db = getDB()
  const before = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString()
  return db.transaction(() => {
    // 照片已经在库里的（还原了一半）不能动它的相册记录
    const ids = db.prepare('SELECT photoId FROM deleted_photos WHERE deletedAt <= ? AND photoId NOT IN (SELECT id FROM photos)').pluck().all(before) as string[]
    for (const sql of [
      'DELETE FROM album_photos WHERE photoId = ?',
      'DELETE FROM album_move_items WHERE moveId IN (SELECT id FROM album_moves WHERE photoId = ?)',
      'DELETE FROM album_moves WHERE photoId = ?',
      'UPDATE albums SET coverPhotoId = NULL WHERE coverPhotoId = ?',
      'DELETE FROM compare_ignored WHERE ? IN (photoA, photoB)',
      'DELETE FROM ocr_corrections WHERE photoId = ?',
      'DELETE FROM face_marks WHERE photoId = ?',
      'DELETE FROM scene_exclusions WHERE photoId = ?',
      'DELETE FROM people_undone_marks WHERE photoId = ?',
      'DELETE FROM people_op_crops WHERE photoId = ?',
      'DELETE FROM deleted_files WHERE photoId = ?',
      'DELETE FROM deleted_photos WHERE photoId = ?',
    ]) {
      const s = db.prepare(sql)
      for (const id of ids) s.run(id)
    }
    // 两个文件分开删除时，各自的保留期从实际删除当天算起。
    db.prepare('DELETE FROM deleted_files WHERE deletedAt <= ?').run(before)
    return ids.length
  })()
}
