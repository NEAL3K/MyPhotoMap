import { createHash, randomUUID } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import type { FillState } from './placeFill'
import type { FilterUndo } from './placeGroupFilters'
import { validateFilter } from './photoFilter'

// 撤销提示只短暂显示。记录跟随当前库和照片事务，重启后仍能用，重置数据库时一并失效。
const PREFIX = 'placeFillUndo:v1:'
const TTL = 60 * 60 * 1000
const MAX_BYTES = 16 * 1024 * 1024
const MAX_RECORDS = 64

// previous 经前端原样往返。随机数区分两次内容相同的操作，摘要绑定整批照片、旧值和手动版本。
function keyOf(previous: FillState[]) {
  return PREFIX + createHash('sha256').update(JSON.stringify(previous)).digest('base64url')
}

function checksum(key: string, created: number, undo: FilterUndo) {
  return createHash('sha256').update(key).update(JSON.stringify([created, undo])).digest('base64url')
}

// 兼容升级前还在有效期内、没有校验和的记录。表名、编号和范围都要校验。
function validUndo(undo: FilterUndo, legacy: boolean) {
  const id = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  const hash = (s: string) => typeof s === 'string' && /^[\w-]{43}$/.test(s)
  const anchor = (a: unknown[]) => Array.isArray(a) && id(a[0]) && typeof a[1] === 'string' && a[1]
  if (!Array.isArray(undo.anchors) || !undo.anchors.every(a => anchor(a) && a.length === 2)) return false
  if (legacy) {
    if (Object.keys(undo).some(k => k !== 'anchors' && k !== 'changes')) return false
  } else {
    if (undo.prior !== undefined && (typeof undo.prior !== 'string' || !undo.prior.startsWith(PREFIX) ||
      !hash(undo.prior.slice(PREFIX.length)))) return false
    if (undo.returned !== undefined && (!Array.isArray(undo.returned) || !undo.returned.every(r =>
      Array.isArray(r) && r.length === 4 && typeof r[0] === 'string' && id(r[1]) && id(r[2]) && typeof r[3] === 'boolean'))) return false
    if (undo.lastGroupId !== 0 && !id(undo.lastGroupId)) return false
    if (!Array.isArray(undo.residents) || !undo.residents.every(a => anchor(a) && a.length === 3 && hash(a[2]))) return false
  }
  if (!Array.isArray(undo.changes)) return false
  for (const c of undo.changes) {
    if (c.watch !== undefined && (legacy || c.watch !== true)) return false
    if (c.combined !== undefined && (c.combined !== true || !undo.returned)) return false
    if ((c.table !== 'albums' && c.table !== 'dismissed_suggestions') || !id(c.id) || !hash(c.expected)) return false
    if (!Array.isArray(c.check) || !c.check.length || !c.check.every(id) || !Array.isArray(c.before) || !c.before.length) return false
    for (const r of c.before) {
      if (!c.check.includes(r.gid) || !Number.isSafeInteger(r.index) || r.index < -1) return false
      if (r.scope !== undefined) validateFilter({ placeGroupIds: [r.gid], placeGroupScopes: { [r.gid]: r.scope } })
    }
  }
  return true
}

function readUndo(key: string, value: unknown, now: number): FilterUndo | undefined {
  if (!/^[\w-]{43}$/.test(key.slice(PREFIX.length)) || typeof value !== 'string' || Buffer.byteLength(value) > MAX_BYTES) return
  try {
    const { created, undo, digest } = JSON.parse(value)
    if (!Number.isSafeInteger(created) || created > now || created <= now - TTL) return
    if (digest !== undefined && digest !== checksum(key, created, undo)) return
    if (validUndo(undo, digest === undefined)) return undo
  } catch { /* 损坏记录无效，不影响其他操作 */ }
}

export function rememberFill(previous: FillState[], undo: FilterUndo) {
  previous[0].filterSignatures = [randomUUID()]
  const db = getDB()
  const now = Date.now()
  const key = keyOf(previous)
  // 只衔接紧邻的操作。中间的凭据若已消费，不能跳过去改写更早的记录。
  const prior = db.prepare('SELECT key FROM settings WHERE key GLOB ? AND length(key) = ? ORDER BY rowid DESC LIMIT 1')
    .pluck().get(PREFIX + '*', PREFIX.length + 43) as string | undefined
  if (prior && /^[\w-]{43}$/.test(prior.slice(PREFIX.length))) undo.prior = prior
  const value = JSON.stringify({ created: now, undo, digest: checksum(key, now, undo) })
  // 单次超限也不能只保存照片、丢掉撤销所需的范围。
  if (Buffer.byteLength(value) > MAX_BYTES) throw new ApiError(413, '请求失败（413）')
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, value)
  // 不在 SQL 上对未知内容直接 json_extract。一条坏记录不能阻止其他照片保存。
  const records = db.prepare(`SELECT key, CASE WHEN length(CAST(value AS BLOB)) <= ? THEN value END AS value
    FROM settings WHERE key GLOB ? ORDER BY rowid DESC`).iterate(MAX_BYTES, PREFIX + '*') as Iterable<{ key: string; value: string }>
  let bytes = 0, count = 0
  const invalid: string[] = []
  for (const row of records) {
    if (count >= MAX_RECORDS || !readUndo(row.key, row.value, now)) {
      invalid.push(row.key)
      continue
    }
    bytes += Buffer.byteLength(row.value)
    count++
    if (bytes > MAX_BYTES) invalid.push(row.key)
  }
  const drop = db.prepare('DELETE FROM settings WHERE key = ?')
  for (const key of invalid) drop.run(key)
}

// 同一事务内领取一次，后续写入失败时连同照片、条件一起回滚。
export function takeFill(previous: FillState[]) {
  const key = keyOf(previous)
  const db = getDB()
  const row = db.prepare('DELETE FROM settings WHERE key = ? RETURNING rowid, value').get(key) as { rowid: number; value: string } | undefined
  const undo = readUndo(key, row?.value, Date.now())
  if (!undo) throw new ApiError(409, '照片的地点已修改，无法撤销')
  const next = db.prepare('SELECT key, value FROM settings WHERE key GLOB ? AND rowid > ? ORDER BY rowid LIMIT 1')
    .get(PREFIX + '*', row!.rowid) as { key: string; value: string } | undefined
  const pending = next && readUndo(next.key, next.value, Date.now())
  return { undo, pending: pending?.prior === key ? pending : undefined }
}

// 相邻两次纠偏逆序撤销时，后一次可能把同一批照片分到不同的组。
// 更新前一次的匹配依据，保留原有凭据、创建时间和条数，随外层事务一起回滚。
export function updatePriorFill(key: string | undefined, update: (prior: FilterUndo) => boolean) {
  if (!key?.startsWith(PREFIX)) return
  const db = getDB()
  const value = db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key)
  const prior = readUndo(key, value, Date.now())
  if (!prior || prior.lastGroupId == null || !update(prior)) return
  const { created } = JSON.parse(value as string)
  const next = JSON.stringify({ created, undo: prior, digest: checksum(key, created, prior) })
  const size = db.prepare('SELECT SUM(length(CAST(value AS BLOB))) FROM settings WHERE key GLOB ?').pluck().get(PREFIX + '*') as number
  if (size - Buffer.byteLength(value as string) + Buffer.byteLength(next) > MAX_BYTES) {
    throw new ApiError(409, '照片的地点已修改，无法撤销')
  }
  db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(next, key)
}
