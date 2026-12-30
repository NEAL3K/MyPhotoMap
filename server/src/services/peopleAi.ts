import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { AiError, modelKey } from './ai/client'
import type { AiFailure, AiModel, AiModule, AiScope, FaceResult } from './ai/contracts'
import { aiLibrary, AiScopeError, registerAiModule } from './ai'
import { analysisScopes, loadJob, photo, scopeSql, selection, type Job } from './ai/store'
import { checkFaceService, getFaceService, normalizeEmbedding, PREFERRED_MODEL } from './faceClient'
import { groupPublished, publishFaces, staged, stageFaces, type FoundFace } from './faceResults'
import { hasFacePlan, pausePeople, peopleStatus, prepareFaces, usingLocalFaces } from './faceTask'
import { bumpFaces, getFaceModel, photoFaces } from './people'
import { findActiveTask } from './tasks'
import { broadcastEvent, onAppEvent } from './websocket'

export const faceTask = 'facial-recognition'
const lastMt = 'previousMtFaceModel'
// MT 的 detector/recognition 名称不能证明权重、预处理或输出兼容。两种服务始终隔离。
export const faceModelKey = (model: AiModel) => 'ai:' + modelKey(model)
const prepared = new WeakMap<FaceResult[], FoundFace[]>()

function checkModel(model: AiModel | null) {
  if (!model || model.task !== faceTask || model.modelName !== PREFERRED_MODEL ||
      model.revision !== 'd09715916a0778919a770c343533641e250b8699' ||
      model.preprocessing !== 'rgb-scrfd640-arcface112-v1' || model.dimension !== 512 ||
      model.normalization !== 'none') throw new AiError('model')
}

// 人物窗口只显示一个来源。选小相册不能把其他文件夹已有的识别结果一起换掉。
// 计划提交与实际切换之间，相册成员仍可能改变，所以在激活事务中再检查一次。
function checkCoverage(scopes: AiScope[]) {
  if (usingLocalFaces() || !getFaceModel()) return
  const q = selection(faceTask, null)
  const selected = scopeSql(scopes)
  const outside = getDB().prepare(`SELECT 1 ${q.sql} AND NOT COALESCE(${selected.where}, 0)
    AND EXISTS (SELECT 1 FROM face_scans s WHERE s.photoId=p.id AND s.model=? AND s.error IS NULL) LIMIT 1`)
    .get(...q.params, ...selected.params, getFaceModel())
  if (outside) throw new AiScopeError('切换服务前，请选中所有已用 MT Photos AI 识别的照片')
}

function onDemand(job: Job) {
  return job.mode === 'on-demand' && !job.paused && !!job.model && !!job.activeModel &&
    modelKey(job.model) === modelKey(job.activeModel)
}

export const peopleModule: AiModule<typeof faceTask> = {
  validate(plan) {
    if (plan.mode === 'off') return
    checkModel(plan.model)
    if (findActiveTask('faces')) throw new ApiError(409, '正在识别人物，请先暂停')
    if (plan.mode === 'eager') checkCoverage(plan.scopes)
    if (plan.mode === 'on-demand' && !usingLocalFaces() && peopleStatus().hasFaces) {
      throw new ApiError(409, '切换识别服务前，请先选择范围并完成识别')
    }
  },
  async prepare(model, result, picture) {
    checkModel(model)
    const faces = result.map(({ boundingBox: b, embedding, score }) => {
      normalizeEmbedding(embedding)
      return { x: b.x1, y: b.y1, w: b.x2 - b.x1, h: b.y2 - b.y1, score, embedding }
    })
    prepared.set(result, await prepareFaces(picture, faces))
  },
  save(photoId, model, result, picture, fingerprint) {
    const found = prepared.get(result)
    if (!found) throw new AiError('storage')
    stageFaces(photoId, faceModelKey(model), fingerprint, picture, found)
    prepared.delete(result)
  },
  canActivatePartial(model) {
    // 初次识别或同一模型可只替换成功项。切换来源时旧人物仍依赖原来的整套结果。
    const current = getFaceModel()
    return !current || current === faceModelKey(model)
  },
  activate(model, _scopes, photoId) {
    checkModel(model)
    // 相册或图库在排队或识别期间可能已移除。缓存命中也要按当前计划复核。
    const job = loadJob(faceTask)
    if (job.paused || !job.model || modelKey(job.model) !== modelKey(model) ||
        (photoId === undefined ? job.mode !== 'eager' : !onDemand(job))) throw new AiError('cancelled')
    const scopes = analysisScopes(job)
    if (photoId !== undefined && !photo(photoId, scopes)) throw new AiError('cancelled')
    checkCoverage(job.scopes)
    const target = faceModelKey(model)
    const db = getDB()
    const q = selection(faceTask, model, scopes)
    // 重试、断电或改范围后只接收本轮版本仍有效的已完成记录。
    if (photoId !== undefined) q.params.push(photoId)
    const ids = db.prepare(`SELECT p.id ${q.sql} ${photoId === undefined ? '' : 'AND p.id=?'} AND r.error IS NULL
      AND EXISTS (SELECT 1 FROM face_scans s WHERE s.photoId=p.id AND s.model=? AND s.fingerprint=r.fingerprint)`)
      .pluck().all(...q.params, staged(target)) as string[]
    if (!ids.length && getFaceModel() === target) return
    db.transaction(() => {
      if (!usingLocalFaces()) setSetting(lastMt, getFaceModel())
      publishFaces(target, ids)
    })()
  },
  clear(photoIds) {
    for (const table of ['faces', 'face_scans']) {
      getDB().prepare(`DELETE FROM ${table} WHERE photoId IN (SELECT value FROM json_each(?))
        AND (model LIKE 'ai:%' OR model LIKE 'pending:ai:%')`).run(JSON.stringify(photoIds))
    }
    bumpFaces()
  },
}

