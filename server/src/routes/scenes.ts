import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { aiLibrary, assertAiAvailable } from '../services/ai'
import { AiError } from '../services/ai/client'
import { classifyScenes, queryScenes, setExclusion } from '../services/scenes'
import { broadcastEvent } from '../services/websocket'
import { ApiError, route } from '../utils/apiError'

export const scenesRouter = Router()
scenesRouter.use(requireToken, (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  try { assertAiAvailable() } catch { return res.status(409).json({ error: '识别已停止' }) }
  next()
})

function ids(input: unknown, max: number): string[] {
  if (!Array.isArray(input) || !input.length || input.length > max || input.some(id => typeof id !== 'string' || !id || id.length > 256)) {
    throw new ApiError(400, '照片范围无效')
  }
  return [...new Set<string>(input)]
}

// POST /api/scenes/query { ids } 只读，返回匹配、已排除、覆盖和可补齐的照片编号。
scenesRouter.post('/query', route((req, res) => {
  res.json(queryScenes(aiLibrary, ids(req.body?.ids, 10000)))
}))

// POST /api/scenes/update { ids, confirm: true } 仅分类指定范围已有的兼容向量。
scenesRouter.post('/update', route(async (req, res) => {
  if (req.body?.confirm !== true) throw new ApiError(400, '请确认分类范围')
  try {
    const changed = await classifyScenes(aiLibrary, ids(req.body.ids, 256))
    if (changed) broadcastEvent({ type: 'ai-changed' })
    res.json({ changed })
  } catch (error) {
    if (error instanceof AiError) return res.status(502).json({ error: error.message, code: error.code })
    throw error
  }
}))

// PUT /api/scenes/exclusion { ids, category, excluded } 同一类别的批量操作全部成功或全部取消。
scenesRouter.put('/exclusion', route((req, res) => {
  setExclusion(aiLibrary, ids(req.body?.ids, 100000), req.body.category, req.body.excluded)
  broadcastEvent({ type: 'ai-changed' })
  res.json({ ok: true })
}))
