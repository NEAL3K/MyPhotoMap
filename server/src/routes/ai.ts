import { Router, type Request, type RequestHandler } from 'express'
import { requireToken } from '../middleware/auth'
import { AiError, capabilities, manageModel } from '../services/ai/client'
import { candidate, connection, saveConnection } from '../services/ai/connection'
import type { ModelDownload } from '../services/ai/contracts'
import { ApiError } from '../utils/apiError'
import { aiChanged, aiLibrary, assertAiAvailable, connectionChanged } from '../services/ai'
import { refreshLink } from '../services/ai/link'
import { prepareRecognitionStatus, usePeopleProvider } from '../services/peopleAi'
import { FaceServiceError } from '../services/faceClient'

export const aiRouter = Router()
aiRouter.use(requireToken)

// 不把请求正文、密钥、文件路径和推理结果写进错误响应或日志。
function handle(run: (req: Request) => unknown): RequestHandler {
  return async (req, res) => {
    try {
      assertAiAvailable()
      res.set('Cache-Control', 'no-store').json(await run(req))
    } catch (e) {
      if (e instanceof ApiError) return res.status(e.status).json({ error: e.message })
      if (e instanceof FaceServiceError) return res.status(502).json({ error: e.message })
      if (e instanceof AiError) return res.status(e.code === 'cancelled' ? 409 : 503).json({ error: e.message, code: e.code })
      res.status(500).json({ error: '识别操作失败' })
    }
  }
}
aiRouter.post('/check', handle(async req => capabilities(await candidate(req.body ?? {}, false))))
aiRouter.put('/connection', handle(async req => {
  const service = await candidate(req.body ?? {}, true)
  const result = await capabilities(service)
  assertAiAvailable()
  saveConnection(service, req.body?.auto === true)
  await connectionChanged()
  return result
}))

/** 改完都返回最新的情况，界面不用再读一次 */
function change(run: (body: Record<string, any>) => unknown) {
  return handle(async req => {
    await run(req.body ?? {})
    await prepareRecognitionStatus()
    return aiLibrary.state()
  })
}
aiRouter.get('/state', handle(async () => {
  await prepareRecognitionStatus()
  return aiLibrary.state()
}))
aiRouter.post('/refresh', change(() => refreshLink()))
aiRouter.put('/switch', change(({ task, roots, enabled }) => aiLibrary.setSwitch(task, roots, enabled)))
aiRouter.put('/paused', change(({ paused }) => aiLibrary.setPaused(paused)))
aiRouter.put('/batch', change(({ mode }) => aiLibrary.setBatch(mode)))
aiRouter.put('/preparation', change(({ photos }) => aiLibrary.setPreparation(photos)))
aiRouter.put('/model', change(({ task, modelName, revision }) => aiLibrary.chooseModel(task, { modelName, revision })))
aiRouter.post('/retry', change(({ task, roots }) => aiLibrary.retry(task, roots)))
aiRouter.post('/clear', change(({ task, roots, confirm }) => {
  if (confirm !== true) throw new ApiError(400, '请确认清除范围')
  return aiLibrary.clear(task, roots)
}))
aiRouter.put('/provider', change(({ provider, confirm }) => {
  if (confirm !== true) throw new ApiError(400, '请确认更换识别服务')
  return usePeopleProvider(provider)
}))
for (const action of ['download', 'cancel'] as const) {
  aiRouter.post('/models/' + action, change(async body => {
    await manageModel(await connection(), action, body as ModelDownload)
    await refreshLink()
    aiChanged()
  }))
}
