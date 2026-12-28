import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { albumWriteTime, asBody, checkIds, createAlbum, getAlbum, getRow, MAX_IDS, membershipSql, parseStoredFilter, splitKnown, type AlbumSummary } from './albums'
import { filterToSql } from './photoFilter'
import { movePhotoVersion } from './albumMoveSchema'

/**
 * 拆分：把一本相册里的照片放进另一本相册（新建的，或已有的）。
 *   - 复制（copy）：目标相册对这些照片记「手动加入」，原相册不动；
 *   - 移动（move）：目标相册记「手动加入」，原相册记「手动移出」，并给每张照片记一条移动记录（album_moves），
 *     说明它从哪本移到了哪本、移动之前两本相册里各是什么状态。撤销这次移动靠这条记录：
 *     原相册恢复这张，目标相册里由这次移动加进来的这张一起去掉。
 *
 * 移动记录与那两条手动记录用同一个时间戳（movedAt = 手动记录的 addedAt）。之后任何别的操作改写了手动记录，时间戳就对不上，
 * 撤销时据此判断「这条手动记录还是不是这次移动留下的」，不是就不去动它，避免盖掉用户后来的决定。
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
  if (firstId) {
    const count = members.length
    // 在同一个写事务内给本次实际写入的明细编号。旧记录不参与分批。
    db.prepare('UPDATE album_moves SET batchId=? WHERE id BETWEEN ? AND ?').run(firstId, firstId, firstId + count - 1)
    const batch = { firstId, count, fromAlbumId: sourceId, toAlbumId: targetId, movedAt: now }
    const { digest, kept } = inspectBatch(batch)
    db.prepare(`INSERT INTO album_move_batches(firstId, count, fromAlbumId, toAlbumId, movedAt, kept, digest)
      VALUES (@firstId, @count, @fromAlbumId, @toAlbumId, @movedAt, @kept, @digest)`).run({ ...batch, kept, digest })
    result.undo = receipt({ ...batch, digest })
  }
  return result
}

const ACTIVE_SOURCE = 'JOIN album_photos s ON s.albumId = m.fromAlbumId AND s.photoId = m.photoId AND s.mode = -1 AND s.addedAt = m.movedAt'

type Batch = { firstId: number; count: number; fromAlbumId: number; toAlbumId: number; movedAt: string }
type StoredBatch = Batch & { digest: string; kept: number; invalid: string | null }
const reasons: Record<string, string> = {
  target: '目标相册已删除',
  filter: '相册收纳条件已更改',
  match: '照片与收纳条件的匹配结果已变化',
  photo: '照片已更改或移出图库',
  member: '部分照片的收录已更改',
  record: '移动记录不完整',
}
const conflict = (reason = 'record') => new ApiError(409, `${reasons[reason] || reasons.record}，无法撤销这次移动`)

// 持久化的是移动时的完整快照摘要。立即撤销和重新打开抽屉都只签发当前连接可用的凭据。
const keys = new WeakMap<ReturnType<typeof getDB>, Buffer>()
function receipt({ firstId, count, digest }: Batch & { digest: string }) {
  const db = getDB()
  let key = keys.get(db)
  if (!key) {
    key = randomBytes(32)
    keys.set(db, key)
  }
  const signature = createHmac('sha256', key).update(JSON.stringify([firstId, count, digest])).digest('hex')
  return { firstId, count, signature }
}

function inspectBatch({ firstId, count, fromAlbumId, toAlbumId, movedAt }: Batch) {
  const db = getDB()
  const source = getRow(fromAlbumId)
  const target = getRow(toAlbumId)
  const from = filterToSql(parseStoredFilter(source.filter))
  const targetFilter = parseStoredFilter(target.filter)
  const to = filterToSql(targetFilter)
  // 不绑定目录。同路径重扫沿用 id 时，仍核对扫描保存的文件信息和带内容版本的缩略图地址。
  const rows = db.prepare(`
    SELECT m.id, m.photoId, m.fromAlbumId, m.toAlbumId, m.fromPrevMode, m.fromPrevAddedAt,
           m.toPrevMode, m.toPrevAddedAt, m.movedAt, ${movePhotoVersion.map(c => 'p.' + c).join(', ')},
           CASE WHEN ${from.where} THEN 1 ELSE 0 END AS fromMatch,
           CASE WHEN ${to.where} THEN 1 ELSE 0 END AS toMatch
    FROM album_moves m JOIN photos p ON p.id = m.photoId
    ${ACTIVE_SOURCE}
    JOIN album_photos t ON t.albumId = m.toAlbumId AND t.photoId = m.photoId AND t.mode = 1 AND t.addedAt = m.movedAt
    WHERE m.batchId = ? ORDER BY m.id
  `).all(...from.params, ...to.params, firstId) as (MoveRow & { toMatch: number })[]
  if (rows.length !== count || rows.some((r, i) => r.id !== firstId + i || r.fromAlbumId !== fromAlbumId ||
    r.toAlbumId !== toAlbumId || r.movedAt !== movedAt)) throw conflict()
  const kept = rows.filter(r => r.toPrevMode === 1 || (r.toPrevMode === null && targetFilter && r.toMatch)).length
  const digest = createHash('sha256').update(JSON.stringify([source.filter, target.filter, rows])).digest('hex')
  return { rows, digest, kept }
}

// 仅列出仍有照片留在「已移出」中的操作。分页按首行倒序，时间相同也不合并。
// 只返回成员 id，缩略图和标题沿用已移出列表。大批次独占一页，不截断批次。
export function listMoveBatches(albumId: number, before = Number.MAX_SAFE_INTEGER) {
  const db = getDB()
  return db.transaction(() => {
    getRow(albumId)
    const batches = db.prepare(`
      SELECT b.*, a.name AS target FROM album_move_batches b LEFT JOIN albums a ON a.id=b.toAlbumId
      WHERE b.fromAlbumId=? AND b.firstId<? AND EXISTS (
        SELECT 1 FROM album_moves m ${ACTIVE_SOURCE} WHERE m.batchId=b.firstId
      ) ORDER BY b.firstId DESC LIMIT 21
    `).all(albumId, before) as (StoredBatch & { target: string | null })[]
    const ids = db.prepare('SELECT photoId FROM album_moves WHERE batchId=? ORDER BY id').pluck()
    const moves = []
    let size = 0
    for (const b of batches) {
      if (moves.length === 20 || (size && size + b.count > 1000)) break
      const photoIds = ids.all(b.firstId) as string[]
      const invalid = b.invalid || (b.target === null ? 'target' : photoIds.length !== b.count ? 'record' : null)
      moves.push({
        firstId: b.firstId, movedAt: b.movedAt, target: b.target, count: b.count, kept: b.kept,
        photoIds: invalid === 'photo' || invalid === 'record' ? [] : photoIds,
        reason: invalid ? reasons[invalid] || reasons.record : null,
        undo: invalid ? null : receipt(b),
      })
      size += photoIds.length
    }
    return { moves, hasMore: batches.length > moves.length }
  })()
}

/** 只接受服务端为这次移动签发的完整凭据。两处入口共用同一批记录，任一张冲突，整批不改。 */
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
    getRow(stored.toAlbumId)
    if (stored.invalid) throw conflict(stored.invalid)
    const batch = inspectBatch(stored)
    if (batch.digest !== stored.digest || batch.kept !== stored.kept) throw conflict()
    db.prepare('DELETE FROM album_move_batches WHERE firstId=?').run(firstId)
    restoreMoves(albumId, batch.rows)
    return { restored: count }
  }).immediate()
}

