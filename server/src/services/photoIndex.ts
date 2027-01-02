import { setImmediate as yieldTurn } from 'node:timers/promises'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import Database from 'better-sqlite3'
import { layoutFields as fields, readLayout, reserveLayout, saveLayout } from './layoutCache'
import { hasActiveTask } from './tasks'
import { currentDatabaseId, getDB, getOpenDB } from '../db'
import { rawKindOf } from '../utils/rawFile'
import { takenMs } from './days'
import { getPreviewMode } from './librarySettings'
import { onDemandPreviewUrl, planScreenPreview, previewUrlRevision } from './screenPreview'
import { pickVersion } from './picks'
import { parseTags } from './tags'
import { onAppEvent, type PhotoMark } from './websocket'

const columns = [...fields, 'userTags','fileKind','pickVersion']
const query = `SELECT p.rowid AS pos, ${fields.map(k => 'p.' + k).join(',')},
  p.storageKey,p.rawKey,p.fileSize,p.lastModified,p.userTags,s.mainStamp,s.rawStamp
  FROM photos p LEFT JOIN pick_sources s ON s.photoId=p.id
  WHERE p.rowid>? ORDER BY p.rowid LIMIT 512`
type Row = Parameters<typeof pickVersion>[0] & Record<typeof fields[number], any> & { pos: number; userTags: string | null }
const compress = promisify(gzip)
export const unpackIndex = promisify(gunzip)
type Index = { databaseId: string; compressed: Buffer }
let cached: Promise<Index> | undefined
let owner: ReturnType<typeof getDB> | undefined
let edits: Map<string, string[]> | undefined
const marks = new Map<string, Partial<PhotoMark>>()
let previewRevision = 0
let revision = 0
let encodedRevision = 0
let encoded: Promise<Index> | undefined
export function invalidatePhotoIndex() {
  cached = encoded = edits = undefined
  marks.clear()
  revision = encodedRevision = 0
}

// 详情只查当前照片。索引尚未准备好时，调用方仍可直接从数据库读取。
export function editedPhotos(ids: string[]) {
  if (!edits || owner !== getDB()) return
  const result = new Map<string, string[]>()
  for (const id of ids) {
    const children = edits.get(id)
    if (children) result.set(id, children)
  }
  return result
}

// 前台读取优先。后台只更新磁盘，不替换已应用局部标记的内存结果。
let timer: NodeJS.Timeout | undefined
let nextBuild = 0
function scheduleSave(db: ReturnType<typeof getDB>) {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (db !== getOpenDB() || owner !== db) return
    if (hasActiveTask()) return scheduleSave(db)
    const base = cached
    const at = revision
    nextBuild = Date.now() + 300_000
    void build(db, () => getOpenDB() === db && cached === base && revision === at && !hasActiveTask(), true)
      .then(result => { if (!result && db === getOpenDB()) scheduleSave(db) })
      .catch(error => console.warn('[Gallery] 后台更新排版缓存失败', error))
  }, Math.max(60_000, nextBuild - Date.now()))
  timer.unref()
}

onAppEvent(e => {
  if (owner && (e.type === 'photos-changed' || e.type === 'picks-changed' ||
      (e.type === 'albums-changed' && e.photos))) scheduleSave(owner)
  // 打星、成片标记、标签不影响排序。只保留每张照片最新的改动，下一次索引请求才合并。
  if (e.type === 'albums-changed' && e.photos && cached) {
    for (const patch of e.photos) marks.set(patch.id, { ...marks.get(patch.id), ...patch })
    revision++
  }
  if (e.type === 'photos-changed' ||
      (e.type === 'task' && ['scan', 'thumb', 'preview', 'heic'].includes(e.task.kind) && !['running','queued'].includes(e.task.status))) invalidatePhotoIndex()
})

