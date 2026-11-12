import { Router } from 'express'
import { listLibraries, removeLibrary, estimateLibraryGeocode, startLibraryGeocode, getLibraryGeocodeStatus, openLibraryFolder, type GeocodeMode } from '../services/libraries'
import { isScanning } from '../services/scan'

export const librariesRouter = Router()

// 校验请求体里的 root（非空字符串或 null）
function parseRoot(body: any): { root: string | null } | { error: string } {
  if (!body || typeof body !== 'object' || !('root' in body)) return { error: '缺少 root' }
  const root = body.root
  if (root !== null && (typeof root !== 'string' || root === '')) return { error: 'root 必须是非空字符串或 null' }
  return { root }
}

// 校验 root 与 mode
function parseGeocodeBody(body: any): { root: string | null; mode: GeocodeMode } | { error: string } {
  const p = parseRoot(body)
  if ('error' in p) return p
  if (body.mode !== 'fill' && body.mode !== 'refresh') return { error: "mode 必须是 'fill' 或 'refresh'" }
  return { root: p.root, mode: body.mode }
}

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
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  const { root } = p
  if (isScanning()) {
    return res.status(409).json({ error: '正在扫描，请等扫描结束后再移除' })
  }
  if (getLibraryGeocodeStatus().running) {
    return res.status(409).json({ error: '正在更新地名，请等结束后再移除' })
  }
  try {
    const result = removeLibrary(root)
    if (!result) return res.status(404).json({ error: '图库不存在' })
    res.json(result)
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 估算补全/重新请求地名会用多少 API 额度（不发请求）
librariesRouter.post('/geocode/estimate', (req, res) => {
  const p = parseGeocodeBody(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  try {
    const result = estimateLibraryGeocode(p.root, p.mode)
    if (!result) return res.status(404).json({ error: '图库不存在' })
    res.json(result)
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 启动后台地名任务
librariesRouter.post('/geocode', (req, res) => {
  const p = parseGeocodeBody(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  // 扫描结束时会重排地点组，期间不启动
  if (isScanning()) return res.status(409).json({ error: '正在扫描，请等扫描结束后再更新地名' })
  try {
    const result = startLibraryGeocode(p.root, p.mode)
    if (result === null) return res.status(404).json({ error: '图库不存在' })
    if (result === 'busy') return res.status(409).json({ error: '已有地名任务在进行' })
    res.status(result.started ? 202 : 200).json(result)
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 地名任务状态
librariesRouter.get('/geocode/status', (_req, res) => {
  try {
    res.json(getLibraryGeocodeStatus())
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 在系统文件管理器中打开图库文件夹
librariesRouter.post('/open', (req, res) => {
  const root = req.body?.root
  if (typeof root !== 'string' || root === '') return res.status(400).json({ error: 'root 必须是非空字符串' })
  try {
    const r = openLibraryFolder(root)
    if (r === 'not-found') return res.status(404).json({ error: '图库不存在' })
    if (r === 'inaccessible') return res.status(409).json({ error: '文件夹当前无法访问' })
    res.json({ ok: true })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})
