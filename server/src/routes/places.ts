import { Router } from 'express'
import { getPlaceGroup, listPlaceGroups, geocodeGroup, fetchFarCandidates } from '../services/places'
import { broadcastEvent } from '../services/websocket'

export const placesRouter = Router()

// 全部地点组（轻量字段，不含候选和照片）
placesRouter.get('/groups', (_req, res) => {
  res.json(listPlaceGroups())
})

placesRouter.get('/groups/:id', (req, res) => {
  const g = getPlaceGroup(Number(req.params.id))
  if (!g) return res.status(404).json({ error: 'Not found' })
  res.json(g)
})

// 重新获取候选：立即请求并返回新的组信息
placesRouter.post('/groups/:id/regeocode', async (req, res) => {
  const id = Number(req.params.id)
  if (!getPlaceGroup(id)) return res.status(404).json({ error: 'Not found' })
  const r = await geocodeGroup(id)
  // 失败时也可能已写入一部分（区域名先生效）
  broadcastEvent({ type: 'photos-changed' })
  if (!r.ok) return res.status(502).json({ error: r.error || '地理编码失败', group: getPlaceGroup(id) })
  res.json(getPlaceGroup(id))
})

// 按需获取远处知名景点（3 km）；已获取过直接返回组详情
placesRouter.post('/groups/:id/far', async (req, res) => {
  const id = Number(req.params.id)
  if (!getPlaceGroup(id)) return res.status(404).json({ error: 'Not found' })
  const r = await fetchFarCandidates(id)
  if (!r.ok) return res.status(r.quota ? 429 : 502).json({ error: r.error || '获取失败', group: getPlaceGroup(id) })
  res.json(getPlaceGroup(id))
})
