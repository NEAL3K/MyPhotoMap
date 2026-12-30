import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { getRow, membershipSql, parseStoredFilter } from '../albums'
import { FROM_PHOTOS } from '../photoQuery'
import { libraryRootClause, resolveRootOpt } from '../libraryRoot'
import { AiError, isAiTask, modelKey, parseModel, withDevice } from './client'
import type { AiCoverage, AiFailure, AiModel, AiPlan, AiScope, AiTask, OcrResult } from './contracts'
import { fingerprint } from './schema'

export type Job = AiPlan & { activeModel: AiModel | null; paused: boolean; error: AiFailure | null; scopeLimited?: boolean }
export type Photo = { id: string; fingerprint: string; storageKey: string; previewKey: string | null; mimeType: string | null; fileSize: number; lastModified: string }
type Clause = { where: string; params: unknown[] }
type Stored = { photoId: string; payload: Buffer; device: string | null }
const eligible = 'p.storageKey IS NOT NULL AND p.rawNoPreview IS NOT 1 AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId=p.id)'

export function taskOf(task: unknown): AiTask {
  if (!isAiTask(task)) throw new ApiError(400, '识别类型无效')
  return task
}
export function scopesOf(task: AiTask, input: unknown, allowEmpty = false): AiScope[] {
  if (!Array.isArray(input) || (!allowEmpty && !input.length) || input.length > 100) throw new ApiError(400, '请选择识别范围，最多 100 项')
  const scopes = new Map<string, AiScope>()
  for (const s of input) {
    let scope: AiScope
    if (s?.kind === 'album' && Number.isSafeInteger(s.albumId) && s.albumId > 0) {
      getRow(s.albumId)
      scope = { kind: 'album', albumId: s.albumId }
    } else if (s?.kind === 'library' && task !== 'ocr' && (s.root === null || (typeof s.root === 'string' && s.root.trim()))) {
      const root = resolveRootOpt(s.root)!
      const { sql, args } = libraryRootClause(root)
      if (!getDB().prepare('SELECT 1 FROM photos p WHERE ' + sql + ' LIMIT 1').get(...args)) throw new ApiError(404, '图库不存在')
      scope = { kind: 'library', root }
    } else throw new ApiError(400, task === 'ocr' ? '请选择相册' : '识别范围无效')
    scopes.set(JSON.stringify(scope), scope)
  }
  return [...scopes.values()]
}

export function loadJob(task: AiTask): Job {
  const db = getDB()
  const r = db.prepare('SELECT * FROM ai_jobs WHERE task=?').get(task) as
    { mode: AiPlan['mode']; model: string; active: string; paused: number; error: AiFailure | null; scopeLimited: number } | undefined
  const scopes = db.prepare('SELECT scope FROM ai_scopes WHERE task=?').pluck().all(task) as string[]
  return { task, scopes: scopes.map(s => JSON.parse(s)), mode: r?.mode ?? 'off',
    model: r?.model ? JSON.parse(r.model) : null, activeModel: r?.active ? JSON.parse(r.active) : null,
    paused: !!r?.paused, error: r?.error ?? null, scopeLimited: r ? r.scopeLimited !== 0 : false }
}
export function saveJob(j: Job) {
  const db = getDB()
  const limited = j.scopes.length > 0 || j.mode === 'eager' || (j.scopeLimited ?? loadJob(j.task).scopeLimited)
  db.prepare('INSERT OR REPLACE INTO ai_jobs(task,mode,model,active,paused,error,scopeLimited) VALUES (?,?,?,?,?,?,?)')
    .run(j.task, j.mode, JSON.stringify(j.model), JSON.stringify(j.activeModel), Number(j.paused), j.error, Number(limited))
  db.prepare('DELETE FROM ai_scopes WHERE task=?').run(j.task)
  const add = db.prepare('INSERT INTO ai_scopes(task,scope) VALUES (?,?)')
  for (const scope of j.scopes) add.run(j.task, JSON.stringify(scope))
}
export function planJob(plan: AiPlan): Job {
  const task = taskOf(plan?.task)
  const current = loadJob(task)
  const { mode } = plan
  if (mode === 'off') return { ...current, mode, paused: false, error: null, model: current.activeModel }
  if (mode !== 'on-demand' && mode !== 'eager') throw new ApiError(400, '识别方式无效')
  const scopes = scopesOf(task, plan.scopes, mode === 'on-demand')
  const model = parseModel(plan.model)
  if (task !== model.task || !model.ready) throw new AiError('model')
  const activeModel = current.activeModel ?? model
  if (mode !== 'eager' && modelKey(activeModel) !== modelKey(model)) {
    throw new ApiError(409, '切换模型前，请选择范围并预先建立索引')
  }
  const scopeLimited = scopes.length > 0 || (current.scopeLimited && plan.unrestricted !== true)
  return { task, mode, scopes, model, activeModel, paused: false, error: null, scopeLimited }
}

