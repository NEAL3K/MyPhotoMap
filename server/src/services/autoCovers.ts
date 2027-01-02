import { getDB } from '../db'
import { ApiError } from '../utils/apiError'

export const COVER_HISTORY_LIMIT = 128
export function coverHistory(ids: unknown): string[] | undefined {
  if (ids === undefined) return
  if (!Array.isArray(ids) || ids.length > COVER_HISTORY_LIMIT ||
      ids.some(id => typeof id !== 'string' || !id || id.length > 128)) {
    throw new ApiError(400, '封面预览记录无效')
  }
  return ids
}

export type CoverRow = { slot: number; priority: number; photoId: string }
type Kind = 'album' | 'library'

const pending = new WeakMap<ReturnType<typeof getDB>, Map<string, CoverRow[]>>()
function retries() {
  const db = getDB()
  if (!pending.has(db)) pending.set(db, new Map())
  return pending.get(db)!
}

export function hasPending(kind: Kind, owner: string) {
  return retries().has(kind + owner)
}

export function retryCovers(kind: Kind, owner: string) {
  const changes = retries().get(kind + owner)
  if (!changes) return
  const version = dataVersion()
  const saved = savedCovers(kind, owner, false)
  const available = changes.filter(r => !saved.some(s => s.slot === r.slot && s.priority === r.priority)
    && getDB().prepare('SELECT 1 FROM photos WHERE id=?').get(r.photoId))
  retries().delete(kind + owner)
  if (available.length) saveMissing(kind, owner, available, version)
}

export function savedCovers(kind: Kind, owner: string, pendingToo = true) {
  const rows = getDB().prepare('SELECT slot, priority, photoId FROM auto_covers WHERE kind=? AND owner=? ORDER BY slot, priority')
    .all(kind, owner) as CoverRow[]
  const pendingRows = pendingToo && retries().get(kind + owner)
  if (pendingRows) {
    for (const r of pendingRows) if (!rows.some(s => s.slot === r.slot && s.priority === r.priority)) rows.push(r)
  }
  return rows
}

export function replaceSlot(kind: Kind, owner: string, slot: number, rows: CoverRow[]) {
  const db = getDB()
  db.prepare('DELETE FROM auto_covers WHERE kind=? AND owner=? AND slot=?').run(kind, owner, slot)
  const add = db.prepare('INSERT INTO auto_covers VALUES (?, ?, ?, ?, ?)')
  for (const r of rows) add.run(kind, owner, slot, r.priority, r.photoId)
}

// 先保留全部手选，再分配主图和备用，避免前面的空位抢走后面仍有效的照片。
export function resolveSlots(size: number, rows: CoverRow[], valid: Set<string>, pins: Map<number, string>) {
  const slots = new Map<number, string>()
  const used = new Set<string>()
  function take(slot: number, id: string) {
    if (!slots.has(slot) && !used.has(id) && valid.has(id)) {
      slots.set(slot, id)
      used.add(id)
    }
  }
  for (const [slot, id] of pins) take(slot, id)
  for (const priority of [0, 1]) {
    for (const r of rows) if (r.priority === priority) take(r.slot, r.photoId)
  }
  const holes = Array.from({ length: size }, (_, i) => i).filter(i => !slots.has(i))
  const changes: CoverRow[] = []
  for (const r of rows) {
    if (r.priority && !rows.some(p => p.slot === r.slot && !p.priority)) changes.push({ ...r, priority: 0 })
  }
  function fill(slot: number, photoId: string) {
    if (used.has(photoId)) return
    const primary = rows.find(r => r.slot === slot && !r.priority)
    const priority = primary && !valid.has(primary.photoId) ? 1 : 0
    changes.push({ slot, priority, photoId })
    slots.set(slot, photoId)
    used.add(photoId)
  }
  return { slots, used, holes, changes, fill }
}

export const dataVersion = () => getDB().pragma('data_version', { simple: true })

// 选图不持有写锁。其他连接先提交则重新读取，锁忙时本次仅展示，下一次再试。
export function saveMissing(kind: Kind, owner: string, changes: CoverRow[], version: unknown) {
  if (!changes.length) return true
  const db = getDB()
  const timeout = db.pragma('busy_timeout', { simple: true })
  try {
    db.pragma('busy_timeout = 0')
    return db.transaction(() => {
      if (version !== dataVersion()) return false
      const put = db.prepare('INSERT OR REPLACE INTO auto_covers VALUES (?, ?, ?, ?, ?)')
      for (const r of changes) {
        if (!r.priority) replaceSlot(kind, owner, r.slot, [r])
        else put.run(kind, owner, r.slot, r.priority, r.photoId)
      }
      retries().delete(kind + owner)
      return true
    }).immediate()
  } catch (e: any) {
    if (!String(e.code).startsWith('SQLITE_BUSY')) throw e
    retries().set(kind + owner, changes)
    return true
  } finally {
    db.pragma(`busy_timeout = ${timeout}`)
  }
}
