/**
 * 把旧库里换算过的拍摄时间（UTC）改回钟点，分两步：
 * 1. prepareDB 里：先备份，再只用库里已有的数据在一个事务里改完。钟点确实来自照片里带时区的拍摄时间的，
 *    到这一步就是准的；其余先保持现在显示的钟点，标记 timePending。中途断了整个回滚，下次启动重做。
 * 2. 启动后：从原图补读标记过的照片（只读原图）。逐张提交，断了、硬盘没连上，下次启动或扫描时接着做。
 */
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { markMatchingPending } from './scanMatching'
import { getDB } from '../db'
import { exifOffset, parseOffsetMinutes, takenMs, wallFromDate } from './days'
import { CAPTURE_DATE_TAGS, readCaptureTime } from './captureTime'

export class UpgradeBlockedError extends Error {}

// 旧格式：带 Z 的 UTC 时刻。按值判断，用过旧版本扫描后再升级也能转换
const OLD_ROWS = "dateTaken LIKE '%Z'"
const BACKUP_MARGIN_BYTES = 50 * 1024 * 1024

function hasOldRows(d: Database.Database): boolean {
  if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'photos'").get()) return false
  return !!d.prepare(`SELECT 1 FROM photos WHERE ${OLD_ROWS} LIMIT 1`).get()
}

const freeBytesOf = (dir: string): number => {
  const s = fs.statfsSync(dir)
  return s.bavail * s.bsize
}

/** 需要升级时在数据库旁的 backups/ 里留一份完整备份，返回备份路径；不需要返回 null。磁盘不够或备份失败抛 UpgradeBlockedError */
export function backupBeforeUpgrade(d: Database.Database, dbPath: string, freeBytes: (dir: string) => number = freeBytesOf): string | null {
  if (!hasOldRows(d)) return null
  const dir = path.join(path.dirname(dbPath), 'backups')
  const blocked = (reason: string) =>
    new UpgradeBlockedError(`数据库升级失败：${reason}。照片数据没有改动。处理后重新启动 MyPhotoMap。备份位置：${dir}`)
  const file = path.join(dir, `app-before-capture-time-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite3`)
  const part = `${file}.part`
  try {
    fs.mkdirSync(dir, { recursive: true })
    const size = [dbPath, `${dbPath}-wal`].reduce((n, p) => n + (fs.existsSync(p) ? fs.statSync(p).size : 0), 0)
    // 一份备份，外加升级时改写产生的日志
    const need = size * 2 + BACKUP_MARGIN_BYTES
    const free = freeBytes(dir)
    if (free < need) throw blocked(`磁盘空间不足（需要约 ${Math.ceil(need / 1048576)} MB，剩余 ${Math.floor(free / 1048576)} MB）`)
    d.prepare('VACUUM INTO ?').run(part)
    fs.renameSync(part, file)
  } catch (e: any) {
    if (e instanceof UpgradeBlockedError) throw e
    try { fs.rmSync(part, { force: true }) } catch {}
    throw blocked(`备份失败（${e?.message ?? e}）`)
  }
  console.log(`[upgrade] 升级前已备份数据库：${file}`)
  return file
}

/** 第 1 步：只用库里的数据改成钟点。没有旧格式的行时什么都不做 */
export function upgradeCaptureTimes(d: Database.Database): number {
  if (!hasOldRows(d)) return 0
  const update = d.prepare('UPDATE photos SET dateTaken = ?, tzOffset = ?, tzInferred = 0, timePending = ?, exif = ? WHERE id = ?')
  return d.transaction(() => {
    const rows = d.prepare(`SELECT id, dateTaken, exif FROM photos WHERE ${OLD_ROWS}`).all() as { id: string; dateTaken: string; exif: string | null }[]
    for (const r of rows) {
      const offset = exifOffset(r.exif)
      const min = parseOffsetMinutes(offset)
      const t = Date.parse(r.dateTaken)
      // 与升级前界面显示的钟点一致：记录了时区按它还原，没有按本机时区
      // 原图不在、补读不了时就一直保持这个钟点
      const wall = Number.isNaN(t) ? null : min != null ? new Date(t + min * 60_000).toISOString().slice(0, -1) : wallFromDate(new Date(t))
      update.run(wall, offset, takenFromExif(r.exif, r.dateTaken) ? 0 : 1, stripDateTags(r.exif), r.id)
    }
    return rows.length
  })()
}

