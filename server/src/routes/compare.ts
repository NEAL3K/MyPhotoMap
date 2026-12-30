import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { compareView, ignoredPairs, ignorePair, restorePair } from '../services/compare'
import { broadcastEvent } from '../services/websocket'
import { currentDatabaseId } from '../db'
import { ApiError, route } from '../utils/apiError'

export const compareRouter = Router()

compareRouter.get('/', route((_req, res) => {
  res.json(compareView())
}))

function checkDatabase(database: unknown) {
  if (!database || database !== currentDatabaseId()) throw new ApiError(409, '图库已切换，请重新打开窗口')
}

compareRouter.get('/ignored', route(async (_req, res) => res.json({ pairs: await ignoredPairs() })))
// 忽略一对 { a, b, digestA, digestB }；移回待看 { a, b }
compareRouter.post('/ignored', requireToken, route(async (req, res) => {
  checkDatabase(req.body?.database)
  await ignorePair(req.body ?? {})
  broadcastEvent({ type: 'compare-changed' })
  res.json({ ok: true })
}))
compareRouter.delete('/ignored', requireToken, route((req, res) => {
  checkDatabase(req.body?.database)
  restorePair(req.body ?? {})
  broadcastEvent({ type: 'compare-changed' })
  res.json({ ok: true })
}))
