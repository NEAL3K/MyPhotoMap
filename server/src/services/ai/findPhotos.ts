import { readRevision } from '../readRevision'
import { readAlbum } from '../albumRead'
import { createHash, randomUUID } from 'node:crypto'
import { currentDatabaseId, getDB, getOpenDB } from '../../db'
import { FROM_PHOTOS } from '../photoQuery'
import { filterToSql, type PhotoFilter } from '../photoFilter'
import { eligible, FAILED, loadFeature, photo, selection } from './store'
import { inferPhoto, serial, signalFor } from './inference'
import { AiError, modelKey } from './client'
import { aiLibrary, assertAiAvailable } from './index'
import type { AiLibrary } from './contracts'

type Library = Pick<AiLibrary, 'vector' | 'vectors' | 'encodeImage' | 'encodeText'>
type Query = { kind: 'text'; text: string } | { kind: 'photo'; photoId: string }
  | { kind: 'image'; bytes: Buffer } | { kind: 'saved'; key: string }
type Match = { photoId: string; score: number }
type Reference = { model: string; vector: Float32Array; expires: number; source?: { id: string; fingerprint: string } }
const limit = 200
const missingPageSize = 48
export const missingGroups = ['pending', 'failed'] as const
type MissingGroup = typeof missingGroups[number]

export class FindError extends Error {
  constructor(public code: 'expired' | 'library' | 'invalid' | 'unavailable') { super(code) }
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
    candidates++
    const length = magnitude(vector, dimension)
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
  // 图库关闭、识别暂停、没连上服务时，已有的结果照常能搜，所以只看哪个模型正在提供结果
  const { active: model } = loadFeature('clip')
  if (model && (model.task !== 'clip' || !model.dimension || model.normalization !== 'l2')) throw new AiError('model')
  const identity = model && modelKey(model)
  const q = selection('clip', model)
  const f = filterToSql(filter)
  const sql = `${q.sql} AND (${f.where})`
  const params = [...q.params, ...f.params]
  const db = getDB()
  function coverage() {
    // 主键覆盖所有已处理的照片。失败和清除记录没有向量，单独从小索引扣除。
    const source = f.where === '1=1' ? 'photos p' : FROM_PHOTOS
    const { total, analysed, failed } = db.prepare(`SELECT COUNT(*) total, COUNT(a.photoId)-COUNT(r.photoId) analysed,
      COUNT(*) FILTER (WHERE ${FAILED}) failed FROM ${source}
      LEFT JOIN ai_results a ON a.task=? AND a.model=? AND a.photoId=p.id
      LEFT JOIN ai_results r INDEXED BY ai_missing ON r.task=a.task AND r.model=a.model AND r.photoId=a.photoId AND r.payload IS NULL
      WHERE ${eligible} AND (${f.where})`).get(...params) as Record<string, number>
    return { total, analysed, failed, unanalysed: total - analysed - failed }
  }
  function missingPage(group: MissingGroup, requested: number) {
    const counts = coverage()
    const pages = Math.ceil((group === 'failed' ? counts.failed : counts.unanalysed) / missingPageSize)
    const page = Math.max(1, Math.min(requested, pages))
    const ids = pages ? db.prepare(`SELECT p.id ${sql} AND r.payload IS NULL AND COALESCE(${FAILED},0)=?
      ORDER BY p.id LIMIT ? OFFSET ?`).pluck().all(...params, Number(group === 'failed'), missingPageSize, (page - 1) * missingPageSize) as string[] : []
    return { ...counts, identity, ids, page, pages }
  }
  function* candidates() {
    const rows = db.prepare(`SELECT r.photoId,r.payload ${sql} AND r.payload IS NOT NULL`).raw().iterate(...params)
    for (const [photoId, payload] of rows as Iterable<[string, Buffer]>) {
      if (payload.length !== model!.dimension! * Float32Array.BYTES_PER_ELEMENT) throw new AiError('storage')
      yield { photoId, vector: new Float32Array(payload.buffer, payload.byteOffset, model!.dimension!) }
    }
  }
  return { model, identity, coverage, candidates, missingPage }
}

export function listMissing(database: string, filter: PhotoFilter, group: MissingGroup, page: number) {
  return scope(database, filter).missingPage(group, page)
}

const previews = new WeakMap<ReturnType<typeof getDB>, { key: string; counts: ReturnType<ReturnType<typeof scope>['coverage']> }>()

