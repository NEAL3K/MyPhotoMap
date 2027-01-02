import { getDB, getSetting, setSetting } from '../../db'
import { ApiError } from '../../utils/apiError'
import { FROM_PHOTOS } from '../photoQuery'
import { AiError, isAiTask, modelKey, withDevice } from './client'
import { type AiFailure, type AiModel, type AiTask, type Clause, type ModelId, type OcrResult } from './contracts'
import { moduleOf } from './modules'
import { progressCounts, rootListSql } from './progressCounts'
import { fingerprint } from './schema'

/** model 是要用来识别的，active 是正在提供结果的，两者不同就是正在换模型。chosen 是用户选中的，可能还没下载 */
export type Feature = { task: AiTask; model: AiModel | null; active: AiModel | null; chosen: ModelId | null; error: AiFailure | null }
export type Photo = { id: string; fingerprint: string; storageKey: string; previewKey: string | null; mimeType: string | null; fileSize: number; lastModified: string }
type Stored = { photoId: string; payload: Buffer; device: string | null }
/** 能识别的照片：在库里、有画面、不在垃圾桶 */
export const eligible = 'p.storageKey IS NOT NULL AND p.rawNoPreview IS NOT 1 AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId=p.id)'
/** 照片所在图库在开关表里的写法，没有归属文件夹的是空串 */
export const ROOT = "COALESCE(p.scanRoot,'')"
/** 用户清除过文字的照片。留一行标记，不算失败，也不再自动识别 */
const CLEARED = 'cleared'
export const FAILED = `(r.error IS NOT NULL AND r.error<>'${CLEARED}')`
export const rootKey = (root: string | null) => root ?? ''
export const rootOf = (key: string) => key || null

export function taskOf(task: unknown): AiTask {
  if (!isAiTask(task)) throw new ApiError(400, '识别类型无效')
  return task
}

export function loadFeature(task: AiTask): Feature {
  const r = getDB().prepare('SELECT * FROM ai_features WHERE task=?').get(task) as
    { model: string | null; active: string | null; chosen: string | null; error: AiFailure | null } | undefined
  const parse = (v?: string | null) => v ? JSON.parse(v) : null
  return { task, model: parse(r?.model), active: parse(r?.active), chosen: parse(r?.chosen), error: r?.error ?? null }
}
export function saveFeature(f: Feature) {
  const text = (v: unknown) => v ? JSON.stringify(v) : null
  getDB().prepare('INSERT OR REPLACE INTO ai_features(task,model,active,chosen,error) VALUES (?,?,?,?,?)')
    .run(f.task, text(f.model), text(f.active), text(f.chosen), f.error)
}
export function switching(f: Feature) {
  return !!(f.model && f.active && modelKey(f.model) !== modelKey(f.active))
}

const KEY_PAUSED = 'aiPaused'
/** 三项共用一个暂停，重启后还记得 */
export const isPaused = () => getSetting(KEY_PAUSED) === '1'
export const savePaused = (paused: boolean) => setSetting(KEY_PAUSED, paused ? '1' : '0')

// ---------- 每个图库的开关 ----------

const compareRoots = (a: string, b: string) => !a ? 1 : !b ? -1 : a.toLowerCase() < b.toLowerCase() ? -1 : 1
/** 现有的图库，顺序与图库列表相同 */
export function libraryRoots() {
  return (getDB().prepare(rootListSql(ROOT)).pluck().all() as string[]).sort(compareRoots)
}

/**
 * 每个图库的开关。唯一判断新图库开不开的地方：默认开启，有了模型就自动识别；
 * 只有用户手动关闭时才记成关闭，不会再自动打开。其他图库全都被手动关掉时，新图库也关闭
 */
export function switches(task: AiTask, roots = libraryRoots()): Map<string, boolean> {
  const db = getDB()
  const saved = new Map((db.prepare('SELECT root,enabled FROM ai_switches WHERE task=?').all(task) as { root: string; enabled: number }[])
    .map(r => [r.root, !!r.enabled]))
  const known = roots.filter(r => saved.has(r))
  const enabled = !known.length || known.some(r => saved.get(r))
  const add = db.prepare('INSERT OR IGNORE INTO ai_switches(task,root,enabled) VALUES (?,?,?)')
  return new Map(roots.map(root => {
    if (!saved.has(root)) {
      add.run(task, root, Number(enabled))
      saved.set(root, enabled)
    }
    return [root, saved.get(root)!]
  }))
}
export function saveSwitches(task: AiTask, roots: string[], enabled: boolean) {
  const save = getDB().prepare('INSERT OR REPLACE INTO ai_switches(task,root,enabled) VALUES (?,?,?)')
  for (const root of roots) save.run(task, root, Number(enabled))
}
/** 识别每张照片都要查，只读已经记下的开关。新图库由 switches 在排队前补上 */
export const enabledRoots = (task: AiTask) =>
  getDB().prepare('SELECT root FROM ai_switches WHERE task=? AND enabled=1').pluck().all(task) as string[]