/** 新分析的范围。只有明确不限范围的按需返回 undefined，授权对象全部移除后返回 []。
 * 暂停、关闭和模型切换另行检查。已保存结果的读取不受新分析权限影响。 */
export function analysisScopes(job: Job): AiScope[] | undefined {
  if (job.task !== 'ocr' && job.mode === 'on-demand' && job.scopeLimited === false && !job.scopes.length) return undefined
  return job.scopes
}

export function scopeSql(scopes?: AiScope[]): Clause {
  if (!scopes) return { where: '1', params: [] }
  if (!scopes.length) return { where: '0', params: [] }
  const clauses = scopes.map(s => {
    if (s.kind === 'album') {
      try {
        return membershipSql(s.albumId, parseStoredFilter(getRow(s.albumId).filter))
      } catch (e) {
        // 新请求已由 scopesOf 校验。队列等待推理时相册可能被删除，旧范围只去掉这一本。
        if (e instanceof ApiError && e.status === 404) return { where: '0', params: [] }
        throw e
      }
    }
    const { sql, args } = libraryRootClause(s.root)
    return { where: sql, params: args }
  })
  return { where: '(' + clauses.map(c => '(' + c.where + ')').join(' OR ') + ')', params: clauses.flatMap(c => c.params) }
}

// 模型、照片版本有效性、垃圾桶与动态相册成员共用同一选择条件。版本变更由 ai_version 同事务清除。
export function selection(task: AiTask, model: AiModel | null, scopes?: AiScope[]) {
  const { where, params } = scopeSql(scopes)
  return {
    sql: `FROM ${FROM_PHOTOS} LEFT JOIN ai_results r ON r.task=? AND r.model=? AND r.photoId=p.id WHERE ${eligible} AND ${where}`,
    params: [task, model && modelKey(model), ...params],
  }
}
export function count(task: AiTask, model: AiModel | null, scopes: AiScope[]): AiCoverage {
  const q = selection(task, model, scopes)
  const c = getDB().prepare(`SELECT count(*) total, count(r.photoId)-count(r.error) analysed, count(r.error) failed ${q.sql}`)
    .get(...q.params) as AiCoverage
  return { ...c, pending: c.total - c.analysed - c.failed }
}
/** 先报告任务级错误，再查不可读照片中是否有仍能使用的旧结果。只看本次授权的照片。 */
export function blockingFailure(j: Job) {
  const q = selection(j.task, j.model, j.scopes)
  return getDB().prepare(`SELECT r.error, EXISTS (
    SELECT 1 FROM ai_results old WHERE old.task=r.task AND old.photoId=p.id AND old.model=? AND old.payload IS NOT NULL
  ) AS hasPrevious ${q.sql} AND r.error IS NOT NULL
    ORDER BY r.error <> 'image' DESC, hasPrevious DESC LIMIT 1`)
    .get(j.activeModel && modelKey(j.activeModel), ...q.params) as { error: AiFailure; hasPrevious: number } | undefined
}
export function readableScopes(job: Job, scopes: AiScope[]) {
  if (job.task !== 'ocr') return scopes
  const selected = new Set(job.scopes.map(s => JSON.stringify(s)))
  return scopes.filter(s => selected.has(JSON.stringify(s)))
}

