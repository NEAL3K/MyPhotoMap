import { Router } from 'express'
import { listLibraries, removeLibrary } from '../services/libraries'
import { isScanning } from '../services/scan'

export const librariesRouter = Router()

// 列出所有图库及统计
librariesRouter.get('/', async (_req, res) => {
  try {
    res.json({ libraries: await listLibraries() })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 移除图库：删除该图库的照片记录及其缩略图/预览图（不动原图）
librariesRouter.delete('/', (req, res) => {
  const body = req.body
  if (!body || typeof body !== 'object' || !('root' in body)) {
    return res.status(400).json({ error: '缺少 root' })
  }
  const root = body.root
  if (root !== null && (typeof root !== 'string' || root === '')) {
    return res.status(400).json({ error: 'root 必须是非空字符串或 null' })
  }
  if (isScanning()) {
    return res.status(409).json({ error: '正在扫描，请等扫描结束后再移除' })
  }
  try {
    const result = removeLibrary(root)
    if (!result) return res.status(404).json({ error: '图库不存在' })
    res.json(result)
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})