/** 界面传来的图库。不存在的不接受，避免给以后同名的图库留下设置 */
export function rootsOf(input: unknown): string[] {
  if (!Array.isArray(input) || !input.length || input.some(r => r !== null && (typeof r !== 'string' || !r))) throw new ApiError(400, '请选择图库')
  const known = new Set(libraryRoots())
  const roots = [...new Set(input.map(rootKey))]
  if (roots.some(r => !known.has(r))) throw new ApiError(404, '图库不存在')
  return roots
}
export function inRoots(roots: string[]): Clause {
  return { where: `${ROOT} IN (SELECT value FROM json_each(?))`, params: [JSON.stringify(roots)] }
}

// ---------- 要识别哪些照片 ----------

/** 换模型或换服务之前已有的结果在哪些照片上。没有在换时返回 null */
function previous(f: Feature): Clause | null {
  if (!switching(f)) return moduleOf(f.task)?.previous?.() ?? null
  return {
    where: 'EXISTS (SELECT 1 FROM ai_results old WHERE old.task=? AND old.model=? AND old.photoId=p.id AND old.payload IS NOT NULL)',
    params: [f.task, modelKey(f.active!)],
  }
}

/**
 * 现在该识别的照片：开启的图库的全部照片。换模型对所有图库一起生效，所以还包括已关闭的图库里识别过的照片，
 * 换好以后旧模型的结果就不能用了，不带上它们会丢。全部关闭时什么都不识别，继续用原来的结果
 */
export function plan(f: Feature): Clause {
  const roots = enabledRoots(f.task)
  if (!roots.length) return { where: '0', params: [] }
  const on = inRoots(roots)
  const old = previous(f)
  return old ? { where: `(${on.where} OR ${old.where})`, params: [...on.params, ...old.params] } : on
}

// 模型、照片版本有效性、垃圾桶共用同一选择条件。版本变更由 ai_version 同事务清除。
export function selection(task: AiTask, model: AiModel | null, scope: Clause = { where: '1', params: [] }) {
  return {
    sql: `${resultSelection(FROM_PHOTOS, '?', '?')} AND ${scope.where}`,
    params: [task, model && modelKey(model), ...scope.params],
  }
}
function resultSelection(from: string, kind: string, version: string) {
  return `FROM ${from} LEFT JOIN ai_results r ON r.task=${kind} AND r.model=${version} AND r.photoId=p.id WHERE ${eligible}`
}
export type Counts = { total: number; analysed: number; failed: number; pending: number }
const metrics = {
  total: 'count(*)', analysed: 'COALESCE(sum(r.photoId IS NOT NULL AND r.error IS NULL),0)',
  failed: `COALESCE(sum(${FAILED}),0)`, pending: 'COALESCE(sum(r.photoId IS NULL),0)',
}
const COUNTS = Object.entries(metrics).map(([name, sql]) => `${sql} ${name}`).join(',')
/** 只有切换来源时，已关闭图库的部分照片仍然在计划里。 */
export function countsForPlan(f: Feature) {
  if (previous(f)) return null
  const progress = rootProgress(f.task, f.model)
  if (!progress.ready()) return null
  const roots = new Set(enabledRoots(f.task))
  const rows = progress.read()
  return [...rows.values()].filter(row => roots.has(row.root))
}
export function count(f: Feature): Counts {
  const q = selection(f.task, f.model, plan(f))
  return getDB().prepare(`SELECT ${COUNTS} ${q.sql}`).get(...q.params) as Counts
}
/** 按图库计数，与开关无关 */
export function countByRoot(task: AiTask, model: AiModel | null) {
  return rootProgress(task, model).read()
}
export function rootProgress(task: AiTask, model: AiModel | null) {
  // 按图库统计不接受地点筛选，省去每张照片对 place_groups 的查找。
  return progressCounts<Counts & { root: string }>('ai_results', task, model && modelKey(model), null, ROOT, () => metrics,
    (kind, version) => resultSelection('photos p', kind, version))
}
/** 失败的照片里有没有仍在使用原来结果的。有就不能换模型 */
export function losesPrevious(f: Feature) {
  const old = previous(f)
  if (!old) return false
  const q = selection(f.task, f.model, old)
  return !!getDB().prepare(`SELECT 1 ${q.sql} AND ${FAILED} LIMIT 1`).get(...q.params)
}

export function photo(id: string, scope: Clause = { where: '1', params: [] }) {
  return getDB().prepare(`SELECT p.id,p.storageKey,p.previewKey,p.mimeType,p.fileSize,p.lastModified,${fingerprint('p')} fingerprint
    FROM ${FROM_PHOTOS} WHERE p.id=? AND ${eligible} AND ${scope.where}`).get(id, ...scope.params) as Photo | undefined
}
/** 分页只取编号，不跨推理持有读事务。处理前和落库前再查当时的开关。 */
export function pending(f: Feature, root: string, after: string) {
  const q = selection(f.task, f.model, plan(f))
  return getDB().prepare(`SELECT p.id ${q.sql} AND ${ROOT}=? AND p.id>? AND r.photoId IS NULL ORDER BY p.id LIMIT 128`)
    .pluck().all(...q.params, root, after) as string[]
}

