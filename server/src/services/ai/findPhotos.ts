import { randomUUID } from 'node:crypto'
import { currentDatabaseId, getDB } from '../../db'
import { filterToSql, type PhotoFilter } from '../photoFilter'
import { analysisScopes, loadJob, photo, scopeSql, selection } from './store'
import { inferPhoto, serial, signalFor } from './inference'
import { AiError, modelKey } from './client'
import { assertAiAvailable } from './index'
import type { AiLibrary } from './contracts'

type Library = Pick<AiLibrary, 'vector' | 'vectors' | 'ensureVector' | 'encodeImage' | 'encodeText'>
type Query = { kind: 'text'; text: string } | { kind: 'photo'; photoId: string; saved?: boolean }
  | { kind: 'temporary'; photoId: string }
  | { kind: 'image'; bytes: Buffer } | { kind: 'saved'; key: string }
type Match = { photoId: string; score: number }
type Reference = { model: string; vector: Float32Array; expires: number; source?: { id: string; fingerprint: string } }
const limit = 200
const missingPageSize = 48
export const missingGroups = ['pending', 'outside', 'failedInside', 'failedOutside'] as const
type MissingGroup = typeof missingGroups[number]
const progressBatch = 8
export const maxPage = 1024

export class FindError extends Error {
  constructor(public code: 'expired' | 'library' | 'invalid' | 'unavailable' | 'reference' | 'disabled' | 'paused' | 'scope') { super(code) }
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
  const job = loadJob('clip')
  const { activeModel: model, mode, model: next, paused } = job
  if (model && (model.task !== 'clip' || !model.dimension || model.normalization !== 'l2')) throw new AiError('model')
  const identity = model && modelKey(model)
  const enabled = mode !== 'off' && !paused && !!next && modelKey(next) === identity
  // 限定新分析。删除最后一个选择不等于授权全库，已有有效向量仍按画廊筛选读取。
  const allowed = scopeSql(analysisScopes(job))
  const q = selection('clip', model)
  const f = filterToSql(filter)
  const sql = `${q.sql} AND (${f.where})`
  const params = [...q.params, ...f.params]
  const db = getDB()
  // 计划暂停时仍按原范围分组。缺失和失败互斥，计划外的两类都不能补齐。
  const inPlan = `COALESCE((${allowed.where}), 0)`
  function coverage() {
    const { total, analysed, failed, pending, failedInside } = db.prepare(`SELECT COUNT(*) total,
      COUNT(r.photoId)-COUNT(r.error) analysed, COUNT(r.error) failed,
      COUNT(*) FILTER (WHERE r.photoId IS NULL AND ${inPlan}) pending,
      COUNT(*) FILTER (WHERE r.error IS NOT NULL AND ${inPlan}) failedInside ${sql}`)
      .get(...allowed.params, ...allowed.params, ...params) as Record<string, number>
    const unanalysed = total - analysed - failed
    const groups = { pending, outside: unanalysed - pending, failedInside, failedOutside: failed - failedInside }
    const fillable = enabled ? pending + failedInside : 0
    const pageSize = Math.min(maxPage, Math.ceil(progressBatch * total / Math.max(1, fillable)))
    return { total, analysed, unanalysed, failed, groups, fillable, pageSize }
  }
  function missingPage(group: MissingGroup, requested: number) {
    const counts = coverage()
    const pages = Math.ceil(counts.groups[group] / missingPageSize)
    const page = Math.max(1, Math.min(requested, pages))
    const state = group === 'pending' || group === 'outside' ? 'r.photoId IS NULL' : 'r.error IS NOT NULL'
    const inside = group === 'pending' || group === 'failedInside'
    const ids = pages ? db.prepare(`SELECT p.id ${sql} AND ${state} AND ${inside ? '' : 'NOT'} ${inPlan}
      ORDER BY p.id LIMIT ? OFFSET ?`).pluck().all(...params, ...allowed.params, missingPageSize, (page - 1) * missingPageSize) as string[] : []
    return { ...counts, identity, enabled, ids, page, pages }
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
  function requireAnalysis() {
    if (mode === 'off') throw new FindError('disabled')
    if (paused) throw new FindError('paused')
    if (!enabled) throw new AiError('model')
  }
  return { model, identity, enabled, coverage, candidates, missing, missingPage, requireAnalysis }
}

export function listMissing(database: string, filter: PhotoFilter, group: MissingGroup, page: number) {
  return scope(database, filter).missingPage(group, page)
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
  function remember(model: string, vector: Float32Array, source?: Reference['source']) {
    const key = randomUUID()
    if (references.size >= 32) references.delete(references.keys().next().value!)
    references.set(key, { model, vector, source, expires: Date.now() + 30 * 60_000 })
    return key
  }

  return async function find(database: string, filter: PhotoFilter, query: Query) {
    const { model, identity, requireAnalysis } = scope(database, filter)
    if (!model || !identity || !model.dimension) throw new FindError('unavailable')
    const version = database + identity
    let target: Float32Array
    let key: string | null = null
    let source: Reference['source']
    switch (query.kind) {
      case 'text':
        requireAnalysis()
        target = await library.encodeText(query.text)
        break
      case 'image':
        requireAnalysis()
        target = await library.encodeImage(query.bytes)
        break
      case 'photo':
      case 'temporary': {
        const vector = library.vector(query.photoId)
        if (vector) {
          target = vector
          break
        }
        requireAnalysis()
        const p = photo(query.photoId)
        if (!p) throw new AiError('image')
        if (query.kind === 'photo') {
          if (!scope(database, {}).missing([query.photoId]).length) throw new FindError('scope')
          if (query.saved) throw new FindError('reference')
          target = await library.ensureVector(query.photoId)
          break
        }
        // 仅用户确认的这张参考图可越过计划范围。沿用单张派生 JPEG 与版本检查，不写成功或失败记录。
        const signal = signalFor('clip')
        target = await serial(signal, () => {
          const current = scope(database, {})
          current.requireAnalysis()
          if (current.identity !== identity) throw new AiError('model')
          return inferPhoto('clip', model, p, undefined, signal, false)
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
    const current = scope(database, filter)
    if (current.identity !== identity) throw new AiError('model')
    if (query.kind === 'image') {
      magnitude(target, model.dimension)
      return { key: remember(version, target) }
    }
    const exclude = query.kind === 'photo' || query.kind === 'temporary' ? query.photoId : source?.id
    const result = rankPhotos(current.candidates(), target, model.dimension, exclude)
    if (query.kind === 'text' || query.kind === 'temporary' && source) key = remember(version, target, source)
    return { ...current.coverage(), identity, enabled: current.enabled, ...result, key }
  }
}
