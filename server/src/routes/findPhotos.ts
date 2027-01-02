import { Router, raw, type Request, type RequestHandler } from 'express'
import { requireToken } from '../middleware/auth'
import { aiLibrary } from '../services/ai'
import { AiError } from '../services/ai/client'
import { createFinder, FindError, listMissing, missingGroups, previewFind } from '../services/ai/findPhotos'
import { validateFilter, type PhotoFilter } from '../services/photoFilter'
import { ApiError } from '../utils/apiError'

export const findPhotosRouter = Router()
findPhotosRouter.use(requireToken)
const find = createFinder(aiLibrary)
const errors = {
  expired: '查询已过期，请重新查找', library: '图库已更换，请刷新画廊', invalid: '查找条件无效',
  unavailable: '还没有搜图的识别结果',
}

function handle(run: (db: string, filter: PhotoFilter, req: Request, signal: AbortSignal) => unknown): RequestHandler {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      const db = req.header('X-PhotoMap-Database') ?? ''
      const filter = Buffer.isBuffer(req.body) ? {} : validateFilter(req.body?.filter)
      const controller = new AbortController()
      res.once('close', () => controller.abort())
      const result = await run(db, filter, req, controller.signal)
      if (!res.destroyed) res.json(result)
    } catch (e) {
      if (res.destroyed) return
      if (e instanceof FindError) return res.status(e.code === 'invalid' ? 400 : 409).json({ code: e.code, error: errors[e.code] })
      if (e instanceof AiError) return res.status(503).json({ code: e.code, error: e.message })
      if (e instanceof ApiError) return res.status(e.status).json({ error: '查找条件或照片已变更' })
      res.status(500).json({ error: '查找失败' })
    }
  }
}
const validId = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 256

// POST /api/ai/find 下的接口都带会话令牌和图库标识，筛选条件沿用画廊 PhotoFilter。
// /image 只接收主动选取的图片字节，返回临时 key；/query 返回覆盖、按相关性排列的 ids 和复查用的 key。
findPhotosRouter.post('/image', raw({ type: 'application/octet-stream', limit: '16mb', inflate: false }), handle((db, _, req, signal) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new FindError('invalid')
  return find(db, {}, { kind: 'image', bytes: req.body }, signal)
}))
findPhotosRouter.post('/query', handle((db, filter, { body }, signal) => {
  const q = body?.query
  if (q?.kind === 'text' && typeof q.text === 'string' && q.text.trim() && q.text.length <= 512) {
    return find(db, filter, { kind: 'text', text: q.text.trim() }, signal)
  }
  if (q?.kind === 'photo' && validId(q.photoId)) return find(db, filter, { kind: 'photo', photoId: q.photoId }, signal)
  if (q?.kind === 'saved' && validId(q.key)) return find(db, filter, { kind: 'saved', key: q.key }, signal)
  throw new FindError('invalid')
}))
findPhotosRouter.post('/preview', handle((db, filter) => previewFind(db, filter)))
// /missing 按筛选和分析状态分页，只返回当前页编号和覆盖，不读取照片或执行推理。
findPhotosRouter.post('/missing', handle((db, filter, { body }) => {
  if (!body?.filter || !missingGroups.includes(body.group) || !Number.isSafeInteger(body.page) || body.page < 1) {
    throw new FindError('invalid')
  }
  return listMissing(db, filter, body.group, body.page)
}))
