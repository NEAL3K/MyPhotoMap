import { createHash, randomUUID } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { checkName, createAlbum, getRow, membershipSql, parseStoredFilter, scopeStats, updateAlbum } from '../services/albums'
import { filterToSql, validateFilter } from '../services/photoFilter'
import { filterSchema, type ToolCall } from './contract'
import { display, preview, resolveFilter } from './read'

type WriteCall = Extract<ToolCall, { name: 'album_create' | 'album_update' }>
const pending = new Map<string, { fingerprint: string; expires: number }>()

// 一次性预览只存摘要。核对实际成员而非仅比较总数，手动加入和移出也按相册的同一条 SQL 计算。
function fingerprint(change: unknown, scopes: ReturnType<typeof membershipSql>[]) {
  const hash = createHash('sha256').update(JSON.stringify(change))
  for (const { where, params } of scopes) {
    hash.update('\n')
    const rows = getDB().prepare(`SELECT p.id, p.dateTaken, p.isFinal FROM photos p WHERE ${where} ORDER BY p.id`).iterate(...params)
    for (const row of rows) hash.update(JSON.stringify(row))
  }
  return hash.digest('hex')
}

export function save(call: WriteCall) {
  const { name, execute, previewId } = call.args
  const original = call.name === 'album_update' ? getRow(call.args.albumId) : null
  const patch = call.name === 'album_update' ? call.args.filterPatch : undefined
  // 只允许逐字段改动。遇到新版的地点组照片范围等约束，禁止用本版筛选字段覆盖。
  if (patch && original?.filter && Object.keys(JSON.parse(original.filter)).some(k => !Object.hasOwn(filterSchema.shape, k))) {
    throw new ApiError(400, '此相册的筛选条件需要在软件中修改')
  }
  const current = parseStoredFilter(original?.filter ?? null)
  const filter = call.name === 'album_create' ? resolveFilter(call.args.filter)
    : patch ? validateFilter({ ...current, ...resolveFilter(patch) }) : current
  const changes = {
    ...(name !== undefined ? { name: checkName(name) } : {}),
    ...(!original || patch ? { filter } : {}),
  }
  if (original && (!name || name === original.name) && JSON.stringify(current) === JSON.stringify(filter)) {
    throw new ApiError(400, '相册未变化')
  }
  const result = preview(filter, original?.id)
  const scope = original ? membershipSql(original.id, filter) : filterToSql(filter)
  const before = original && patch ? membershipSql(original.id, current) : null
  const stamp = fingerprint([call.name, original, changes, patch, result], before ? [before, scope] : [scope])
  const detail = {
    name: display(name ?? original!.name), albumId: original?.id,
    previousPhotoCount: before ? scopeStats(before).n : undefined,
    changedFields: [...(name ? ['name'] : []), ...Object.keys(patch ?? (original ? {} : filter) ?? {})],
    ...result,
  }
  if (!execute) {
    const id = randomUUID()
    if (pending.size >= 64) pending.delete(pending.keys().next().value!)
    pending.set(id, { fingerprint: stamp, expires: Date.now() + 300_000 })
    return { dryRun: true, previewId: id, ...detail }
  }
  const ticket = pending.get(previewId!)
  pending.delete(previewId!)
  if (!ticket || ticket.expires <= Date.now() || ticket.fingerprint !== stamp) throw new ApiError(409, '请重新试算')
  const album = original ? updateAlbum(original.id, changes) : createAlbum(changes)
  return { dryRun: false, ...detail, albumId: album.id }
}
