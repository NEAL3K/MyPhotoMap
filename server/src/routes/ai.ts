import { Router, type Request, type RequestHandler } from 'express'
import { requireToken } from '../middleware/auth'
import { AiError, capabilities, listModels, manageModel } from '../services/ai/client'
import { candidate, connection, saveConnection } from '../services/ai/connection'
import { ApiError } from '../utils/apiError'
import { aiLibrary, assertAiAvailable, connectionChanged } from '../services/ai'
import { broadcastEvent } from '../services/websocket'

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
  connectionChanged()
  return result
}))
aiRouter.get('/models', handle(async () => ({ models: await listModels(await connection()) })))
aiRouter.get('/status', handle(() => aiLibrary.status()))
aiRouter.post('/preview', handle(req => aiLibrary.preview(req.body)))
aiRouter.put('/plan', handle(req => aiLibrary.configure(req.body)))
aiRouter.post('/coverage', handle(req => aiLibrary.coverage(req.body?.task, req.body?.scopes)))
aiRouter.post('/action', handle(req => aiLibrary.action(req.body?.task, req.body?.action)))
aiRouter.post('/clear', handle(req => {
  if (req.body?.confirm !== true) throw new ApiError(400, '请确认清除范围')
  return aiLibrary.clear(req.body.task, req.body.scopes)
}))
for (const action of ['download', 'cancel'] as const) {
  aiRouter.post('/models/' + action, handle(async req => {
    await manageModel(await connection(), action, req.body)
    broadcastEvent({ type: 'ai-changed' })
    return { ok: true }
  }))
}
