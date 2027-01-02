import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { ApiError, route } from '../utils/apiError'
import { batchConfirmDrafts, confirmDraft, dismissDraft, listDismissed, mergeDrafts, restoreDismissed } from '../services/suggestions'
import { broadcastEvent } from '../services/websocket'
import { readAlbum } from '../services/albumRead'

export const suggestionsRouter = Router()

// 获取建议（只读，POST 只是为了装下临时覆盖的参数）：{ presetId?, overrides?, includeDismissed? }
suggestionsRouter.post('/query', route(async (req, res) => {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const result = await readAlbum({ kind: 'suggestions', body: req.body }, controller.signal)
  if (!res.destroyed) res.json(result)
}))

// 确认草稿 → 新建相册：{ draftId, name?, description?, coverPhotoId?, presetId?, overrides?, dryRun? }
suggestionsRouter.post(
  '/confirm',
  requireToken,
  route((req, res) => {
    const r = confirmDraft(req.body)
    if ('album' in r && r.album) {
      broadcastEvent({ type: 'albums-changed', albumId: r.album.id })
      broadcastEvent({ type: 'suggestions-changed' })
      return res.status(201).json(r)
    }
    res.json(r)
  }),
)

// 批量确认草稿 → 各自新建一本相册（单事务）：{ items: [{ draftId, presetId?, overrides?, name?, description? }], dryRun? }
suggestionsRouter.post(
  '/batch-confirm',
  requireToken,
  route((req, res) => {
    const r = batchConfirmDrafts(req.body)
    if (!('dryRun' in r)) {
      broadcastEvent({ type: 'albums-changed' })
      broadcastEvent({ type: 'suggestions-changed' })
      return res.status(201).json(r)
    }
    res.json(r)
  }),
)

// 合并几条草稿 → 新建一本相册：{ draftIds, name, description?, presetId?, overrides?, dryRun? }
suggestionsRouter.post(
  '/merge',
  requireToken,
  route((req, res) => {
    const r = mergeDrafts(req.body)
    if ('album' in r && r.album) {
      broadcastEvent({ type: 'albums-changed', albumId: r.album.id })
      broadcastEvent({ type: 'suggestions-changed' })
      return res.status(201).json(r)
    }
    res.json(r)
  }),
)

// 忽略草稿：{ draftId, presetId?, overrides? }
suggestionsRouter.post(
  '/dismiss',
  requireToken,
  route((req, res) => {
    const r = dismissDraft(req.body)
    broadcastEvent({ type: 'suggestions-changed' })
    res.json(r)
  }),
)

// 已忽略的草稿；?presetId= 只看某个预设的
suggestionsRouter.get(
  '/dismissed',
  route((req, res) => {
    const p = req.query.presetId
    if (p != null && typeof p !== 'string') throw new ApiError(400, 'presetId 必须是字符串')
    res.json(listDismissed(p || undefined))
  }),
)

// 取消忽略
suggestionsRouter.delete(
  '/dismissed/:id',
  requireToken,
  route((req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, '忽略记录的 id 必须是正整数')
    const r = restoreDismissed(id)
    broadcastEvent({ type: 'suggestions-changed' })
    res.json(r)
  }),
)