async function build(db: ReturnType<typeof getDB>, current: () => boolean, background = false): Promise<Index | null> {
  if (!current()) return null
  const databaseId = currentDatabaseId()!
  const saved = readLayout(db, databaseId)
  if (saved) return { databaseId, compressed: saved }
  const token = reserveLayout(db, databaseId)
  // 单独的只读快照，分块时不占用写连接。通知使旧构建失效，下次读取合并到新的构建。
  const reader = new Database(db.name, { readonly: true, fileMustExist: true })
  const rows: { time: number; json: string }[] = []
  const related = new Map<string, { id: string; time: number }[]>()
  const roots = new Map<string | null, number>()
  const previews = new Map<string | null, boolean>()
  try {
    reader.exec('BEGIN')
    const page = reader.prepare(query)
    let pos = Number.MIN_SAFE_INTEGER
    while (current()) {
      const batch = page.all(pos) as Row[]
      for (const p of batch) {
        pos = p.pos
        if (!p.previewUrl && planScreenPreview(p)) {
          if (!previews.has(p.scanRoot)) previews.set(p.scanRoot, getPreviewMode(p.scanRoot) !== 'off')
          if (previews.get(p.scanRoot)) p.previewUrl = 1
        }
        const time = takenMs(p.dateTaken, p.tzOffset) ?? -Infinity
        if (p.originalPhotoId) {
          const group = related.get(p.originalPhotoId) ?? []
          group.push({ id: p.id, time })
          related.set(p.originalPhotoId, group)
        }
        if (!roots.has(p.scanRoot)) roots.set(p.scanRoot, roots.size)
        if (p.originalUrl && p.originalUrl === p.thumbnailUrl) p.originalUrl = 1
        rows.push({ time, json: JSON.stringify([
          ...fields.map(k => k === 'scanRoot' ? roots.get(p.scanRoot) : p[k]),
          parseTags(p.userTags), rawKindOf(p.storageKey, p.rawKey), pickVersion(p),
        ]) })
      }
      if (batch.length < 512) break
      await yieldTurn()
    }
  } finally { reader.close() }
  if (!current()) return null
  // 与 TAKEN_SQL DESC, rowid DESC 一致。稳定排序保留同一时刻的逆序。
  rows.reverse().sort((a,b) => b.time - a.time)
  const reverse = new Map<string, string[]>()
  for (const [id, group] of related) {
    // 与成片反查的拍摄时间升序、编号升序一致。
    group.sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    reverse.set(id, group.map(p => p.id))
  }
  const header = { columns, roots: [...roots.keys()], screen: onDemandPreviewUrl('{id}').split(encodeURIComponent('{id}')) }
  const parts = [Buffer.from(JSON.stringify(header).slice(0, -1) + ',"rows":[')]
  for (let i = 0; i < rows.length; i += 1024) {
    if (!current()) return null
    parts.push(Buffer.from((i ? ',' : '') + rows.slice(i, i + 1024).map(r => r.json).join(',')))
    await yieldTurn()
  }
  parts.push(Buffer.from(']}'))
  const body = Buffer.concat(parts)
  const compressed = await compress(body, { level: 1 })
  if (!current()) return null
  if (token) saveLayout(db, token, compressed)
  if (!background) edits = reverse
  return { databaseId, compressed }
}

export function photoIndex(): Promise<Index> {
  const db = getDB()
  if (owner !== db || previewRevision !== previewUrlRevision) {
    if (owner !== db) nextBuild = 0
    owner = db
    previewRevision = previewUrlRevision
    invalidatePhotoIndex()
  }
  if (!cached) {
    clearTimeout(timer)
    const pending: Promise<Index> = Promise.resolve().then(() => build(db, () => cached === pending))
      .then(result => result && cached === pending ? result : photoIndex())
      .catch(err => { if (cached === pending) invalidatePhotoIndex(); throw err })
    cached = pending
  }
  if (revision === 0) return cached
  if (!encoded || encodedRevision !== revision) {
    const base = cached
    const at = encodedRevision = revision
    encoded = base.then(async index => {
      if (cached !== base || revision !== at) return photoIndex()
      const suffix = Buffer.from(',"marks":' + JSON.stringify([...marks.values()]) + '}')
      const original = await unpackIndex(index.compressed)
      const body = Buffer.concat([original.subarray(0, -1), suffix])
      const compressed = await compress(body, { level: 1 })
      if (cached !== base || revision !== at) return photoIndex()
      return { databaseId: index.databaseId, compressed }
    }).catch(err => {
      if (cached === base && revision === at) encoded = undefined
      throw err
    })
  }
  return encoded
}
