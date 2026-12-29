import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { checkFaceService, cleanFaceKey, FaceServiceError, getFaceAddress, getFaceService, normalizeFaceAddress, saveFaceService, type FaceService } from '../services/faceClient'
import { analyseAgain, clearFaces, pausePeople, resumeFaceTask, startPeople } from '../services/faceTask'
import {
  addPhotoPerson, allowPerson, assignFaces, clearPeople, cropOf, hidePeople, historyFaces, historyHead, listCandidates, listHistory, listLoose, listPeople, mergePeople, personDetail,
  photoFaces, previewReturn, redoOp, rejectFaces, renamePerson, returnTo, settleMark, sharedPhotos, similarPeople, undoOp, unmergePerson, type Destination,
} from '../services/people'
import { aiLibrary } from '../services/ai'
import { AiError } from '../services/ai/client'
import { faceTask, managingAi, photoRecognition, recognitionStatus, useMtFaces } from '../services/peopleAi'
import { broadcastEvent } from '../services/websocket'
import { ApiError, route } from '../utils/apiError'

export const peopleRouter = Router()

/** 识别服务的问题按 502 返回原因 */
const guard = (fn: Parameters<typeof route>[0]) =>
  route(async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof AiError) throw new ApiError(e.code === 'cancelled' ? 409 : 503, e.message)
      throw e instanceof FaceServiceError ? new ApiError(502, e.message) : e
    }
  })

// ---- 识别服务 ----

// 密钥只告诉界面有没有存过，不返回内容，也不返回末几位
peopleRouter.get('/service', route((_req, res) => res.json({ address: getFaceAddress(), hasKey: getFaceService() !== null })))

function serviceFrom(body: { address?: unknown; key?: unknown } | undefined): FaceService {
  const address = normalizeFaceAddress(body?.address)
  const saved = getFaceService()
  if (body?.key || !saved) return { address, key: cleanFaceKey(body?.key) }
  if (address !== saved.address) throw new ApiError(400, '更改地址后请重新输入密钥')
  return { address, key: saved.key }
}

// 用填好的地址和密钥试一次，不保存；没填密钥时用存过的
peopleRouter.post('/service/test', requireToken, guard(async (req, res) => res.json(await checkFaceService(serviceFrom(req.body)))))

// 能连上才保存
peopleRouter.put('/service', requireToken, guard(async (req, res) => {
  const service = serviceFrom(req.body)
  const { model } = await checkFaceService(service)
  saveFaceService(service)
  res.json({ address: service.address, hasKey: true, model })
  broadcastEvent({ type: 'people-changed' })
  void resumeFaceTask().catch(() => {})
}))

// 仅确认人物计划才能启用 MyPhotoMap AI。保存任一服务的连接都不切换。
peopleRouter.post('/provider', requireToken, guard(async (req, res) => {
  if (req.body?.provider !== 'mt' || req.body?.confirm !== true) throw new ApiError(400, '请求格式不正确')
  await useMtFaces()
  res.json(recognitionStatus())
}))
peopleRouter.post('/photos/:id/recognize', requireToken, guard(async (req, res) => {
  if (recognitionStatus().ai?.mode !== 'on-demand') throw new ApiError(409, '请先开启按需识别')
  await aiLibrary.ensureFaces(String(req.params.id))
  res.json(photoFaces(String(req.params.id)))
}))

// ---- 开始、暂停、重新分析、清理 ----

peopleRouter.get('/status', route((_req, res) => res.json({ ...recognitionStatus(), head: historyHead() })))
peopleRouter.post('/start', requireToken, guard(async (req, res) => {
  if (managingAi()) {
    if (req.body?.folders !== undefined) throw new ApiError(409, '请在 MyPhotoMap AI 中选择识别范围')
    aiLibrary.action(faceTask, recognitionStatus().ai?.status === 'failed' ? 'retry' : 'resume')
  } else await startPeople(req.body?.folders)
  res.json(recognitionStatus())
}))
peopleRouter.post('/pause', requireToken, guard((_req, res) => {
  if (managingAi()) aiLibrary.action(faceTask, 'pause')
  else pausePeople()
  res.json(recognitionStatus())
}))
peopleRouter.post('/again', requireToken, guard(async (_req, res) => {
  if (managingAi()) aiLibrary.rebuildFaces()
  else await analyseAgain()
  res.json(recognitionStatus())
}))
// faces：自动分析和分组的结果；names：主人起的名字和所有整理
peopleRouter.post('/clear', requireToken, route(async (req, res) => {
  if (req.body?.what === 'faces') clearFaces()
  else if (req.body?.what === 'names') await clearPeople()
  else throw new ApiError(400, '请求格式不正确')
  res.json(recognitionStatus())
}))