export function previewFind(database: string, filter: PhotoFilter) {
  const s = scope(database, filter)
  const db = getDB()
  const key = JSON.stringify([s.identity, filter, readRevision('clip')])
  const cached = previews.get(db)
  if (!db.inTransaction && cached?.key === key) return { ...cached.counts, identity: s.identity }
  const counts = s.coverage()
  if (!db.inTransaction) previews.set(db, { key, counts })
  return { ...counts, identity: s.identity }
}

export type Ranking = {
  kind: 'rank'; database: string; identity: string; filter: PhotoFilter; target: Float32Array; exclude?: string; stored?: boolean
}

export function rankSnapshot({ database, identity, filter, target, exclude, stored }: Ranking) {
  const current = scope(database, filter)
  if (current.identity !== identity || !current.model?.dimension) throw new AiError('model')
  // 参考照片在排队时可能刚好完成识别，优先读取与候选同一快照中的特征。
  const reference = stored && exclude ? aiLibrary.vector(exclude) ?? target : target
  const result = rankPhotos(current.candidates(), reference, current.model.dimension, exclude)
  return { ...current.coverage(), identity, ...result }
}

export function createFinder(library: Library) {
  // 改筛选时只重排。临时向量既不写库也不发给前端，不留描述、原图或文件名。
  const references = new Map<string, Reference>()
  function remember(model: string, vector: Float32Array, source?: Reference['source']) {
    const key = randomUUID()
    if (references.size >= 32) references.delete(references.keys().next().value!)
    references.set(key, { model, vector, source, expires: Date.now() + 30 * 60_000 })
    return key
  }

  const last = new WeakMap<ReturnType<typeof getDB>, { key: string; result: ReturnType<typeof rankSnapshot> }>()
  return async function find(database: string, filter: PhotoFilter, query: Query, signal = new AbortController().signal) {
    signal.throwIfAborted()
    const { model, identity } = scope(database, filter)
    if (!model || !identity || !model.dimension) throw new FindError('unavailable')
    const db = getDB()
    const revision = readRevision('clip')
    const version = database + identity
    let target: Float32Array
    let key: string | null = null
    let source: Reference['source']
    switch (query.kind) {
      case 'text':
        target = await library.encodeText(query.text, signal)
        break
      case 'image':
        target = await library.encodeImage(query.bytes, signal)
        break
      case 'photo': {
        const vector = library.vector(query.photoId)
        if (vector) {
          target = vector
          break
        }
        // 这张还没有识别过：当场识别一次，只用于这次查找，不写成功或失败记录
        const p = photo(query.photoId)
        if (!p) throw new AiError('image')
        const inference = AbortSignal.any([signal, signalFor('use:clip')])
        target = await serial(inference, () => {
          if (scope(database, {}).identity !== identity) throw new AiError('model')
          return inferPhoto('clip', model, p, inference, { persist: false })
        })
        source = { id: p.id, fingerprint: p.fingerprint }
        break
      }
      case 'saved': {
        const ref = references.get(query.key)
        if (!ref || ref.model !== version || ref.expires <= Date.now()) throw new FindError('expired')
        source = ref.source
        if (source && photo(source.id)?.fingerprint !== source.fingerprint) throw new FindError('expired')
        key = query.key
        target = ref.vector
        break
      }
    }
    const check = () => {
      signal.throwIfAborted()
      if (db !== getOpenDB()) throw new FindError('library')
      if (scope(database, filter).identity !== identity) throw new AiError('model')
    }
    check()
    if (query.kind === 'image') {
      magnitude(target, model.dimension)
      return { key: remember(version, target) }
    }
    const exclude = query.kind === 'photo' ? query.photoId : source?.id
    const cacheKey = JSON.stringify([revision, identity, filter, exclude, createHash('sha256').update(target).digest('hex')])
    const hit = readRevision('clip') === revision ? last.get(db) : undefined
    let result = hit?.key === cacheKey ? hit.result : undefined
    if (!result) {
      try {
        const stored = query.kind === 'photo' && !source
        result = await readAlbum({ kind: 'rank', database, identity, filter, target, exclude, stored }, signal) as ReturnType<typeof rankSnapshot>
      } finally {
        // 即使线程先发现模型切换，也在这里核对主连接和请求。
        check()
      }
      // 扫描和识别持续写入时，当前事务的结果仍完整，只是不再适合下次复用。
      if (readRevision('clip') === revision) last.set(db, { key: cacheKey, result })
    }
    if (query.kind === 'text' || query.kind === 'photo' && source) key = remember(version, target, source)
    return { ...result, key }
  }
}