export type ActiveMove = {
  photoId: string
  toAlbumId: number
  toAlbumName: string | null // 目标相册已被删除时为 null
  movedAt: string
}

/**
 * 一本相册里「被移走」的照片：有移动记录、并且原相册里那条手动移出记录还是这次移动留下的（没有被后来的操作改写）。
 * 其余的手动移出（比如在查看器里取消勾选）没有记录，不在这里。供「查看被移出的照片并放回」使用
 */
export function activeMovesFrom(albumId: number): ActiveMove[] {
  getRow(albumId)
  return getDB()
    .prepare(
      `SELECT m.photoId AS photoId, m.toAlbumId AS toAlbumId, a.name AS toAlbumName, m.movedAt AS movedAt
       FROM album_moves m
       ${ACTIVE_SOURCE}
       LEFT JOIN albums a ON a.id = m.toAlbumId
       WHERE m.fromAlbumId = ?
       ORDER BY m.movedAt DESC, m.id DESC`,
    )
    .all(albumId) as ActiveMove[]
}

/**
 * 按照片找回移动记录（内部调用，不能直接暴露为撤销接口）：对 albumId 里这几张被移走的照片，原相册恢复它们，目标相册里由这次移动加进来的同一批照片一起去掉。
 * - 原相册：还原成移动之前的手动记录（没有记录 = 删掉记录，由筛选条件决定；若筛选条件现在也不收这张，就改记手动加入，保证放回后一定在）；
 * - 目标相册：只在那条手动加入记录还是这次移动留下的时候才动它——还原成移动之前的状态（没有记录就删掉，原来是手动移出就恢复手动移出，
 *   原来已经是手动加入就保持）；用户后来在目标里移出了这张、或又把它改过，就不去碰；目标相册已被删除则只恢复原相册；
 * - 用掉的移动记录删除。不是「被移走」状态的照片（没有有效记录）原样跳过，列在 skipped 里。
 */
