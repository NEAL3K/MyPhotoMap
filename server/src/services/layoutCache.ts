import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'

// 所有页面共用同一顺序和照片身份。只传一次列名，文件身份只传选片校验值。
export const layoutFields = [
  'id','dateTaken','tzOffset','width','height','aspectRatio','seqGroupId','seqKind','seqIndex',
  'rating','isFinal','isLivePhoto','mimeType','originalPhotoId',
  'thumbnailUrl','originalUrl','previewUrl','latitude','longitude','manualLat','geoLat','geoLng','placeGroupId','locationName','city','country','placeOriginalName','scanRoot','placeOverride','manualName',
] as const

// 字段、排序、选片校验、成片和坐标公式、RAW 后缀、预览像素门槛、格式或地址规则改变时升级。只存发送给网页的压缩内容。
const version = 1
export function prepareLayoutCache(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS gallery_layout (
    slot INTEGER PRIMARY KEY CHECK(slot=1), token TEXT NOT NULL, databaseId TEXT NOT NULL,
    version INTEGER NOT NULL, timeZone TEXT, digest TEXT, body BLOB
  )`)
  // 旧记录缺少时区，不能推断当时无偏移量的照片按哪个时区排序。
  if (!db.prepare("SELECT 1 FROM pragma_table_info('gallery_layout') WHERE name='timeZone'").get()) {
    db.exec('ALTER TABLE gallery_layout ADD COLUMN timeZone TEXT')
  }
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'layout_v[0-9]*'").pluck().all() as string[]
  for (const name of triggers) {
    if (/^layout_v\d+_\w+$/.test(name) && !name.startsWith(`layout_v${version}_`)) db.exec(`DROP TRIGGER "${name}"`)
  }
  // 永久触发器也覆盖其他写连接。跳过只记录预览访问时间等与排版无关的更新。
  const inputs = [...layoutFields, 'portfolioPick', 'isEdited', 'manualLng', 'storageKey', 'rawKey', 'fileSize', 'lastModified', 'userTags']
  // isFinal 和 geoLat、geoLng 是虚拟列，必须监听它们的输入列。
  for (const table of ['photos', 'pick_sources', 'settings']) {
    for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
      const columns = table === 'photos' && op === 'UPDATE' ? ' OF ' + inputs.join(',') : ''
      const when = table === 'settings' ? 'WHEN ' + [
        ...(op === 'INSERT' ? [] : ['OLD']), ...(op === 'DELETE' ? [] : ['NEW']),
      ].map(row => row + ".key='libraryPreviewModes'").join(' OR ') : ''
      db.exec(`CREATE TRIGGER IF NOT EXISTS layout_v${version}_${table}_${op} AFTER ${op}${columns} ON ${table}
        ${when} BEGIN DELETE FROM gallery_layout WHERE slot=1; END`)
    }
  }
}

const systemTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function digest(body: Buffer) {
  return createHash('sha256').update(body).digest('hex')
}

export function readLayout(db: Database.Database, id: string) {
  try {
    const row = db.prepare('SELECT body,digest FROM gallery_layout WHERE slot=1 AND databaseId=? AND version=? AND timeZone=?')
      .get(id, version, systemTimeZone()) as { body: Buffer | null; digest: string } | undefined
    if (row && Buffer.isBuffer(row.body) && row.body.length && digest(row.body) === row.digest) return row.body
  } catch (error) { console.warn('[Gallery] 不能读取排版缓存', error) }
}

// 在打开只读快照以前占位。输入变化会删除占位，迟到的更新不能重新插入。
export function reserveLayout(db: Database.Database, id: string) {
  try {
    const token = randomUUID()
    db.prepare('INSERT OR REPLACE INTO gallery_layout(slot,token,databaseId,version,timeZone) VALUES(1,?,?,?,?)')
      .run(token, id, version, systemTimeZone())
    return token
  } catch (error) { console.warn('[Gallery] 不能准备排版缓存', error) }
}

export function saveLayout(db: Database.Database, token: string, body: Buffer) {
  try {
    return db.prepare('UPDATE gallery_layout SET body=?,digest=? WHERE slot=1 AND token=? AND body IS NULL')
      .run(body, digest(body), token).changes === 1
  } catch (error) { console.warn('[Gallery] 不能保存排版缓存', error) }
}
