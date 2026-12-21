import { Router } from 'express'
import { listLibraries, removeLibrary, estimateLibraryGeocode, startLibraryGeocode, openLibraryFolder, type GeocodeMode } from '../services/libraries'
import { hasActiveTask } from '../services/tasks'
import { getLibraryStorage } from '../services/libraryStorage'
import { getLibraryFolderTree } from '../services/folderTree'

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

// 各图库的缩略图 / HEIC 预览 / 屏幕尺寸预览占用的空间（文件数、字节）及合计。
// 只返回后台统计好的缓存，不等硬盘：computing 为 true 表示正在（重新）统计，snapshot 为 null 表示还没有结果；
// 统计完成后经 /ws/events 推送 storage-changed
librariesRouter.get('/storage', (_req, res) => {
  try {
    res.json(getLibraryStorage())
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 已扫描图库的文件夹树：从数据库现有 storageKey 聚合每个目录的照片数（含子目录合计），不重扫硬盘
librariesRouter.get('/folders', (_req, res) => {
  try {
    res.json(getLibraryFolderTree())
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 移除图库：删除该图库的照片记录及其缩略图/预览图（不动原图）
librariesRouter.delete('/', (req, res) => {
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  const { root } = p
  if (hasActiveTask('scan')) {
    return res.status(409).json({ error: '正在扫描，请等扫描结束后再移除' })
  }
  if (hasActiveTask('geocode')) {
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

// 登记后台地名任务（进度和取消见 /api/tasks）
librariesRouter.post('/geocode', (req, res) => {
  const p = parseGeocodeBody(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  try {
    const result = startLibraryGeocode(p.root, p.mode)
    if (result === null) return res.status(404).json({ error: '图库不存在' })
    if (result.duplicate) return res.status(409).json({ error: '这个图库的地名任务已在进行', task: result.task })
    res.status(result.started ? 202 : 200).json(result)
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
