import { Router } from 'express'
import { getDB } from '../db'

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

photosRouter.get('/:id', (req, res) => {
  const db = getDB()
  const row = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id)
  if (!row) return res.status(404).json({ error: 'Not found' })
  res.json(row)
})
