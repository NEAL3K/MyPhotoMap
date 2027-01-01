import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { comparisonStatus, updateComparison } from '../services/compareLibrary'
import { rootOf, rootsOf } from '../services/ai/store'
import { setFeaturesDisabledBatch } from '../services/librarySettings'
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
// 忽略一对 { a, b, digestA, digestB }；找回 { a, b }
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

compareRouter.get('/libraries', route((_req, res) => {
  res.json({ database: currentDatabaseId(), libraries: comparisonStatus() })
}))
compareRouter.post('/libraries', requireToken, route((req, res) => {
  checkDatabase(req.body?.database)
  const roots = rootsOf(req.body.roots).map(rootOf)
  const { auto, full } = req.body
  if (typeof auto === 'boolean') {
    setFeaturesDisabledBatch(roots, 'compare', !auto)
    broadcastEvent({ type: 'compare-changed' })
    return res.json({ tasks: [] })
  }
  if (auto !== undefined || (full !== undefined && full !== 'exact' && full !== 'similar')) throw new ApiError(400, '核对选项无效')
  res.json({ tasks: roots.map(root => updateComparison(root, full)) })
}))
