import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { asBody, checkIds, createAlbum, getAlbum, getRow, membershipSql, parseStoredFilter, splitKnown, type AlbumSummary } from './albums'

/**
 * 拆分：把一本相册里的照片放进另一本相册（新建的，或已有的）。
 *   - 复制（copy）：目标相册对这些照片记「手动加入」，原相册不动；
 *   - 移动（move）：目标相册记「手动加入」，原相册记「手动移出」，并给每张照片记一条移动记录（album_moves），
 *     说明它从哪本移到了哪本、移动之前两本相册里各是什么状态。以后把它放回（撤销这次移动）靠这条记录：
 *     原相册恢复这张，目标相册里由这次移动加进来的这张一起去掉。
 *
 * 移动记录与那两条手动记录用同一个时间戳（movedAt = 手动记录的 addedAt）。之后任何别的操作改写了手动记录，时间戳就对不上，
 * 放回时据此判断「这条手动记录还是不是这次移动留下的」，不是就不去动它，避免盖掉用户后来的决定。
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
}

/** 拆分。input: { ids, action: 'move' | 'copy', to: 目标相册 id | { name, description? }（新建） } */
export function splitPhotos(sourceId: number, input: unknown): SplitResult {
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

  return db.transaction(() => {
    const target = newFields ? createAlbum({ name: newFields.name, description: newFields.description }) : null
    const targetId = target ? target.id : (existingId as number)
    const now = new Date().toISOString()
    const prev = db.prepare('SELECT mode, addedAt FROM album_photos WHERE albumId = ? AND photoId = ?')
    const upsert = db.prepare(
      'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt',
    )
    const record = db.prepare(
      'INSERT INTO album_moves (photoId, fromAlbumId, toAlbumId, fromPrevMode, fromPrevAddedAt, toPrevMode, toPrevAddedAt, movedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const id of members) {
      const toPrev = prev.get(targetId, id) as ModeRow | undefined
      const fromPrev = prev.get(sourceId, id) as ModeRow | undefined
      upsert.run(targetId, id, 1, now)
      if (action === 'move') {
        upsert.run(sourceId, id, -1, now)
        record.run(id, sourceId, targetId, fromPrev?.mode ?? null, fromPrev?.addedAt ?? null, toPrev?.mode ?? null, toPrev?.addedAt ?? null, now)
      }
    }
    const touch = db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?')
    touch.run(now, targetId)
    if (action === 'move') touch.run(now, sourceId)
    return { album: getAlbum(targetId), created: !!target, changed: members.length, skipped }
  })()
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
       JOIN album_photos ap ON ap.albumId = m.fromAlbumId AND ap.photoId = m.photoId AND ap.mode = -1 AND ap.addedAt = m.movedAt
       LEFT JOIN albums a ON a.id = m.toAlbumId
       WHERE m.fromAlbumId = ?
       ORDER BY m.movedAt DESC, m.id DESC`,
    )
    .all(albumId) as ActiveMove[]
}

/**
 * 撤销移动（放回）：对 albumId 里这几张被移走的照片，原相册恢复它们，目标相册里由这次移动加进来的同一批照片一起去掉。
 * - 原相册：还原成移动之前的手动记录（没有记录 = 删掉记录，由筛选条件决定；若筛选条件现在也不收这张，就改记手动加入，保证放回后一定在）；
 * - 目标相册：只在那条手动加入记录还是这次移动留下的时候才动它——还原成移动之前的状态（没有记录就删掉，原来是手动移出就恢复手动移出，
 *   原来已经是手动加入就保持）；用户后来在目标里移出了这张、或又把它改过，就不去碰；目标相册已被删除则只恢复原相册；
 * - 用掉的移动记录删除。不是「被移走」状态的照片（没有有效记录）原样跳过，列在 skipped 里。
 */
export function undoMoves(albumId: number, input: unknown): { restored: number; skipped: string[] } {
  const row = getRow(albumId)
  const ids = checkIds(asBody(input).ids)
  const db = getDB()
  const active = new Map(activeMovesFrom(albumId).map((a) => [a.photoId, a]))
  const find = db.prepare('SELECT * FROM album_moves WHERE fromAlbumId = ? AND photoId = ? AND movedAt = ? ORDER BY id DESC')
  const get = db.prepare('SELECT mode, addedAt FROM album_photos WHERE albumId = ? AND photoId = ?')
  const del = db.prepare('DELETE FROM album_photos WHERE albumId = ? AND photoId = ?')
  const upsert = db.prepare(
    'INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?) ON CONFLICT(albumId, photoId) DO UPDATE SET mode = excluded.mode, addedAt = excluded.addedAt',
  )
  const m = membershipSql(albumId, parseStoredFilter(row.filter))
  const isMember = db.prepare(`SELECT 1 FROM photos p WHERE ${m.where} AND p.id = ?`)
  const hasAlbum = db.prepare('SELECT 1 FROM albums WHERE id = ?')

  return db.transaction(() => {
    const now = new Date().toISOString()
    const touched = new Set<number>([albumId])
    const skipped: string[] = []
    let restored = 0
    for (const photoId of ids) {
      const a = active.get(photoId)
      const rec = a ? (find.get(albumId, photoId, a.movedAt) as MoveRow | undefined) : undefined
      if (!rec) {
        skipped.push(photoId)
        continue
      }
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
          // 原样还原：手动移出连同它当时的时间戳一起恢复（让更早的那次移动记录重新对得上）
          if (rec.toPrevMode === -1) upsert.run(rec.toAlbumId, photoId, -1, rec.toPrevAddedAt ?? now)
          else if (rec.toPrevMode == null) del.run(rec.toAlbumId, photoId)
          touched.add(rec.toAlbumId)
        }
      }
      db.prepare('DELETE FROM album_moves WHERE id = ?').run(rec.id)
      restored++
    }
    const touch = db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?')
    for (const id of touched) touch.run(now, id)
    return { restored, skipped }
  })()
}
