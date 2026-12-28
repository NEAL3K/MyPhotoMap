import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { compareView, ignoredPairs, ignorePair, restorePair, startCompare } from '../services/compare'
import { broadcastEvent } from '../services/websocket'
import { route } from '../utils/apiError'

/** 对照照片（services/compare.ts）：查找是后台任务，结果用 GET 读。修改类接口都要带令牌 */
export const compareRouter = Router()

// 按组浏览的结果；带 ?photo= 时是从那张照片查找的结果，没查过时 run 为 null
compareRouter.get('/', route(async (req, res) => {
  const photo = req.query.photo
  res.json(typeof photo === 'string' && photo ? await compareView('single', photo) : await compareView('browse'))
}))
// 开始查找 { folders, anchor? }
compareRouter.post('/', requireToken, route((req, res) => res.status(202).json({ task: startCompare(req.body ?? {}) })))

compareRouter.get('/ignored', route(async (_req, res) => res.json({ pairs: await ignoredPairs() })))
// 忽略一对 { a, b, digestA, digestB }；移回待看 { a, b }
compareRouter.post('/ignored', requireToken, route(async (req, res) => {
  await ignorePair(req.body ?? {})
  broadcastEvent({ type: 'compare-changed' })
  res.json({ ok: true })
}))
compareRouter.delete('/ignored', requireToken, route((req, res) => {
  restorePair(req.body ?? {})
  broadcastEvent({ type: 'compare-changed' })
  res.json({ ok: true })
}))
