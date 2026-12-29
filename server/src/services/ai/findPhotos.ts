import { randomUUID } from 'node:crypto'
import { currentDatabaseId, getDB } from '../../db'
import { filterToSql, type PhotoFilter } from '../photoFilter'
import { loadJob, scopeSql, selection } from './store'
import { AiError, modelKey } from './client'
import { assertAiAvailable } from './index'
import type { AiLibrary } from './contracts'

type Library = Pick<AiLibrary, 'vector' | 'vectors' | 'ensureVector' | 'encodeImage' | 'encodeText'>
type Query = { kind: 'text'; text: string } | { kind: 'photo'; photoId: string; saved?: boolean }
  | { kind: 'image'; bytes: Buffer } | { kind: 'saved'; key: string }
type Match = { photoId: string; score: number }
type Reference = { model: string; vector: Float32Array; expires: number }
const limit = 200
const progressBatch = 8
export const maxPage = 1024

export class FindError extends Error {
  constructor(public code: 'expired' | 'library' | 'invalid' | 'unavailable' | 'reference' | 'disabled' | 'scope') { super(code) }
}

function magnitude(vector: Float32Array, dimension: number) {
  if (vector.length !== dimension) throw new AiError('protocol')
  let sum = 0
  for (let i = 0; i < dimension; i++) sum += vector[i] * vector[i]
  if (!Number.isFinite(sum) || !sum) throw new AiError('protocol')
  return Math.sqrt(sum)
}

// 只留前 200 个编号与分数，同分按编号排序，避免依赖数据库遍历顺序。
export function rankPhotos(rows: ReturnType<Library['vectors']>, target: Float32Array, dimension: number, exclude?: string) {
  const norm = magnitude(target, dimension)
  const matches: Match[] = []
  let candidates = 0
  for (const { photoId, vector } of rows) {
    if (photoId === exclude) continue
    const length = magnitude(vector, dimension)
    candidates++
    let dot = 0
    for (let i = 0; i < dimension; i++) dot += target[i] * vector[i]
    const score = dot / (norm * length)
    let lo = 0, hi = matches.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const m = matches[mid]
      if (m.score > score || (m.score === score && m.photoId < photoId)) lo = mid + 1
      else hi = mid
    }
    if (lo < limit) {
      matches.splice(lo, 0, { photoId, score })
      if (matches.length > limit) matches.pop()
    }
  }
  return { ids: matches.map(m => m.photoId), capped: candidates > limit }
}

function scope(database: string, filter: PhotoFilter) {
  assertAiAvailable()
  if (!database || database !== currentDatabaseId()) throw new FindError('library')
  const { activeModel: model, mode, model: next, paused, scopes } = loadJob('clip')
  if (model && (model.task !== 'clip' || !model.dimension || model.normalization !== 'l2')) throw new AiError('model')
  const identity = model && modelKey(model)
  const enabled = mode !== 'off' && !paused && !!next && modelKey(next) === identity
  const allowed = scopeSql(scopes.length ? scopes : undefined)
  const q = selection('clip', model)
  const f = filterToSql(filter)
  const sql = `${q.sql} AND (${f.where})`
  const params = [...q.params, ...f.params]
  const db = getDB()
  function coverage() {
    const counts = db.prepare(`SELECT COUNT(*) total, COUNT(r.photoId)-COUNT(r.error) analysed, COUNT(r.error) failed,
      COUNT(*) FILTER (WHERE ? AND (r.photoId IS NULL OR r.error IS NOT NULL) AND (${allowed.where})) fillable ${sql}`)
      .get(Number(enabled), ...allowed.params, ...params) as { total: number; analysed: number; failed: number; fillable: number }
    const pageSize = Math.min(maxPage, Math.ceil(progressBatch * counts.total / Math.max(1, counts.fillable)))
    return { ...counts, pageSize }
  }
  function* candidates() {
    const rows = db.prepare(`SELECT r.photoId,r.payload ${sql} AND r.payload IS NOT NULL`).iterate(...params)
    for (const { photoId, payload } of rows as Iterable<{ photoId: string; payload: Buffer }>) {
      if (payload.length !== model!.dimension! * Float32Array.BYTES_PER_ELEMENT) throw new AiError('storage')
      yield { photoId, vector: new Float32Array(Uint8Array.from(payload).buffer) }
    }
  }
  const missing = (ids: string[]) => db.prepare(`SELECT p.id ${sql} AND p.id IN (SELECT value FROM json_each(?))
    AND r.payload IS NULL AND (${allowed.where})`).pluck().all(...params, JSON.stringify(ids), ...allowed.params) as string[]
  return { model, identity, enabled, coverage, candidates, missing, mode }
}

