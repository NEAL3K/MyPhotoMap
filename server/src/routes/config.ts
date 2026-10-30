import { Router } from 'express'
import path from 'node:path'
import { promises as fsp } from 'node:fs'
import { PATHS } from '../config'
import { getEditedFolders, setEditedFolders, recomputeEditDetection } from '../services/editDetection'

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

// 成片文件夹：放在这些文件夹（扫描根目录以下的任一级目录名；无扫描根记录时看整条路径）里的照片会被识别为修过的作品
configRouter.get('/edited-folders', (_req, res) => {
  res.json({ folders: getEditedFolders() })
})

configRouter.put('/edited-folders', (req, res) => {
  try {
    const raw = req.body?.folders
    if (!Array.isArray(raw)) return res.status(400).json({ error: 'folders must be an array' })
    const folders = [...new Set(raw.map((f) => String(f ?? '').trim()).filter(Boolean))]
    if (folders.length > 20) return res.status(400).json({ error: 'too many folders (max 20)' })
    if (folders.some((f) => /[\\/]/.test(f))) return res.status(400).json({ error: 'folder names must not contain path separators' })
    setEditedFolders(folders)
    const summary = recomputeEditDetection()
    res.json({ folders, summary })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})