// ---- 清单 ----

peopleRouter.get('/', route((_req, res) => res.json(listPeople())))
peopleRouter.get('/loose', route((req, res) => res.json(listLoose(pageSize(req.query.limit, 60)))))
const pageSize = (raw: unknown, fallback: number) => Math.min(Math.max(Math.floor(Number(raw)) || fallback, 1), 5000)
peopleRouter.get('/history', route((req, res) => res.json(listHistory(pageSize(req.query.limit, 100), Math.max(Math.floor(Number(req.query.reach)) || 0, 0)))))
peopleRouter.get('/history/:id/return', route((req, res) => res.json(previewReturn(req.params.id))))
peopleRouter.get('/history/:id/faces', route((req, res) => res.json(historyFaces(req.params.id))))
// 只查不改；脸的编号可能很多，放在请求体里
peopleRouter.post('/similar', requireToken, route((req, res) => res.json(similarPeople(req.body ?? {}))))
peopleRouter.post('/shared', requireToken, route((req, res) => res.json(sharedPhotos(req.body?.ids))))
peopleRouter.get('/photos/:id', route((req, res) => res.json(photoRecognition(req.params.id))))
peopleRouter.get('/crop/:ref', route((req, res) => {
  // 编号在重置数据库后会重新从头用，每次都核对一下内容有没有变
  res.set('Cache-Control', 'private, no-cache').type('image/webp').send(cropOf(req.params.ref))
}))

// ---- 整理 ----

peopleRouter.post('/assign', requireToken, route(async (req, res) => res.json(await assignFaces(req.body?.refs, (req.body?.to ?? {}) as Destination))))
peopleRouter.post('/reject', requireToken, route(async (req, res) => res.json(await rejectFaces(req.body?.refs, req.body?.personId))))
peopleRouter.post('/allow', requireToken, route(async (req, res) => res.json(await allowPerson(req.body?.ref, req.body?.personId))))
peopleRouter.post('/photos/:id', requireToken, route(async (req, res) => res.json(await addPhotoPerson(req.params.id, (req.body?.to ?? {}) as Destination))))
peopleRouter.post('/settle', requireToken, route(async (req, res) => res.json(await settleMark(req.body?.ref, req.body?.keep === true))))
peopleRouter.post('/merge', requireToken, route(async (req, res) => res.json(await mergePeople(req.body?.ids, req.body?.into))))
peopleRouter.post('/hide', requireToken, route(async (req, res) => res.json(await hidePeople(req.body?.ids, req.body?.hidden === true))))
// head 是界面上看到的最新一条记录，期间有变化就不执行
peopleRouter.post('/undo', requireToken, route(async (req, res) => res.json(await undoOp(req.body?.opId, req.body?.head ?? null))))
peopleRouter.post('/redo', requireToken, route(async (req, res) => res.json(await redoOp(req.body?.opId, req.body?.head ?? null))))
peopleRouter.post('/history/:id/return', requireToken, route(async (req, res) => res.json(await returnTo(req.params.id, req.body?.head ?? null))))

peopleRouter.get('/:id', route((req, res) => res.json(personDetail(req.params.id))))
peopleRouter.get('/:id/candidates', route((req, res) => res.json(listCandidates(req.params.id))))
peopleRouter.patch('/:id', requireToken, route(async (req, res) => res.json(await renamePerson(req.params.id, req.body?.name))))
peopleRouter.post('/:id/unmerge', requireToken, route(async (req, res) => res.json(await unmergePerson(req.params.id))))
