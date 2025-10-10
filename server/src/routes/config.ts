import { Router } from 'express'
import path from 'node:path'
import { promises as fsp } from 'node:fs'
import { PATHS } from '../config'

export const configRouter = Router()

// Get current photos base path
configRouter.get('/photos-path', (_req, res) => {
  res.json({ path: PATHS.PHOTOS_BASE_PATH })
})

// Update photos base path at runtime
configRouter.post('/photos-path', async (req, res) => {
  try {
    const p = (req.body?.path ?? '').toString().trim()
    if (!p) return res.status(400).json({ error: 'path is required' })
    const resolved = path.isAbsolute(p) ? path.resolve(p) : path.resolve(process.cwd(), p)
    const st = await fsp.stat(resolved).catch(() => null)
    if (!st || !st.isDirectory()) return res.status(400).json({ error: 'path does not exist or is not a directory' })
    PATHS.PHOTOS_BASE_PATH = resolved
    res.json({ ok: true, path: PATHS.PHOTOS_BASE_PATH })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