export function registerPeopleAi() {
  registerAiModule(faceTask, peopleModule)
  let managed = managingAi()
  onAppEvent(event => {
    if (event.type !== 'ai-changed') return
    const wasManaged = managed
    managed = managingAi()
    if (managed || wasManaged) broadcastEvent({ type: 'people-changed' })
  })
  void groupPublished()
}

export const managingAi = () => usingLocalFaces() || hasFacePlan()

/** 只读照片与失败记录。普通浏览不会调用推理服务。 */
export function photoRecognition(id: string) {
  const result = photoFaces(id)
  const job = loadJob(faceTask)
  if (!job.model || job.mode === 'off' || result.analysed) return result
  const q = selection(faceTask, job.model, analysisScopes(job))
  const row = getDB().prepare(`SELECT r.error ${q.sql} AND p.id=?`).get(...q.params, id) as { error: AiFailure | null } | undefined
  return { ...result, canRecognize: !!row && onDemand(job), error: row?.error && new AiError(row.error).message }
}

export async function recognizePhoto(id: string) {
  const job = loadJob(faceTask)
  if (!onDemand(job)) throw new ApiError(409, '请先开启按需识别')
  if (!photo(id, analysisScopes(job))) throw new ApiError(404, '照片不在识别范围内')
  await aiLibrary.ensureFaces(id)
  return photoFaces(id)
}

export function recognitionStatus() {
  const status = { ...peopleStatus(), aiAvailable: true }
  const provider = usingLocalFaces() ? 'ai' : 'mt'
  const mtModel = usingLocalFaces() ? getSetting(lastMt) : status.model
  if (!managingAi()) return { ...status, provider, mtModel, switching: false, ai: null }
  const state = aiLibrary.status()
  const task = state.tasks.find(t => t.task === faceTask)!
  const { total, analysed, failed } = task.coverage
  return {
    ...status, provider, mtModel, total, analysed, failed,
    switching: !usingLocalFaces(), model: usingLocalFaces() ? task.activeModel?.modelName : status.model,
    enabled: task.mode !== 'off' && task.status !== 'paused',
    connected: state.configured, ai: { mode: task.mode, status: task.status, error: task.error ? new AiError(task.error).message : failed ? new AiError('image').message : null },
  }
}

/** 明确切回 MT 后关闭 AI 人物计划，保留缓存和范围。已有 MT 结果在服务离线时也能恢复。 */
export async function useMtFaces() {
  const service = getFaceService()
  if (!service) throw new ApiError(400, '请先在设置里连接识别服务')
  const previous = getSetting(lastMt)
  const model = usingLocalFaces() ? previous || (await checkFaceService(service)).model : getFaceModel()
  if (!managingAi()) return
  getDB().transaction(() => {
    aiLibrary.configure({ ...loadJob(faceTask), mode: 'off' })
    if (usingLocalFaces()) publishFaces(model, [])
    pausePeople()
  })()
}
