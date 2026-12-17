import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { createPreset, deletePreset, duplicatePreset, getPreset, listPresets, resetPreset, updatePreset } from '../services/presets'
import { countSuggestions, previewPreset } from '../services/suggestions'
import { broadcastEvent } from '../services/websocket'

export const presetsRouter = Router()

// 任何成功的修改（/preview 只读，除外）之后通知界面：预设变了，建议也跟着变
presetsRouter.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.path !== '/preview') {
    res.on('finish', () => {
      if (res.statusCode >= 400) return
      const m = /^\/([^/]+)(\/|$)/.exec(req.path)
      broadcastEvent({ type: 'presets-changed', presetId: m ? decodeURIComponent(m[1]) : undefined })
      broadcastEvent({ type: 'suggestions-changed' })
    })
  }
  next()
})

// 只读接口不需要令牌；所有修改都挂 requireToken

// ?withCount=1：每个预设附带它现在能给出几条建议（已隐藏的不算）
presetsRouter.get(
  '/',
  route((req, res) => {
    const list = listPresets()
    if (req.query.withCount !== '1' && req.query.withCount !== 'true') return res.json(list)
    const counts = countSuggestions(list)
    res.json(list.map((p) => ({ ...p, draftCount: counts.get(p.id) ?? 0 })))
  }),
)

// 表单实时预览：按这组参数会找到几个事件（只读）。必须注册在 /:id 之前
presetsRouter.post('/preview', route((req, res) => res.json(previewPreset(req.body))))

presetsRouter.get('/:id', route((req, res) => res.json(getPreset(req.params.id))))

presetsRouter.post('/', requireToken, route((req, res) => res.status(201).json(createPreset(req.body))))

presetsRouter.post('/:id/duplicate', requireToken, route((req, res) => res.status(201).json(duplicatePreset(req.params.id, req.body))))

presetsRouter.patch('/:id', requireToken, route((req, res) => res.json(updatePreset(req.params.id, req.body))))

presetsRouter.post('/:id/reset', requireToken, route((req, res) => res.json(resetPreset(req.params.id))))

presetsRouter.delete('/:id', requireToken, route((req, res) => res.json(deletePreset(req.params.id))))
