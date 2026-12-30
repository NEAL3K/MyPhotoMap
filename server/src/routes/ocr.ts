import { Router, type RequestHandler } from 'express'
import { currentDatabaseId } from '../db'
import { requireToken } from '../middleware/auth'
import { aiLibrary, assertAiAvailable, switching } from '../services/ai'
import { AiError } from '../services/ai/client'
import { loadJob, photo, scopesOf } from '../services/ai/store'
import { getRow } from '../services/albums'
import { galleryText } from '../services/ocr/gallery'
import { correctText, findText, keyword, linesOf, readText, requirePhoto } from '../services/ocr/lines'
import { broadcastEvent } from '../services/websocket'
import { ApiError } from '../utils/apiError'

export const ocrRouter = Router()
ocrRouter.use(requireToken)

// 搜索词和订正只放请求体，禁止缓存响应。错误日志不带文字或服务原文。
type Body = Record<string, unknown>
function handle(run: (body: Body) => unknown): RequestHandler {
  return async (req, res) => {
    try {
      assertAiAvailable()
      res.set('Cache-Control', 'no-store').json(await run(req.body ?? {}))
    } catch (e) {
      if (e instanceof ApiError) return res.status(e.status).json({ error: e.message })
      if (e instanceof AiError) return res.status(e.code === 'cancelled' ? 409 : 503).json({ error: e.message, code: e.code })
      res.status(500).json({ error: '文字识别操作失败' })
    }
  }
}

function inspect(body: Body) {
  const p = requirePhoto(body.photoId)
  const job = loadJob('ocr')
  const saved = readText(aiLibrary, p, keyword(body.query ?? ''))
  return { ...saved, enabled: job.mode !== 'off', failure: aiLibrary.ocrFailure(p.id),
    inScope: !!photo(p.id, job.scopes), eager: job.mode === 'eager', paused: job.paused, switching: switching(job) }
}

// photo 只查本机。extract 只返回临时的行与四角坐标，save 才保存到本机。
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

function selectedAlbums(job: ReturnType<typeof loadJob>) {
  return job.scopes.flatMap(s => s.kind === 'album' ? [{ id: s.albumId, name: getRow(s.albumId).name }] : [])
}

function checkLibrary(id: unknown) {
  if (!id || id !== currentDatabaseId()) throw new ApiError(409, '无法确认照片仍在当前图库')
}

// 画廊先只取已选相册的名称。选定目标之前不传搜索词，也不读取照片文字。
ocrRouter.post('/albums', handle(({ databaseId }) => {
  checkLibrary(databaseId)
  return selectedAlbums(loadJob('ocr'))
}))

// 与单册查询分开，画廊不接受调用方指定授权范围。
ocrRouter.post('/gallery', handle(body => {
  checkLibrary(body.databaseId)
  return galleryText(body)
}))

// 相册成员、覆盖率与可查版本都沿用核心。只返回匹配的编号，结果沿用相册的排布和大图。
ocrRouter.post('/search', handle(({ albumId, query, databaseId }) => {
  if (databaseId !== undefined) checkLibrary(databaseId)
  const scopes = scopesOf('ocr', [{ kind: 'album', albumId }])
  const key = keyword(query)
  const job = loadJob('ocr')
  const albums = selectedAlbums(job)
  const selected = albums.some(a => a.id === albumId)
  const coverage = selected ? aiLibrary.coverage('ocr', scopes) : null
  const ids = key ? selected ? findText(aiLibrary, Number(albumId), key) : [] : null
  return { albums, ids, coverage, switching: switching(job), active: job.activeModel?.modelName }
}))
