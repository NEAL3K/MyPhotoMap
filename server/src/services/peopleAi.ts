import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { AiError, modelKey } from './ai/client'
import { aiTasks } from './ai/contracts'
import type { AiFailure, AiModel, AiModule, FaceResult } from './ai/contracts'
import { aiChanged, aiLibrary, assertAiAvailable, peopleProgress, providerChanged, recognitionFeature, registerAiModule } from './ai'
import { isPaused, loadFeature, rootProgress, selection, switching } from './ai/store'
import { checkFaceService, getFaceService, normalizeEmbedding, PREFERRED_MODEL } from './faceClient'
import { groupPublished, publishFaces, staged, stageFaces, type FoundFace } from './faceResults'
import { analyseAgain, faceCounts, faceProgress, mtLibraries, peopleProvider, peopleStatus, prepareFaces, resumeFaceTask, savePeopleProvider, stopFaceTask,
  usingLocalFaces, watchFaceTask } from './faceTask'
import { clearAnalysis, getFaceModel, photoFaces } from './people'
import { findActiveTask } from './tasks'
import { broadcastEvent } from './websocket'

export const faceTask = 'facial-recognition'
const lastMt = 'previousMtFaceModel'
// MT 的 detector/recognition 名称不能证明权重、预处理或输出兼容。两种服务始终隔离。
export const faceModelKey = (model: AiModel) => 'ai:' + modelKey(model)
const prepared = new WeakMap<FaceResult[], FoundFace[]>()

const accepts = (model: AiModel) => model.task === faceTask && model.modelName === PREFERRED_MODEL &&
  model.revision === 'd09715916a0778919a770c343533641e250b8699' &&
  model.preprocessing === 'rgb-scrfd640-arcface112-v1' && model.dimension === 512 && model.normalization === 'none'
function checkModel(model: AiModel) {
  if (!accepts(model)) throw new AiError('model')
}

