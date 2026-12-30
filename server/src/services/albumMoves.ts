import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { albumWriteTime, asBody, checkIds, createAlbum, DAMAGED_ALBUM_FILTER, getAlbum, getRow, MAX_IDS, membershipSql, parseStoredFilter, splitKnown, type AlbumSummary } from './albums'
import { filterToSql } from './photoFilter'
import { collectMatchChanges, movePhotoVersion } from './albumMoveSchema'

/**
 * 拆分：把一本相册里的照片放进另一本相册（新建的，或已有的）。
 *   - 复制（copy）：目标相册对这些照片记「手动加入」，原相册不动；
 *   - 移动（move）：目标相册记「手动加入」，原相册记「手动移出」，并给每张照片记一条移动记录（album_moves），
 *     说明它从哪本移到了哪本、移动之前两本相册里各是什么状态。撤销这次移动靠这条记录：
 *     原相册恢复这张，目标相册里由这次移动加进来的这张一起去掉。
 *
 * 两边的手动记录和移动记录使用同一个时间戳。按次撤销还要核对原始成员、照片版本、条件和后续改动，
 * 单看时间无法识别同一时刻的不同操作，也无法发现中途改过又改回的记录。
 * 整个拆分在一个事务里完成，新建目标相册也在里面：失败时什么都不留下。
 */

type ModeRow = { mode: number; addedAt: string }
type MoveRow = {
  id: number
  photoId: string
  fromAlbumId: number
  toAlbumId: number
  fromPrevMode: number | null
  fromPrevAddedAt: string | null
  toPrevMode: number | null
  toPrevAddedAt: string | null
  movedAt: string
}

export type SplitResult = {
  album: AlbumSummary // 目标相册（新建的或已有的）
  created: boolean
  changed: number // 实际放进目标相册的张数
  skipped: string[] // 没有处理的照片 id：库里没有的，或本来就不在原相册里的
  undo?: { firstId: number; count: number; signature: string } // 仅移动返回，原样交给 undoSplit
}

/** 拆分。input: { ids, action: 'move' | 'copy', to: 目标相册 id | { name, description? }（新建） } */
export function splitPhotos(sourceId: number, input: unknown): SplitResult {
  // 成员检查和写入同一事务，避免读完后另一个连接改了相册。
  return getDB().transaction(() => split(sourceId, input)).immediate()
}

