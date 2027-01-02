import { getDB } from '../db'
import type { AiPicture } from './ai/contracts'
import { matchMarks, type Box } from './faceGroup'
import { bumpFaces, fromVector, getFaceModel, placeFaces, setFaceModel } from './people'
import { broadcastEvent } from './websocket'

export type FoundFace = { box: Box; score: number; vec: Float32Array; crop: Buffer | null }
type Frame = Omit<AiPicture, 'jpeg'>
export const staged = (model: string) => 'pending:' + model

/** 只写派生数据。暂存中的脸没有归属，不更新任何人工记录。 */
function store(photoId: string, model: string, fingerprint: string, pic: Frame, found: FoundFace[]) {
  const db = getDB()
  db.prepare('DELETE FROM faces WHERE photoId = ? AND model = ?').run(photoId, model)
  const add = db.prepare('INSERT INTO faces (photoId, model, x, y, w, h, score, embedding, crop) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const ids = found.map(f => Number(add.run(photoId, model, f.box.x, f.box.y, f.box.w, f.box.h, f.score, fromVector(f.vec), f.crop).lastInsertRowid))
  db.prepare('INSERT OR REPLACE INTO face_scans (photoId, model, fingerprint, source, width, height, error, scannedAt) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
    .run(photoId, model, fingerprint, pic.source, pic.width, pic.height, new Date().toISOString())
  return ids
}

export function stageFaces(photoId: string, model: string, fingerprint: string, pic: Frame, found: FoundFace[]) {
  store(photoId, staged(model), fingerprint, pic, found)
}

/** MT 增量识别。原图变化后按同一模型的特征接回，换服务只能按未变画面的位置接回。 */
export function saveFaces(photoId: string, model: string, fingerprint: string, pic: Frame, found: FoundFace[]): number[] {
  return getDB().transaction(() => {
    const ids = store(photoId, model, fingerprint, pic, found)
    getDB().prepare('DELETE FROM face_scans WHERE photoId=? AND model=? AND error IS NOT NULL').run(photoId, staged(model))
    bind(photoId, model, fingerprint)
    bumpFaces()
    return ids
  })()
}

function bind(photoId: string, model: string, fingerprint: string) {
  const db = getDB()
  const marks = db.prepare('SELECT id,x,y,w,h,fingerprint,model,embedding FROM face_marks WHERE photoId=? AND x IS NOT NULL')
    .all(photoId) as (Box & { id: number; fingerprint: string | null; model: string | null; embedding: Buffer | null })[]
  if (!marks.length) return
  const faces = db.prepare('SELECT id,x,y,w,h,embedding FROM faces WHERE photoId=? AND model=?').all(photoId, model) as (Box & { id: number; embedding: Buffer })[]
  const vec = (b: Buffer) => new Float32Array(Uint8Array.from(b).buffer)
  const matched = matchMarks(marks.map(m => ({ ...m, box: m, vec: m.embedding && vec(m.embedding) })),
    faces.map(f => ({ box: f, vec: vec(f.embedding) })), fingerprint, model)
  const link = db.prepare('UPDATE faces SET markId=?, personId=NULL WHERE id=?')
  const settle = db.prepare(`UPDATE face_marks AS m SET lost=0,x=f.x,y=f.y,w=f.w,h=f.h,fingerprint=?,model=f.model,
    embedding=f.embedding,crop=COALESCE(f.crop,m.crop) FROM faces f WHERE m.id=? AND f.id=?`)
  const lose = db.prepare('UPDATE face_marks SET lost=1 WHERE id=?')
  for (const m of marks) {
    const i = matched.get(m.id)
    if (i === undefined) {
      // 不改旧框、头像、归属或排除。零散人脸和大图都能复核，切回原服务仍可对位。
      lose.run(m.id)
    } else {
      link.run(m.id, faces[i].id)
      settle.run(fingerprint, m.id, faces[i].id)
    }
  }
}

/** 在激活事务中只替换本轮成功的照片。切回缓存时按最新人工记录重新对位。 */
export function publishFaces(model: string, selected: string[], deferGrouping = false) {
  const db = getDB()
  const switching = getFaceModel() !== model
  if (!switching && !selected.length) return
  const ids = JSON.stringify(selected)
  const inBatch = 'photoId IN (SELECT value FROM json_each(?))'
  if (selected.length) {
    for (const table of ['faces', 'face_scans']) {
      db.prepare(`DELETE FROM ${table} WHERE model=? AND ${inBatch}`).run(model, ids)
      db.prepare(`UPDATE ${table} SET model=? WHERE model=? AND ${inBatch}`).run(model, staged(model), ids)
    }
  }
  const where = switching ? 'model=?' : 'model=? AND ' + inBatch
  const args = switching ? [model] : [model, ids]
  if (switching) {
    // 旧服务的自动归属可能已被另一服务下的拆分、改派或排除推翻。
    db.prepare('UPDATE faces SET markId=NULL,personId=NULL WHERE model=?').run(model)
    setFaceModel(model)
  }
  const rows = db.prepare(`SELECT photoId,fingerprint FROM face_scans s WHERE ${where} AND error IS NULL
    AND EXISTS (SELECT 1 FROM face_marks m WHERE m.photoId=s.photoId AND m.x IS NOT NULL)`).all(...args) as { photoId: string; fingerprint: string }[]
  for (const r of rows) bind(r.photoId, model, r.fingerprint)
  db.prepare(`UPDATE face_scans SET needsGrouping=1 WHERE ${where} AND error IS NULL`).run(...args)
  bumpFaces()
  if (!deferGrouping) queueMicrotask(groupInBackground)
}

// 分组沿用原来的时间片，不在激活事务里做全库两两比对。重启时从未分完的照片继续。
let grouping: Promise<void> | undefined
export function groupPublished() {
  return grouping ??= Promise.resolve().then(groupPending)
}

// 后台整理失败只记日志；主动刷新时让调用方收到错误。
export function groupInBackground() {
  void groupPublished().catch(() => console.warn('[Faces] 人物分组失败，下次刷新或重启后重试'))
}

/** 启动时通常没有待整理项。分段检查，发现后仍走已有的全组排序和整理。 */
export async function resumeGrouping() {
  const db = getDB()
  const model = getFaceModel()
  const page = db.prepare(`SELECT rowid AS pos, needsGrouping=1 AND model=? AS pending
    FROM face_scans WHERE rowid>? ORDER BY rowid LIMIT 1024`)
  let pos = Number.MIN_SAFE_INTEGER
  while (db.open && getFaceModel() === model) {
    const rows = page.all(model, pos) as { pos: number; pending: number }[]
    if (rows.some(row => row.pending)) return groupInBackground()
    if (rows.length < 1024) return
    pos = rows[rows.length - 1].pos
    await new Promise(resolve => setImmediate(resolve))
  }
}

async function groupPending() {
  try {
    const db = getDB()
    for (;;) {
      const model = getFaceModel()
      const rows = db.prepare('SELECT photoId,scannedAt FROM face_scans WHERE model=? AND needsGrouping=1')
        .all(model) as { photoId: string; scannedAt: string }[]
      if (!rows.length) break
      const ids = db.prepare(`SELECT f.id FROM face_scans s CROSS JOIN faces f ON f.photoId=s.photoId AND s.model=f.model
        WHERE s.model=? AND s.needsGrouping=1 ORDER BY score DESC, f.id`).pluck().all(model) as number[]
      await placeFaces(ids, { scope: new Set(rows.map(r => r.photoId)), cancelled: () => getFaceModel() !== model })
      if (getFaceModel() !== model) continue
      const done = db.prepare('UPDATE face_scans SET needsGrouping=0 WHERE model=? AND photoId=? AND scannedAt=?')
      for (let i = 0; i < rows.length; i += 256) {
        const batch = rows.slice(i, i + 256)
        db.transaction(() => { for (const r of batch) done.run(model, r.photoId, r.scannedAt) })()
        if (i + batch.length < rows.length) await new Promise(resolve => setImmediate(resolve))
      }
      broadcastEvent({ type: 'people-changed' })
    }
  } finally {
    grouping = undefined
  }
}