export function previewFind(database: string, filter: PhotoFilter) {
  const s = scope(database, filter)
  return { ...s.coverage(), identity: s.identity, enabled: s.enabled }
}

// 前端保留确认时筛出的照片，分批传编号。中止请求、换库、换模型或关闭分析后不再取下一张。
export async function fillPhotos(library: Library, database: string, filter: PhotoFilter, identity: string, ids: string[], remaining: number, stopped: () => boolean) {
  let added = 0, failed = 0
  const start = scope(database, filter)
  if (!start.enabled || identity !== start.identity) throw new AiError('model')
  const missing = new Set(start.missing(ids))
  let processed = 0
  for (const id of ids) {
    // 已有向量可以整页跳过。每批返回进度，下一批继续按原顺序取编号。
    if (added + failed >= progressBatch) break
    processed++
    if (!missing.delete(id)) continue
    if (stopped() || added + failed >= remaining) break
    const s = scope(database, filter)
    if (!s.model || !s.enabled || identity !== s.identity) throw new AiError('model')
    if (!s.missing([id]).length) continue
    try {
      await library.ensureVector(id)
      added++
    } catch (e) {
      if (!(e instanceof AiError) || e.code !== 'image') throw e
      failed++
    }
  }
  return { added, failed, processed }
}

export function createFinder(library: Library) {
  // 改筛选时只重排。临时向量既不写库也不发给前端，不留描述、原图或文件名。
  const references = new Map<string, Reference>()
  function remember(model: string, vector: Float32Array) {
    const key = randomUUID()
    if (references.size >= 32) references.delete(references.keys().next().value!)
    references.set(key, { model, vector, expires: Date.now() + 30 * 60_000 })
    return key
  }

  return async function find(database: string, filter: PhotoFilter, query: Query) {
    const { model, identity, mode } = scope(database, filter)
    if (!model || !identity || !model.dimension) throw new FindError('unavailable')
    const version = database + identity
    let target: Float32Array
    let key: string | null = null
    switch (query.kind) {
      case 'text':
        if (mode === 'off') throw new FindError('disabled')
        target = await library.encodeText(query.text)
        break
      case 'image':
        if (mode === 'off') throw new FindError('disabled')
        target = await library.encodeImage(query.bytes)
        break
      case 'photo': {
        const vector = library.vector(query.photoId)
        if (!vector && query.saved) throw new FindError('reference')
        if (!vector && mode === 'off') throw new FindError('disabled')
        if (!vector && !scope(database, {}).missing([query.photoId]).length) throw new FindError('scope')
        target = vector ?? await library.ensureVector(query.photoId)
        break
      }
      case 'saved': {
        const ref = references.get(query.key)
        if (!ref || ref.model !== version || ref.expires <= Date.now()) throw new FindError('expired')
        key = query.key
        target = ref.vector
        break
      }
    }
    const current = scope(database, filter)
    if (current.identity !== identity) throw new AiError('model')
    if (query.kind === 'image') {
      magnitude(target, model.dimension)
      return { key: remember(version, target) }
    }
    const result = rankPhotos(current.candidates(), target, model.dimension, query.kind === 'photo' ? query.photoId : undefined)
    if (query.kind === 'text') key = remember(version, target)
    return { ...current.coverage(), identity, enabled: current.enabled, ...result, key }
  }
}