function split(sourceId: number, input: unknown): SplitResult {
  const body = asBody(input)
  const action = body.action
  if (action !== 'move' && action !== 'copy') throw new ApiError(400, 'action 必须是 move 或 copy')

  const source = getRow(sourceId)
  const to = body.to
  let existingId: number | null = null
  let newFields: Record<string, unknown> | null = null
  if (typeof to === 'number') {
    if (!Number.isInteger(to) || to <= 0) throw new ApiError(400, '目标相册 id 必须是正整数')
    if (to === sourceId) throw new ApiError(400, '目标不能是这本相册自己')
    getRow(to) // 目标不存在就 404
    existingId = to
  } else if (to && typeof to === 'object' && !Array.isArray(to)) {
    newFields = to as Record<string, unknown>
  } else {
    throw new ApiError(400, 'to 必须是目标相册的 id，或新相册的 { name, description }')
  }

  const { known, unknown } = splitKnown(checkIds(body.ids))
  const db = getDB()
  // 只处理现在确实在原相册里的照片：记一条「从原相册移走」的记录，前提是它本来就在里面
  const m = membershipSql(sourceId, parseStoredFilter(source.filter))
  const isMember = db.prepare(`SELECT 1 FROM photos p WHERE ${m.where} AND p.id = ?`)
  const members: string[] = []
  const skipped = [...unknown]
  for (const id of known) (isMember.get(...m.params, id) ? members : skipped).push(id)
  if (!members.length) throw new ApiError(400, '选中的照片都不在这本相册里')

  const target = newFields ? createAlbum({ name: newFields.name, description: newFields.description }) : null
  const targetId = target ? target.id : (existingId as number)
  const now = albumWriteTime()
  const prev = db.prepare('SELECT mode, addedAt FROM album_photos WHERE albumId = ? AND photoId = ?')
  const upsert = db.prepare(
    'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt',
  )
  const record = db.prepare(
    'INSERT INTO album_moves (photoId, fromAlbumId, toAlbumId, fromPrevMode, fromPrevAddedAt, toPrevMode, toPrevAddedAt, movedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  let firstId = 0
  for (const id of members) {
    const toPrev = prev.get(targetId, id) as ModeRow | undefined
    const fromPrev = prev.get(sourceId, id) as ModeRow | undefined
    upsert.run(targetId, id, 1, now)
    if (action === 'move') {
      upsert.run(sourceId, id, -1, now)
      const result = record.run(id, sourceId, targetId, fromPrev?.mode ?? null, fromPrev?.addedAt ?? null, toPrev?.mode ?? null, toPrev?.addedAt ?? null, now)
      if (!firstId) firstId = Number(result.lastInsertRowid)
    }
  }
  const touch = db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?')
  touch.run(now, targetId)
  if (action === 'move') touch.run(now, sourceId)
  const result: SplitResult = { album: getAlbum(targetId), created: !!target, changed: members.length, skipped }
  if (firstId) result.undo = saveBatch({ firstId, count: members.length, fromAlbumId: sourceId, toAlbumId: targetId, movedAt: now })
  return result
}

// 相册 id 均为正数。0 只表示单纯移出，无目标相册。
export function beginRemoval(albumId: number, known: string[], movedAt: string) {
  const db = getDB()
  // CLI 也可排除当前未收录的照片。这类操作撤销时只清除移出记录，不能当成早期记录手动加入。
  const insert = db.prepare(`
    INSERT INTO album_moves(photoId,fromAlbumId,toAlbumId,fromPrevMode,fromPrevAddedAt,movedAt)
    SELECT p.id, ?, 0, s.mode, s.addedAt, ? FROM photos p
    LEFT JOIN album_photos s ON s.albumId=? AND s.photoId=p.id
    WHERE p.id=? AND (s.mode IS NULL OR s.mode=1)
  `)
  let firstId = 0
  let count = 0
  for (const id of known) {
    const result = insert.run(albumId, movedAt, albumId, id)
    if (!result.changes) continue
    if (!count) firstId = Number(result.lastInsertRowid)
    count++
  }
  return () => {
    if (count) saveBatch({ firstId, count, fromAlbumId: albumId, toAlbumId: 0, movedAt })
  }
}

function saveBatch(batch: Batch) {
  const db = getDB()
  const { firstId, count } = batch
  db.prepare('UPDATE album_moves SET batchId=? WHERE id BETWEEN ? AND ?').run(firstId, firstId, firstId + count - 1)
  const current = inspectBatch(batch)
  if (!current) throw new ApiError(409, DAMAGED_ALBUM_FILTER)
  const { rows, digest, kept, proof } = current
  if (rows.length !== count || rows.some((r, i) => r.id !== firstId + i)) throw new ApiError(409, reasons.record)
  db.prepare(`INSERT INTO album_move_batches(firstId, count, fromAlbumId, toAlbumId, movedAt, kept, digest)
    VALUES (@firstId, @count, @fromAlbumId, @toAlbumId, @movedAt, @kept, @digest)`).run({ ...batch, kept, digest })
  saveItems(firstId, rows, proof)
  return receipt({ ...batch, digest })
}

function saveItems(firstId: number, rows: MoveRow[], proof: (r: MoveRow) => string) {
  const insert = getDB().prepare('INSERT INTO album_move_items(moveId,batchId,photoId,digest) VALUES (?,?,?,?)')
  for (const row of rows) insert.run(row.id, firstId, row.photoId, proof(row))
}

// 上一版只保存整次摘要。仅在整次仍可核实时为每张单独留证，不能为已失效的批次补猜。
export function upgradeMoveItems() {
  const db = getDB()
  const invalid = db.prepare("UPDATE album_move_batches SET invalid='record' WHERE firstId=?")
  const next = db.prepare('SELECT * FROM album_move_batches WHERE firstId>? AND invalid IS NULL ORDER BY firstId LIMIT 100')
  let cursor = 0
  for (;;) {
    const batches = next.all(cursor) as StoredBatch[]
    if (!batches.length) break
    for (const b of batches) {
      cursor = b.firstId
      if (db.prepare('SELECT 1 FROM albums a JOIN albums t ON t.id=? WHERE a.id=?').get(b.toAlbumId, b.fromAlbumId)) {
        const old = inspectBatch(b)
        if (old && old.digest === b.digest && old.kept === b.kept && old.rows.length === b.count) {
          saveItems(b.firstId, old.rows, old.proof)
          continue
        }
      }
      invalid.run(b.firstId)
    }
  }
}

const ACTIVE_SOURCE = 'JOIN album_photos s ON s.albumId = m.fromAlbumId AND s.photoId = m.photoId AND s.mode = -1 AND s.addedAt = m.movedAt'

type Batch = { firstId: number; count: number; fromAlbumId: number; toAlbumId: number; movedAt: string }
type StoredBatch = Batch & { digest: string; kept: number; invalid: string | null }
const reasons: Record<string, string> = {
  target: '目标相册已删除',
  filter: '相册收纳条件已更改',
  match: '照片与收纳条件的匹配结果已变化',
  photo: '照片已更改或移出图库',
  member: '相册收录已更改',
  record: '移动记录不完整',
  mixed: '照片有不同的变更',
}
const conflict = (reason = 'record') => new ApiError(409, `${reasons[reason] || reasons.record}，无法撤销这次移动`)

// 持久化的是移动时的完整快照摘要。立即撤销和重新打开抽屉都只签发当前连接可用的凭据。
const keys = new WeakMap<ReturnType<typeof getDB>, Buffer>()
export function signAlbumChange(parts: unknown[]) {
  const db = getDB()
  let key = keys.get(db)
  if (!key) {
    key = randomBytes(32)
    keys.set(db, key)
  }
  return createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex')
}

function receipt({ firstId, count, digest }: Batch & { digest: string }) {
  const signature = signAlbumChange([firstId, count, digest])
  return { firstId, count, signature }
}

function moveHash(from: string | null, to: string | null | undefined, value: unknown) {
  return createHash('sha256').update(JSON.stringify([from, to, value])).digest('hex')
}

function inspectBatch({ firstId, count, fromAlbumId, toAlbumId, movedAt }: Batch) {
  const db = getDB()
  const source = getRow(fromAlbumId)
  const target = toAlbumId ? getRow(toAlbumId) : null
  let sourceFilter, targetFilter
  try {
    sourceFilter = parseStoredFilter(source.filter)
    targetFilter = parseStoredFilter(target?.filter ?? null)
  } catch {
    return null // 中间版本升级时保留损坏记录，不补签；数据库读写异常仍向外抛出
  }
  const from = filterToSql(sourceFilter)
  const to = filterToSql(targetFilter)
  // 不绑定目录。同路径重扫沿用 id 时，仍核对扫描保存的文件信息和带内容版本的缩略图地址。
  const rows = db.prepare(`
    SELECT m.id, m.photoId, m.fromAlbumId, m.toAlbumId, m.fromPrevMode, m.fromPrevAddedAt,
           m.toPrevMode, m.toPrevAddedAt, m.movedAt, ${movePhotoVersion.map(c => 'p.' + c).join(', ')},
           CASE WHEN ${from.where} THEN 1 ELSE 0 END AS fromMatch,
           CASE WHEN ${to.where} THEN 1 ELSE 0 END AS toMatch
    FROM album_moves m JOIN photos p ON p.id = m.photoId
    ${ACTIVE_SOURCE}
    LEFT JOIN album_photos t ON t.albumId = m.toAlbumId AND t.photoId = m.photoId AND t.mode = 1 AND t.addedAt = m.movedAt
    WHERE m.batchId = ? AND (m.toAlbumId=0 OR t.photoId IS NOT NULL) ORDER BY m.id
  `).all(...from.params, ...to.params, firstId) as (MoveRow & { fromMatch: number; toMatch: number })[]
  const matching = rows.filter(r => r.id >= firstId && r.id < firstId + count &&
    r.fromAlbumId === fromAlbumId && r.toAlbumId === toAlbumId && r.movedAt === movedAt)
  const existing = (r: typeof rows[number]) => r.toPrevMode === 1 || (r.toPrevMode === null && targetFilter && r.toMatch)
  const kept = matching.filter(existing).length
  // 保留旧摘要的序列化顺序，供升级时核对。每张的摘要也绑定原来的两本相册和收录方式。
  const hash = (value: unknown) => moveHash(source.filter, target?.filter, value)
  const returns = (r: typeof rows[number]) => r.fromPrevMode === 1 || !!(sourceFilter && r.fromMatch)
  return { sourceFilter: source.filter, targetFilter: target?.filter ?? null, returns, rows: matching, get digest() { return hash(matching) }, kept, proof: hash, existing }
}

// 仅限地点同步改名、地点组迁移和图库换根。保存第一次改写前仍有效的两册原文，
// 常规改条件仍由 move_filter 永久标记，不能通过改回旧值重新获得撤销权限。
type Rewrite = StoredBatch & { sourceFilter: string | null; targetFilter: string | null }
type RewriteScope = { batches: Map<number, Rewrite>; filters: Map<number, string> }
const rewrites = new WeakMap<ReturnType<typeof getDB>, RewriteScope>()

export function rewriteAlbumFilter(id: number, filter: string, touch: boolean) {
  const db = getDB()
  const scope = rewrites.get(db)
  if (scope) {
    const affected = db.prepare(`
      SELECT b.*, a.filter AS sourceFilter, t.filter AS targetFilter
      FROM album_move_batches b JOIN albums a ON a.id=b.fromAlbumId LEFT JOIN albums t ON t.id=b.toAlbumId
      WHERE b.invalid IS NULL AND (b.fromAlbumId=? OR b.toAlbumId=?)
    `).all(id, id) as Rewrite[]
    for (const b of affected) if (!scope.batches.has(b.firstId)) scope.batches.set(b.firstId, b)
    scope.filters.set(id, filter)
  }
  if (touch) db.prepare('UPDATE albums SET filter=?, updatedAt=? WHERE id=?').run(filter, new Date().toISOString(), id)
  else db.prepare('UPDATE albums SET filter=? WHERE id=?').run(filter, id)
}

export function withAlbumFilterRewrites<T>(run: () => T) {
  const db = getDB()
  return db.transaction(() => {
    const batches = new Map<number, Rewrite>()
    const changed = new Set<number>()
    const filters = new Map<number, string>()
    rewrites.set(db, { batches, filters })
    try {
      const result = collectMatchChanges(db, changed, run)
      if (!batches.size && !changed.size) return result
      const renew = db.prepare('UPDATE album_move_items SET digest=? WHERE moveId=? AND batchId=? AND photoId=? AND invalid IS NULL AND digest=?')
      const mismatch = db.prepare(`UPDATE album_move_items SET invalid=CASE WHEN digest IN (?,?,?) THEN 'match' ELSE 'record' END
        WHERE moveId=? AND batchId=? AND invalid IS NULL`)
      const restore = db.prepare("UPDATE album_move_batches SET invalid=NULL WHERE firstId=? AND invalid='filter'")
      for (const b of batches.values()) {
        const current = inspectBatch(b)
        if (!current || current.sourceFilter !== (filters.get(b.fromAlbumId) ?? b.sourceFilter) ||
            current.targetFilter !== (filters.get(b.toAlbumId) ?? b.targetFilter)) continue
        for (const row of current.rows) {
          // 用原条件原文和现在的两侧匹配结果、照片版本、手动记录重算旧摘要。
          // 只换经核实的逐张摘要。整次凭据不变，不能为先前失效或缺失的明细补签。
          const prior = moveHash(b.sourceFilter, b.targetFilter, row)
          if (renew.run(current.proof(row), row.id, b.firstId, row.photoId, prior).changes) changed.delete(row.id)
          else {
            // 条件本身的改写也可能改变命中结果，即使照片行从未更新。仅用于区分提示，不据此补签。
            const alternative = (fromMatch: number, toMatch: number) =>
              moveHash(b.sourceFilter, b.targetFilter, { ...row, fromMatch, toMatch })
            mismatch.run(alternative(1 - row.fromMatch, row.toMatch), alternative(row.fromMatch, 1 - row.toMatch),
              alternative(1 - row.fromMatch, 1 - row.toMatch), row.id, b.firstId)
          }
        }
        restore.run(b.firstId)
      }
      const invalidate = db.prepare("UPDATE album_move_items SET invalid='match' WHERE moveId=? AND invalid IS NULL")
      for (const id of changed) invalidate.run(id)
      return result
    } finally {
      rewrites.delete(db)
    }
  }).immediate()
}

type Item = { moveId: number; photoId: string; digest: string; invalid: string | null }
function evaluate(b: StoredBatch) {
  const db = getDB()
  // 升级前已失效的记录没有逐张摘要。任一侧缺明细时，保留这张的占位和计数，绝不补签。
  const items = db.prepare(`
    SELECT moveId, photoId, digest, invalid FROM album_move_items WHERE batchId=?
    UNION ALL
    SELECT m.id, m.photoId, '', 'record' FROM album_moves m
    WHERE m.batchId=? AND NOT EXISTS (SELECT 1 FROM album_move_items i WHERE i.moveId=m.id AND i.batchId=m.batchId)
    ORDER BY moveId
  `).all(b.firstId, b.firstId) as Item[]
  const eligible: MoveRow[] = []
  const skips: { id: string; code: string; reason: string }[] = []
  const returnedIds: string[] = []
  const keptIds: string[] = []
  const current = b.invalid ? null : inspectBatch(b)
  const byId = new Map(current?.rows.map(row => [row.id, row]))
  for (const item of items) {
    const row = byId.get(item.moveId)
    if (!current || item.invalid || !row || row.photoId !== item.photoId || current.proof(row) !== item.digest) {
      const code = b.invalid || item.invalid || 'record'
      skips.push({ id: item.photoId, code, reason: reasons[code] || reasons.record })
      continue
    }
    eligible.push(row)
    if (current.returns(row)) returnedIds.push(row.photoId)
    if (current.existing(row)) keptIds.push(row.photoId)
  }
  const reason = new Set(skips.map(s => s.code)).size > 1 ? 'mixed' : skips[0]?.code ?? null
  return { items, eligible, returnedIds, keptIds, reason, skips }
}

// 仅列出仍有照片留在「已移出」中的操作。分页按首行倒序，时间相同也不合并。
// 只返回成员 id，缩略图和标题沿用已移出列表。大批次独占一页，不截断批次。
export function listMoveBatches(albumId: number, before = Number.MAX_SAFE_INTEGER) {
  const db = getDB()
  return db.transaction(() => {
    getRow(albumId)
    const batches = db.prepare(`
      SELECT b.*, a.name AS target FROM album_move_batches b LEFT JOIN albums a ON a.id=b.toAlbumId
      WHERE b.fromAlbumId=? AND b.firstId<? AND (
        EXISTS (SELECT 1 FROM album_move_items i JOIN album_photos s ON s.albumId=b.fromAlbumId
          AND s.photoId=i.photoId AND s.mode=-1 AND s.addedAt=b.movedAt WHERE i.batchId=b.firstId)
        OR EXISTS (SELECT 1 FROM album_moves m ${ACTIVE_SOURCE} WHERE m.batchId=b.firstId)
      ) ORDER BY b.firstId DESC LIMIT 21
    `).all(albumId, before) as (StoredBatch & { target: string | null })[]
    const moves = []
    let size = 0
    for (const b of batches) {
      if (moves.length === 20 || (size && size + b.count > 1000)) break
      const { items, eligible, keptIds, reason, skips, returnedIds } = evaluate(b)
      const returned = new Set(returnedIds)
      const photoIds = items.map(i => i.photoId)
      const safeIds = eligible.map(r => r.photoId)
      moves.push({
        firstId: b.firstId, movedAt: b.movedAt, target: b.target, targetId: b.toAlbumId, skips, removal: b.toAlbumId === 0,
        count: photoIds.length, kept: keptIds.length, keptIds, photoIds, safeIds,
        excludedIds: safeIds.filter(id => !returned.has(id)),
        byRuleIds: eligible.filter(r => r.fromPrevMode === null && returned.has(r.photoId)).map(r => r.photoId),
        hiddenIds: items.filter(i => i.invalid === 'photo' || i.invalid === 'record').map(i => i.photoId),
        reason: reason ? reasons[reason] || reasons.record : null,
        undo: eligible.length ? receipt(b) : null,
      })
      size += photoIds.length
    }
    return { moves, hasMore: batches.length > moves.length }
  })()
}

/** 只接受服务端为这次移动签发的完整凭据。两处入口共用同一批记录，逐张核对两边，自动跳过已变更的照片。 */
export function undoSplit(albumId: number, input: unknown) {
  const body = asBody(input)
  const { firstId, count, signature } = body
  if (Object.keys(body).length !== 3 || typeof firstId !== 'number' || !Number.isSafeInteger(firstId) || firstId <= 0 ||
      typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_IDS ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) throw new ApiError(400, '无效的移动记录')
  const db = getDB()
  return db.transaction(() => {
    getRow(albumId)
    const stored = db.prepare('SELECT * FROM album_move_batches WHERE firstId=? AND fromAlbumId=?').get(firstId, albumId) as StoredBatch | undefined
    if (!stored || stored.count !== count || !timingSafeEqual(Buffer.from(receipt(stored).signature), Buffer.from(signature))) throw conflict()
    if (stored.toAlbumId && !db.prepare('SELECT 1 FROM albums WHERE id=?').get(stored.toAlbumId)) {
      throw new ApiError(404, reasons.target)
    }
    const { eligible, reason, returnedIds, skips } = evaluate(stored)
    if (!eligible.length) throw conflict(reason ?? 'record')
    // 每张的两边都验证通过才执行。跳过的明细及失效标记仍在，写入错误则整个事务回滚。
    restoreMoves(albumId, eligible)
    return { restored: eligible.length, returnedIds, ...(skips.length ? { skipped: skips.length, skips } : {}) }
  }).immediate()
}

// 调用方在同一写事务中选好记录。恢复原来的时间戳，让更早的移动也能正确识别自己的手动记录。
function restoreMoves(albumId: number, rows: MoveRow[]) {
  const db = getDB()
  const forget = db.prepare('DELETE FROM album_move_items WHERE moveId = ?')
  const consume = db.prepare('DELETE FROM album_moves WHERE id = ?')
  const del = db.prepare('DELETE FROM album_photos WHERE albumId = ? AND photoId = ?')
  const upsert = db.prepare(
    'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt',
  )
  const now = albumWriteTime()
  const touched = new Set<number>([albumId])
  for (const rec of rows) {
    const { photoId } = rec
    // 原相册
    if (rec.fromPrevMode === 1) upsert.run(albumId, photoId, 1, rec.fromPrevAddedAt ?? now)
    else del.run(albumId, photoId)
    // 两侧手动记录都已在当前写事务中核实。
    if (rec.toAlbumId) {
      if (rec.toPrevMode != null) upsert.run(rec.toAlbumId, photoId, rec.toPrevMode, rec.toPrevAddedAt ?? now)
      else del.run(rec.toAlbumId, photoId)
      touched.add(rec.toAlbumId)
    }
    forget.run(rec.id)
    consume.run(rec.id)
  }
  const touch = db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?')
  for (const id of touched) touch.run(now, id)
}
