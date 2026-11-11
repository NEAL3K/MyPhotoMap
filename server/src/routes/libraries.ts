import { Router } from 'express'
import { listLibraries } from '../services/libraries'

export const librariesRouter = Router()

// 列出所有图库及统计
librariesRouter.get('/', async (_req, res) => {
  try {
    res.json({ libraries: await listLibraries() })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})