/**
 * 旧值是不是照片里带时区的拍摄时间换算来的。只看有没有时区不够：没写日期的照片也可能记了时区，
 * 它的旧值来自文件名或修改时间（按电脑时区换算），要读原图才知道该是几点、有没有时区
 */
function takenFromExif(exif: string | null, dateTaken: string): boolean {
  if (!exif) return false
  try {
    const obj = JSON.parse(exif)
    return obj.DateTimeOriginal === dateTaken && parseOffsetMinutes(obj.OffsetTimeOriginal) != null
  } catch {
    return false
  }
}

// exif JSON 里原来另存着一份换算过的时间，删掉：拍摄时间只有 dateTaken 一处
function stripDateTags(exif: string | null): string | null {
  if (!exif) return exif
  try {
    const obj = JSON.parse(exif)
    for (const k of CAPTURE_DATE_TAGS) delete obj[k]
    return JSON.stringify(obj)
  } catch {
    return exif
  }
}

/**
 * 从原图补读一张：成功返回比较先后用的时刻有没有变；原图不在或读不了返回 null（保持待补读）。
 * 只读原图
 */
export async function refreshCaptureTime(id: string, file: string): Promise<boolean | null> {
  try {
    const db = getDB()
    const stat = fs.statSync(file)
    const { readExifTags } = await import('./exif')
    const next = await readCaptureTime(file, await readExifTags(file), stat.mtime)
    if (!db.open) return null
    const old = db.prepare('SELECT dateTaken, tzOffset FROM photos WHERE id = ? AND timePending = 1').get(id) as { dateTaken: string | null; tzOffset: string | null } | undefined
    if (!old) return false
    db.transaction(() => {
      markMatchingPending()
      db.prepare('UPDATE photos SET dateTaken = @dateTaken, tzOffset = @tzOffset, tzInferred = @tzInferred, timeFromFile = @timeFromFile, timePending = 0 WHERE id = @id').run({ ...next, id })
    })()
    return takenMs(old.dateTaken, old.tzOffset) !== takenMs(next.dateTaken, next.tzOffset) || old.dateTaken !== next.dateTaken
  } catch (e: any) {
    if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') console.warn(`[upgrade] 读取拍摄时间失败 ${file}：${e?.message ?? e}`)
    return null
  }
}

/** 第 2 步：补读所有待补读的照片 */
export async function refreshPendingCaptureTimes(): Promise<{ done: number; left: number; changed: number }> {
  const db = getDB()
  const page = db.prepare(`SELECT rowid AS pos, CASE WHEN timePending=1 THEN id END AS id,
    CASE WHEN timePending=1 THEN storageKey END AS storageKey FROM photos WHERE rowid > ? ORDER BY rowid LIMIT 1024`)
  let pos = Number.MIN_SAFE_INTEGER
  let left = 0
  let done = 0
  let changed = 0
  while (db.open) {
    const rows = page.all(pos) as { pos: number; id: string | null; storageKey: string | null }[]
    for (const r of rows) {
      pos = r.pos
      if (r.id === null) continue
      const res = r.storageKey ? await refreshCaptureTime(r.id, r.storageKey) : null
      if (!db.open) return { done, left, changed: 0 }
      if (res === null) { left++; continue }
      done++
      if (res) changed++
    }
    if (rows.length < 1024) break
    await new Promise(resolve => setImmediate(resolve))
  }
  return { done, left, changed: db.open ? changed : 0 }
}