// ---------- 结果 ----------

export function writeResult(model: AiModel, p: Photo, payload: Buffer | null, error: AiFailure | null, device: string | null = null) {
  getDB().prepare('INSERT OR REPLACE INTO ai_results(task,model,photoId,fingerprint,payload,error,device) VALUES (?,?,?,?,?,?,?)')
    .run(model.task, modelKey(model), p.id, p.fingerprint, payload, error, device)
}
/** 标记这一张不再自动识别 */
export function markCleared(model: AiModel, p: Photo) {
  getDB().prepare('INSERT OR REPLACE INTO ai_results(task,model,photoId,fingerprint,error) VALUES (?,?,?,?,?)')
    .run(model.task, modelKey(model), p.id, p.fingerprint, CLEARED)
}
function* rows(f: Feature, id?: string) {
  if (!f.active) return
  const q = selection(f.task, f.active)
  if (id !== undefined) q.params.push(id)
  const query = getDB().prepare(`SELECT r.photoId,r.payload,r.device ${q.sql} AND r.payload IS NOT NULL ${id !== undefined ? 'AND p.id=?' : ''}`)
  yield* query.iterate(...q.params) as Iterable<Stored>
}
export function* vectors(id?: string) {
  const f = loadFeature('clip')
  for (const { photoId, payload, device } of rows(f, id)) {
    if (payload.length !== f.active!.dimension! * 4) throw new AiError('storage')
    yield { photoId, vector: withDevice(new Float32Array(Uint8Array.from(payload).buffer), device) }
  }
}
export function ocrOf(id: string): OcrResult | null {
  for (const { payload, device } of rows(loadFeature('ocr'), id)) return withDevice(JSON.parse(payload.toString()) as OcrResult, device)
  return null
}
export const hasResults = (task: AiTask, model: AiModel) =>
  !!getDB().prepare('SELECT 1 FROM ai_results WHERE task=? AND model=? AND payload IS NOT NULL LIMIT 1').get(task, modelKey(model))

/** 这些图库里的全部照片 */
export function photosIn(roots: string[]) {
  const s = inRoots(roots)
  return getDB().prepare(`SELECT p.id FROM photos p WHERE ${s.where}`).pluck().all(...s.params) as string[]
}
// 主键索引同时含有任务、照片编号和行号，固定旧版本不需要读取向量或文字正文。
// 沿模型、照片编号的索引顺序取行，减少相邻批次反复改写同一批索引页。
export function resultRows(task: AiTask, ids: string[]) {
  return getDB().prepare(`SELECT rowid, photoId FROM ai_results WHERE task=? AND photoId IN (SELECT value FROM json_each(?))
    ORDER BY model, photoId`).all(task, JSON.stringify(ids)) as { rowid: number; photoId: string }[]
}
export function removeResultRows(task: AiTask, rows: ReturnType<typeof resultRows>) {
  // 行号可能被其他照片复用。按行号定位，再核对照片和任务。
  const db = getDB()
  const remove = db.prepare('DELETE FROM ai_results NOT INDEXED WHERE rowid=? AND photoId=? AND task=?')
  db.transaction(() => {
    for (const row of rows) remove.run(row.rowid, row.photoId, task)
  })()
}
/** 只留正在用的和正要换成的模型 */
export function dropUnselected(f: Feature) {
  const keep = [f.model, f.active].filter(m => m !== null).map(modelKey)
  if (keep.length) getDB().prepare('DELETE FROM ai_results WHERE task=? AND model NOT IN (?,?)').run(f.task, keep[0], keep[1] ?? keep[0])
}
/** 后台只处理无记录的照片。单张主动识别可以覆盖失败或已清除的记录。 */
export function hasResult(model: AiModel, photoId: string, successfulOnly = false): boolean {
  return !!getDB().prepare('SELECT 1 FROM ai_results WHERE task=? AND model=? AND photoId=?' + (successfulOnly ? ' AND error IS NULL' : ''))
    .get(model.task, modelKey(model), photoId)
}
/** 准备期间可能关闭图库，或单独识别、清除这张的文字。后台只补当前仍缺结果的照片。 */
export function plannedPhoto(model: AiModel, id: string) {
  return hasResult(model, id) ? undefined : photo(id, plan(loadFeature(model.task)))
}
/** 即使画面版本相同，也不能沿用换路径之前准备的图。 */
export function samePhoto(p: Photo, planned?: AiModel) {
  const current = planned ? plannedPhoto(planned, p.id) : photo(p.id)
  return current?.fingerprint === p.fingerprint && current.storageKey === p.storageKey
}
/** 这些图库里的照片重新识别。failedOnly 只去掉失败记录 */
export function invalidate(f: Feature, roots: string[], failedOnly: boolean) {
  if (!f.model) return
  const s = inRoots(roots)
  getDB().prepare(`DELETE FROM ai_results AS r WHERE task=? AND model=? ${failedOnly ? 'AND ' + FAILED : ''}
    AND photoId IN (SELECT p.id FROM photos p WHERE ${s.where})`).run(f.task, modelKey(f.model), ...s.params)
}
