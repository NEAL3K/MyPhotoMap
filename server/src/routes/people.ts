import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { checkFaceService, cleanFaceKey, FaceServiceError, getFaceAddress, getFaceService, normalizeFaceAddress, saveFaceService, type FaceService } from '../services/faceClient'
import { analyseAgain, clearFaces, pausePeople, peopleStatus, resumeFaceTask, startPeople } from '../services/faceTask'
import {
  addPhotoPerson, allowPerson, assignFaces, clearPeople, cropOf, lastOp, listCandidates, listPending, listPeople, listReview, mergePeople, personDetail,
  photoFaces, rejectFaces, renamePerson, settleMark, undoOp, unmergePerson, type Destination,
} from '../services/people'
import { broadcastEvent } from '../services/websocket'
import { ApiError, route } from '../utils/apiError'

export const peopleRouter = Router()

/** 识别服务的问题按 502 返回原因 */
const guard = (fn: Parameters<typeof route>[0]) =>
  route(async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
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

// ---- 开始、暂停、重新分析、清理 ----

peopleRouter.get('/status', route((_req, res) => res.json({ ...peopleStatus(), lastOp: lastOp() })))
peopleRouter.post('/start', requireToken, guard(async (req, res) => {
  await startPeople(req.body?.folders)
  res.json(peopleStatus())
}))
peopleRouter.post('/pause', requireToken, route((_req, res) => {
  pausePeople()
  res.json(peopleStatus())
}))
peopleRouter.post('/again', requireToken, guard(async (_req, res) => {
  await analyseAgain()
  res.json(peopleStatus())
}))
// faces：自动分析和分组的结果；names：名字、确认和排除
peopleRouter.post('/clear', requireToken, route(async (req, res) => {
  if (req.body?.what === 'faces') clearFaces()
  else if (req.body?.what === 'names') await clearPeople()
  else throw new ApiError(400, '请求格式不正确')
  res.json(peopleStatus())
}))

// ---- 清单 ----

peopleRouter.get('/', route((_req, res) => res.json(listPeople())))
peopleRouter.get('/pending', route((_req, res) => res.json(listPending())))
peopleRouter.get('/review', route((req, res) => res.json(listReview(Math.min(Math.max(Number(req.query.limit) || 60, 1), 1000)))))
peopleRouter.get('/photos/:id', route((req, res) => res.json(photoFaces(req.params.id))))
peopleRouter.get('/crop/:ref', route((req, res) => {
  // 编号在重置数据库后会重新从头用，每次都核对一下内容有没有变
  res.set('Cache-Control', 'private, no-cache').type('image/webp').send(cropOf(req.params.ref))
}))

// ---- 确认和更正 ----

peopleRouter.post('/assign', requireToken, route(async (req, res) => res.json(await assignFaces(req.body?.refs, (req.body?.to ?? {}) as Destination))))
peopleRouter.post('/reject', requireToken, route(async (req, res) => res.json(await rejectFaces(req.body?.refs, req.body?.personId))))
peopleRouter.post('/allow', requireToken, route(async (req, res) => res.json(await allowPerson(req.body?.ref, req.body?.personId))))
peopleRouter.post('/photos/:id', requireToken, route(async (req, res) => res.json(await addPhotoPerson(req.params.id, (req.body?.to ?? {}) as Destination))))
peopleRouter.post('/settle', requireToken, route(async (req, res) => res.json(await settleMark(req.body?.ref, req.body?.keep === true))))
peopleRouter.post('/undo', requireToken, route((req, res) => res.json(undoOp(req.body?.opId))))

peopleRouter.get('/:id', route((req, res) => res.json(personDetail(req.params.id))))
peopleRouter.get('/:id/candidates', route((req, res) => res.json(listCandidates(req.params.id))))
peopleRouter.patch('/:id', requireToken, route(async (req, res) => res.json(await renamePerson(req.params.id, req.body?.name))))
peopleRouter.post('/:id/merge', requireToken, route(async (req, res) => res.json(await mergePeople(req.params.id, req.body?.into))))
peopleRouter.post('/:id/unmerge', requireToken, route(async (req, res) => res.json(await unmergePerson(req.params.id, req.body?.back === true))))