export function undoMoves(albumId: number, input: unknown): { restored: number; skipped: string[] } {
  const ids = checkIds(asBody(input).ids)
  const db = getDB()
  return db.transaction(() => {
    getRow(albumId)
    const find = db.prepare(`
      SELECT m.* FROM album_moves m
      ${ACTIVE_SOURCE}
      WHERE m.fromAlbumId = ? AND m.photoId = ? ORDER BY m.id DESC
    `)
    const rows: MoveRow[] = []
    const skipped: string[] = []
    for (const id of ids) {
      const row = find.get(albumId, id) as MoveRow | undefined
      if (row) rows.push(row)
      else skipped.push(id)
    }
    if (rows.length) restoreMoves(albumId, rows)
    return { restored: rows.length, skipped }
  }).immediate()
}

// 调用方在同一写事务中选好记录。恢复原来的时间戳，让更早的移动也能正确识别自己的手动记录。
function restoreMoves(albumId: number, rows: MoveRow[]) {
  const row = getRow(albumId)
  const db = getDB()
  const consume = db.prepare('DELETE FROM album_moves WHERE id = ?')
  const get = db.prepare('SELECT mode, addedAt FROM album_photos WHERE albumId = ? AND photoId = ?')
  const del = db.prepare('DELETE FROM album_photos WHERE albumId = ? AND photoId = ?')
  const upsert = db.prepare(
    'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt',
  )
  const m = membershipSql(albumId, parseStoredFilter(row.filter))
  const isMember = db.prepare(`SELECT 1 FROM photos p WHERE ${m.where} AND p.id = ?`)
  const hasAlbum = db.prepare('SELECT 1 FROM albums WHERE id = ?')

  const now = albumWriteTime()
  const touched = new Set<number>([albumId])
  for (const rec of rows) {
    const { photoId } = rec
    // 原相册
    if (rec.fromPrevMode === 1) upsert.run(albumId, photoId, 1, rec.fromPrevAddedAt ?? now)
    else {
      del.run(albumId, photoId)
      if (!isMember.get(...m.params, photoId)) upsert.run(albumId, photoId, 1, now)
    }
    // 目标相册
    if (hasAlbum.get(rec.toAlbumId)) {
      const t = get.get(rec.toAlbumId, photoId) as ModeRow | undefined
      if (t && t.mode === 1 && t.addedAt === rec.movedAt) {
        if (rec.toPrevMode != null) upsert.run(rec.toAlbumId, photoId, rec.toPrevMode, rec.toPrevAddedAt ?? now)
        else del.run(rec.toAlbumId, photoId)
        touched.add(rec.toAlbumId)
      }
    }
    consume.run(rec.id)
  }
  const touch = db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?')
  for (const id of touched) touch.run(now, id)
}
