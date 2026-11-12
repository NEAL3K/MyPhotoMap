import { Router } from 'express'
import { getDB } from '../db'
import { aggregateDays } from '../services/days'
import { setPlaceName, getPlaceGroup, PlaceError } from '../services/places'

export const photosRouter = Router()

photosRouter.get('/', (req, res) => {
  const db = getDB()
  const ids = (req.query.ids as string | undefined)?.split(',').map((s) => s.trim()).filter(Boolean)
  if (ids && ids.length) {
    const placeholders = ids.map(() => '?').join(',')
    const rows = db.prepare(`SELECT * FROM photos WHERE id IN (${placeholders})`).all(...ids)
    return res.json(rows)
  }
  const rows = db.prepare('SELECT * FROM photos ORDER BY dateTaken DESC').all()
  res.json(rows)
})

photosRouter.get('/locations', (_req, res) => {
  const db = getDB()
  const rows = db
    .prepare('SELECT id, latitude, longitude, thumbnailUrl, originalUrl, dateTaken FROM photos WHERE latitude IS NOT NULL AND longitude IS NOT NULL')
    .all()
  res.json(rows)
})

// 按天汇总（供“光的年轮”）：必须注册在 /:id 之前
photosRouter.get('/days', (req, res) => {
  const year = typeof req.query.year === 'string' && /^\d{4}$/.test(req.query.year) ? req.query.year : undefined
  const rows = getDB().prepare('SELECT dateTaken, accentColor FROM photos').all() as {
    dateTaken?: string
    accentColor?: string | null
  }[]
  res.json(aggregateDays(rows, year))
})

// 作品集手动挑选：add → 1，exclude → -1，auto → NULL
export function setPortfolioPick(id: string, pick: unknown): { status: number; body: object } {
  const value = pick === 'add' ? 1 : pick === 'exclude' ? -1 : pick === 'auto' ? null : undefined
  if (value === undefined) return { status: 400, body: { error: 'pick 必须是 add / exclude / auto' } }
  const r = getDB().prepare('UPDATE photos SET portfolioPick = ? WHERE id = ?').run(value, id)
  if (!r.changes) return { status: 404, body: { error: 'Not found' } }
  return { status: 200, body: { id, portfolioPick: value } }
}

photosRouter.put('/:id/portfolio', (req, res) => {
  const r = setPortfolioPick(req.params.id, req.body?.pick)
  res.status(r.status).json(r.body)
})

// 手动改地名：scope = photo 仅这张，group 整组，photos 指定的若干张（photoIds）；name 为 null / 空串 = 恢复自动
photosRouter.put('/:id/place', (req, res) => {
  const { scope, name, photoIds } = req.body ?? {}
  if (scope !== 'photo' && scope !== 'group' && scope !== 'photos') return res.status(400).json({ error: 'scope 必须是 photo / group / photos' })
  if (scope === 'photos' && (!Array.isArray(photoIds) || !photoIds.length || photoIds.some((x) => typeof x !== 'string'))) return res.status(400).json({ error: 'photoIds 必须是非空字符串数组' })
  if (name != null && typeof name !== 'string') return res.status(400).json({ error: 'name 必须是字符串或 null' })
  try {
    const r = setPlaceName(req.params.id, scope, name ?? null, photoIds)
    res.json({ updated: r.updated, group: getPlaceGroup(r.groupId) })
  } catch (e) {
    if (e instanceof PlaceError) return res.status(e.status).json({ error: e.message })
    throw e
  }
})

photosRouter.get('/:id', (req, res) => {
  const db = getDB()
  const row = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id)
  if (!row) return res.status(404).json({ error: 'Not found' })
  res.json(row)
})