export const peopleModule: AiModule<typeof faceTask> = {
  accepts,
  external() {
    if (peopleProvider() !== 'mt') return null
    return roots => ({ active: usingLocalFaces() ? null : getFaceModel() || null, ...mtLibraries(roots) })
  },
  externalAction(action) {
    stopFaceTask(action !== 'pause')
  },
  // 人物窗口只显示一个来源。换过来之前，用 MT Photos AI 识别过的照片都要识别到，不然里面的人物会少。
  previous() {
    const model = getFaceModel()
    if (!model || usingLocalFaces()) return null
    return { where: 'EXISTS (SELECT 1 FROM face_scans s WHERE s.photoId=p.id AND s.model=? AND s.error IS NULL)', params: [model] }
  },
  usable() {
    return new Map([...faceCounts()].map(([root, c]) => [root, c.usable]))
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
  partial(model) {
    // 初次识别或同一模型可只替换成功项。切换来源时旧人物仍依赖原来的整套结果。
    const current = getFaceModel()
    return !current || current === faceModelKey(model)
  },
  activate(model) {
    checkModel(model)
    const target = faceModelKey(model)
    const db = getDB()
    const q = selection(faceTask, model)
    // 只接收版本仍有效的已完成记录。图库后来关闭了，已经识别好的也照常能用。
    const ids = db.prepare(`SELECT p.id ${q.sql} AND r.photoId IS NOT NULL AND r.error IS NULL
      AND EXISTS (SELECT 1 FROM face_scans s WHERE s.photoId=p.id AND s.model=? AND s.fingerprint=r.fingerprint)`)
      .pluck().all(...q.params, staged(target)) as string[]
    if (!ids.length && getFaceModel() === target) return
    db.transaction(() => {
      if (getFaceModel() && !usingLocalFaces()) setSetting(lastMt, getFaceModel())
      publishFaces(target, ids)
    })()
  },
  // 只清识别结果。名字、合并、拆分这些记在 people 和 face_marks 里，不动
  prepareClear(ids) {
    const db = getDB()
    const local = peopleProvider() === 'ai'
    const model = getFaceModel()
    const face = db.prepare('SELECT COALESCE(MAX(id),0) FROM faces').pluck().get() as number
    const scans = new Map<string, number[]>()
    const rows = db.prepare(`SELECT rowid, photoId FROM face_scans WHERE photoId IN (SELECT value FROM json_each(?))
      AND (model=? OR (model LIKE 'ai:%' OR model LIKE 'pending:ai:%')=?)`)
    for (const { photoId, rowid } of rows.iterate(JSON.stringify(ids), model, Number(local)) as Iterable<{ photoId: string; rowid: number }>) {
      const list = scans.get(photoId) ?? []
      list.push(rowid)
      scans.set(photoId, list)
    }
    return part => clearAnalysis(part, { local, model, face, scans })
  },
}

// 只有主动进入人物页才取一次截止位置。识别同时写入的新结果留到下次。
let refreshing: Promise<void> | undefined
export function refreshPeople() {
  return refreshing ??= publishPending().finally(() => { refreshing = undefined })
}

async function publishPending() {
  const db = getDB()
  const feature = loadFeature(faceTask)
  const { model } = feature
  if (!model || switching(feature) || peopleProvider() !== 'ai' || !peopleModule.partial!(model)) return
  checkModel(model)
  const target = faceModelKey(model)
  const pending = staged(target)
  const end = db.prepare('SELECT max(rowid) FROM face_scans').pluck().get() as number | null
  if (!end) return
  const q = selection(faceTask, model)
  const batch = db.prepare(`SELECT rowid,photoId FROM face_scans s
    WHERE rowid>? AND rowid<=? AND s.model=? AND s.error IS NULL
    AND EXISTS (SELECT 1 FROM faces f WHERE f.photoId=s.photoId AND f.model=s.model)
    AND EXISTS (SELECT 1 ${q.sql} AND p.id=s.photoId AND r.error IS NULL AND r.fingerprint=s.fingerprint)
    ORDER BY rowid LIMIT 128`)
  let after = 0
  try {
    while (after < end) {
      const f = loadFeature(faceTask)
      if (peopleProvider() !== 'ai' || !f.model || faceModelKey(f.model) !== target ||
        switching(f) || !peopleModule.partial!(model)) break
      const rows = batch.all(after, end, pending, ...q.params) as { rowid: number; photoId: string }[]
      if (!rows.length) break
      // 读到写之间不让出线程，暂停或切换服务已接走的结果不会被再次替换。
      db.transaction(() => publishFaces(target, rows.map(r => r.photoId), true))()
      after = rows[rows.length - 1].rowid
      await new Promise(resolve => setImmediate(resolve))
    }
  } finally {
    await groupPublished()
  }
}

export function registerPeopleAi() {
  registerAiModule(faceTask, peopleModule)
  watchFaceTask(() => { if (!isPaused()) aiLibrary.setPaused(true) }, () => aiChanged(true))
}

/** 只读照片与失败记录。普通浏览不会调用推理服务。 */
export function photoRecognition(id: string) {
  const result = photoFaces(id)
  if (result.analysed || peopleProvider() === 'mt') return result
  const q = selection(faceTask, loadFeature(faceTask).model)
  const error = getDB().prepare(`SELECT r.error ${q.sql} AND p.id=?`).pluck().get(...q.params, id) as AiFailure | null | undefined
  return { ...result, error: error && new AiError(error).message }
}

/** 首次读取分段统计，让其他请求能在段间处理。最后同步读取当前模型和开关。 */
export async function prepareRecognitionStatus(peopleOnly = false) {
  const db = getDB()
  function counts() {
    const list: { ready(): boolean; prepare(): Promise<void>; finish(): void }[] = [faceProgress()]
    for (const task of aiTasks) {
      if (task === faceTask ? peopleProvider() === 'mt' : peopleOnly) continue
      const f = loadFeature(task)
      list.push(rootProgress(task, f.model))
      if (task !== faceTask && switching(f)) list.push(rootProgress(task, f.active))
    }
    return list
  }
  // 后面的项目统计期间可能换模型，或扫描使前面的统计失效。
  let attempts = 0
  for (;;) {
    assertAiAvailable()
    if (!db.open || db !== getDB()) throw new AiError('cancelled')
    const list = counts()
    if (++attempts > list.length * 2 + 2) {
      for (const item of list) if (!item.ready()) item.finish()
      return
    }
    const missing = list.find(item => !item.ready())
    if (!missing) return
    await missing.prepare()
  }
}

/** 人物窗口用的总体情况，只算开启的图库。逐个图库的情况在 /api/ai/state 里 */
export function recognitionStatus() {
  const { feature, paused, connected } = recognitionFeature(faceTask)
  return {
    ...peopleStatus(), provider: feature.provider, mtModel: usingLocalFaces() ? getSetting(lastMt) : getFaceModel() || null,
    ...peopleProgress(feature), connected: feature.provider === 'mt' ? feature.ready : connected,
    paused,
  } as const
}

/**
 * 换用哪个服务识别人物。换成 MT Photos AI 时立即恢复它已有的结果，服务离线也可以；
 * 换成 MyPhotoMap AI 时，等它把识别过的照片都识别完才换上。两边的结果都留着，名字和手动整理一直不变
 */
export async function usePeopleProvider(provider: unknown) {
  if (provider !== 'mt' && provider !== 'ai') throw new ApiError(400, '请求格式不正确')
  if (provider === 'ai') {
    if (peopleProvider() === 'ai') return
    stopFaceTask()
    savePeopleProvider('ai')
    return providerChanged(faceTask)
  }
  const service = getFaceService()
  if (!service) throw new ApiError(400, '请先在设置里连接识别服务')
  const local = usingLocalFaces()
  const model = local ? getSetting(lastMt) || (await checkFaceService(service)).model : ''
  getDB().transaction(() => {
    savePeopleProvider('mt')
    if (local && usingLocalFaces()) publishFaces(model, [])
  })()
  broadcastEvent({ type: 'people-changed' })
  providerChanged(faceTask)
  void resumeFaceTask().catch(() => {})
}

export async function recognizeAgain() {
  if (peopleProvider() === 'mt') return analyseAgain()
  if (findActiveTask('faces')) throw new ApiError(409, '正在识别人物，请先暂停')
  aiLibrary.rebuildFaces()
}
