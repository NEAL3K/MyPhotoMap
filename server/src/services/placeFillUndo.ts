import { createHash, randomUUID } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import type { FillState } from './placeFill'
import type { FilterUndo } from './placeGroupFilters'

// 撤销提示只短暂显示。记录跟随当前库和照片事务，重启后仍能用，重置数据库时一并失效。
const PREFIX = 'placeFillUndo:v1:'
const TTL = 60 * 60 * 1000
const MAX_BYTES = 16 * 1024 * 1024
const MAX_RECORDS = 64

// previous 经前端原样往返。随机数区分两次内容相同的操作，摘要绑定整批照片、旧值和手动版本。
function keyOf(previous: FillState[]) {
  return PREFIX + createHash('sha256').update(JSON.stringify(previous)).digest('base64url')
}

export function rememberFill(previous: FillState[], undo: FilterUndo) {
  previous[0].filterSignatures = [randomUUID()]
  const db = getDB()
  const now = Date.now()
  const value = JSON.stringify({ created: now, undo })
  // 单次超限也不能只保存照片、丢掉撤销所需的范围。
  if (Buffer.byteLength(value) > MAX_BYTES) throw new ApiError(413, '请求失败（413）')
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(keyOf(previous), value)
  const records = db.prepare(`SELECT key, length(CAST(value AS BLOB)) AS bytes, json_extract(value, '$.created') AS created
    FROM settings WHERE key GLOB ? ORDER BY rowid DESC`).all(PREFIX + '*') as { key: string; bytes: number; created: number }[]
  let bytes = 0
  const drop = db.prepare('DELETE FROM settings WHERE key = ?')
  records.forEach(({ key, bytes: size, created }, i) => {
    bytes += size
    if (i >= MAX_RECORDS || bytes > MAX_BYTES || created <= now - TTL) drop.run(key)
  })
}

// 同一事务内领取一次，后续写入失败时连同照片、条件一起回滚。
export function takeFill(previous: FillState[]): FilterUndo {
  const value = getDB().prepare('DELETE FROM settings WHERE key = ? RETURNING value').pluck().get(keyOf(previous)) as string | undefined
  const record = value && JSON.parse(value)
  if (!record || record.created <= Date.now() - TTL) throw new ApiError(409, '照片的地点已修改，无法撤销')
  return record.undo
}
