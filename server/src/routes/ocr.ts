import { Router, type RequestHandler } from 'express'
import { currentDatabaseId } from '../db'
import { requireToken } from '../middleware/auth'
import { aiLibrary, assertAiAvailable } from '../services/ai'
import { AiError } from '../services/ai/client'
import { loadFeature, switching } from '../services/ai/store'
import { galleryText } from '../services/ocr/gallery'
import { correctText, keyword, linesOf, readText, requirePhoto } from '../services/ocr/lines'
import { broadcastEvent } from '../services/websocket'
import { ApiError } from '../utils/apiError'

export const ocrRouter = Router()
ocrRouter.use(requireToken)

// 搜索词和订正只放请求体，禁止缓存响应。错误日志不带文字或服务原文。
type Body = Record<string, unknown>
function handle(run: (body: Body, cancelled: () => boolean) => unknown): RequestHandler {
  return async (req, res) => {
    try {
      assertAiAvailable()
      res.set('Cache-Control', 'no-store').json(await run(req.body ?? {}, () => res.destroyed))
    } catch (e) {
      if (e instanceof ApiError) return res.status(e.status).json({ error: e.message })
      if (e instanceof AiError) return res.status(e.code === 'cancelled' ? 409 : 503).json({ error: e.message, code: e.code })
      res.status(500).json({ error: '文字识别操作失败' })
    }
  }
}

function inspect(body: Body) {
  const p = requirePhoto(body.photoId)
  const feature = loadFeature('ocr')
  const saved = readText(aiLibrary, p, keyword(body.query ?? ''))
  return { ...saved, failure: aiLibrary.ocrFailure(p.id), ready: !!feature.active, switching: switching(feature) }
}

// photo 只查本机，ready 是有没有能用来识别的模型。extract 只返回临时的行与四角坐标，save 才保存到本机。
ocrRouter.post('/photo', handle(inspect))
ocrRouter.post('/extract', handle(async body => {
  const p = requirePhoto(body.photoId)
  const result = await aiLibrary.extractText(p.id)
  if (requirePhoto(p.id).fingerprint !== p.fingerprint) throw new AiError('cancelled')
  return { lines: linesOf(result, '') }
}))
ocrRouter.post('/save', handle(async body => {
  const p = requirePhoto(body.photoId)
  if (body.confirm !== true) throw new ApiError(400, '请确认保存这张照片的文字')
  keyword(body.query ?? '')
  await aiLibrary.ensureOcr(p.id)
  return inspect(body)
}))
ocrRouter.post('/clear', handle(body => {
  const p = requirePhoto(body.photoId)
  if (body.confirm !== true || readText(aiLibrary, p).version !== body.version) {
    throw new ApiError(409, '识别结果已变化，请重新确认')
  }
  keyword(body.query ?? '')
  aiLibrary.clearOcr(p.id)
  return inspect(body)
}))
ocrRouter.put('/line', handle(body => {
  keyword(body.query ?? '')
  correctText(aiLibrary, body)
  broadcastEvent({ type: 'ai-changed' })
  return inspect(body)
}))

function checkLibrary(id: unknown) {
  if (!id || id !== currentDatabaseId()) throw new ApiError(409, '无法确认照片仍在当前图库')
}

// 找全部识别过的照片，和图库的开关无关
ocrRouter.post('/gallery', handle((body, cancelled) => {
  checkLibrary(body.databaseId)
  return galleryText(body, false, cancelled)
}))