export function photo(id: string, scopes?: AiScope[]) {
  const s = scopeSql(scopes)
  return getDB().prepare(`SELECT p.id,p.storageKey,p.previewKey,p.mimeType,p.fileSize,p.lastModified,${fingerprint('p')} fingerprint
    FROM ${FROM_PHOTOS} WHERE p.id=? AND ${eligible} AND ${s.where}`).get(id, ...s.params) as Photo | undefined
}
/** 分页只取编号，不跨推理持有读事务。处理前和落库前再查当时的成员。 */
export function pending(job: Job, after: string) {
  const q = selection(job.task, job.model, job.scopes)
  return getDB().prepare(`SELECT p.id ${q.sql} AND p.id>? AND r.photoId IS NULL ORDER BY p.id LIMIT 128`)
    .pluck().all(...q.params, after) as string[]
}
export function writeResult(model: AiModel, p: Photo, payload: Buffer | null, error: AiFailure | null, device: string | null = null) {
  getDB().prepare('INSERT OR REPLACE INTO ai_results(task,model,photoId,fingerprint,payload,error,device) VALUES (?,?,?,?,?,?,?)')
    .run(model.task, modelKey(model), p.id, p.fingerprint, payload, error, device)
}
function* rows(job: Job, scopes?: AiScope[], id?: string) {
  if (!job.activeModel) return
  const q = selection(job.task, job.activeModel, scopes)
  if (id !== undefined) q.params.push(id)
  const query = getDB().prepare(`SELECT r.photoId,r.payload,r.device ${q.sql} AND r.payload IS NOT NULL ${id !== undefined ? 'AND p.id=?' : ''}`)
  yield* query.iterate(...q.params) as Iterable<Stored>
}
export function* vectors(scopes?: AiScope[], id?: string) {
  const job = loadJob('clip')
  for (const { photoId, payload, device } of rows(job, scopes && scopesOf('clip', scopes, true), id)) {
    if (payload.length !== job.activeModel!.dimension! * 4) throw new AiError('storage')
    yield { photoId, vector: withDevice(new Float32Array(Uint8Array.from(payload).buffer), device) }
  }
}
export function* ocrRows(albumIds?: number[], id?: string) {
  const job = loadJob('ocr')
  const scopes = albumIds ? scopesOf('ocr', albumIds.map(albumId => ({ kind: 'album', albumId })), true) : job.scopes
  for (const { photoId, payload, device } of rows(job, id === undefined ? readableScopes(job, scopes) : undefined, id)) {
    yield { photoId, result: withDevice(JSON.parse(payload.toString()) as OcrResult, device) }
  }
}

export function removeResults(job: Job, scopes: AiScope[]) {
  const selected = scopeSql(scopes)
  const keep = job.task === 'ocr' ? scopeSql(job.scopes) : scopeSql([])
  const sql = `SELECT p.id FROM ${FROM_PHOTOS} WHERE ${selected.where} AND NOT ${keep.where}`
  const args = [...selected.params, ...keep.params]
  const db = getDB()
  const ids = db.prepare(sql).pluck().all(...args) as string[]
  db.prepare(`DELETE FROM ai_results WHERE task=? AND photoId IN (${sql})`).run(job.task, ...args)
  return ids
}

export function completed(model: AiModel, photoId: string): boolean {
  return !!getDB().prepare('SELECT 1 FROM ai_results WHERE task=? AND model=? AND photoId=? AND error IS NULL')
    .get(model.task, modelKey(model), photoId)
}
export function invalidate(job: Job, failedOnly: boolean) {
  const { where, params } = scopeSql(job.scopes)
  getDB().prepare(`DELETE FROM ai_results WHERE task=? AND model=? ${failedOnly ? 'AND error IS NOT NULL' : ''}
    AND photoId IN (SELECT p.id FROM ${FROM_PHOTOS} WHERE ${where})`).run(job.task, modelKey(job.model!), ...params)
}
