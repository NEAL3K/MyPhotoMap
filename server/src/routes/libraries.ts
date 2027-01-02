import { route } from '../utils/apiError'
import { Router } from 'express'
import { clearLibraryAutoPlaceNames, currentLibraryCovers, listLibraries, listLibraryMaintSummary, removeLibrary, estimateLibraryGeocode, startLibraryGeocode, openLibraryFolder, type GeocodeMode } from '../services/libraries'
import { hasActiveTask, listTasks } from '../services/tasks'
import { getMissingThumbIds, cleanOrphanCache, settleLibraryStorage, missingThumbVersion, getLibraryStorage, invalidateLibraryStorage, OrphanCleanupBusyError } from '../services/libraryStorage'
import { FEATURE_KEYS, getLibrarySettingsState, setFeatureDisabled, setFeaturesDisabledBatch, setPreviewMode, setPreviewModesBatch, type FeatureKey, type PreviewMode } from '../services/librarySettings'
import { libraryScopeKey } from '../services/libraryRoot'
import { estimateOnDemandEviction, evictOnDemandPreviews } from '../services/screenPreview'
import { waitingForFirstScan, canChangeLibraryCover, libraryCovers, changeLibraryCovers, clearLibraryCovers, COVER_LAYOUTS, COVER_SLOTS, getCoverLayout, pinLibraryCover, setCoverLayout, type CoverLayout } from '../services/libraryCovers'
import { requireToken } from '../middleware/auth'
import { broadcastEvent, broadcastLibraryChanged } from '../services/websocket'
import { listScanErrors, revealScanError } from '../services/scanErrors'
import { getLibraryFolderTree } from '../services/folderTree'
import { changingLibrary } from './picks'
import { applyRelocate, checkRelocate, RelocateError } from '../services/libraryRelocate'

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

function maintSummary(refreshStorage = true) {
  const items = listLibraryMaintSummary(refreshStorage)
  return { items, countedAt: getLibraryStorage(false).snapshot?.startedAt ?? null }
}

librariesRouter.get('/', async (req, res) => {
  try {
    // 在线检查是异步的，记录挑选封面时使用的缩略图版本。
    const missingVersion = missingThumbVersion()
    // 图库页绘制后会请求 /storage，此处只取已有统计，避免抢在封面前遍历照片。
    const includeSummary = req.query.summary === '1'
    // 与列表取同一时刻的任务，不能把在线检查期间刚结束的扫描算进去。
    const finished = includeSummary
      ? listTasks().filter(t => t.kind === 'scan' && t.finishedAt !== null).map(t => t.id)
      : undefined
    const libraries = await listLibraries(!includeSummary)
    res.json({ libraries, coverLayout: getCoverLayout(),
      ...(includeSummary ? { finished, missingVersion, summary: maintSummary(false) } : {}) })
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

// 手动刷新即使快照未过期也重新统计，完成后沿用 storage-changed 通知。
librariesRouter.post('/storage/refresh', requireToken, (_req, res) => {
  res.json({ requestedAt: settleLibraryStorage() })
})

// 清理四个缓存目录第一层里没有对应照片的残留缓存文件；不改数据库；有任何后台任务排队或运行中时拒绝（409）
librariesRouter.delete('/orphan-cache', requireToken, async (_req, res) => {
  try {
    res.json(await cleanOrphanCache())
  } catch (e: any) {
    if (e instanceof OrphanCleanupBusyError) {
      return res.status(409).json({ error: e.message })
    }
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 各图库的维护完成度汇总：总数查库，已有张数取后台统计的缓存，不等硬盘；还没统计完的张数为 null
librariesRouter.get('/maint-summary', (req, res) => {
  try {
    const missingVersion = missingThumbVersion()
    const changed = req.query.coverVersion !== undefined && String(missingVersion) !== req.query.coverVersion
    const covers = changed ? [...currentLibraryCovers()].map(([root, covers]) => ({ root, covers })) : undefined
    res.json({ ...maintSummary(), missingVersion, covers })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

librariesRouter.post('/cover/available', route((req, res) => {
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  res.json({ available: canChangeLibraryCover(p.root), scanning: waitingForFirstScan(p.root) })
}))

librariesRouter.post('/cover/change', requireToken, route((req, res) => {
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  const result = changeLibraryCovers(p.root, req.body)
  broadcastEvent({ type: 'libraries-changed', root: p.root, covers: result.covers })
  res.json(result)
}))

// 封面选一张照片，放进某一格（slot 从 0 开始，0 是大的那张）
librariesRouter.put('/cover', requireToken, (req, res) => {
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  const { slot, photoId } = req.body
  if (!Number.isInteger(slot) || slot < 0 || slot >= COVER_SLOTS || typeof photoId !== 'string' || !photoId) {
    return res.status(400).json({ error: '缺少 slot 或 photoId' })
  }
  try {
    if (!pinLibraryCover(p.root, slot, photoId)) return res.status(404).json({ error: '这张照片不在这个图库里' })
    const covers = libraryCovers([p.root], getMissingThumbIds(false)).get(p.root)!
    broadcastEvent({ type: 'libraries-changed', root: p.root, covers })
    res.json({ ok: true, covers })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 封面改回自动挑选：去掉这个图库选过的全部照片
librariesRouter.delete('/cover', requireToken, (req, res) => {
  const p = parseRoot(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  try {
    clearLibraryCovers(p.root)
    const covers = libraryCovers([p.root], getMissingThumbIds(false)).get(p.root)!
    broadcastEvent({ type: 'libraries-changed', root: p.root, covers })
    res.json({ ok: true, covers })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 封面的排法，所有图库共用
librariesRouter.put('/cover-layout', requireToken, (req, res) => {
  const layout = req.body?.layout as CoverLayout
  if (!COVER_LAYOUTS.includes(layout)) return res.status(400).json({ error: `layout 必须是 ${COVER_LAYOUTS.join('、')} 之一` })
  try {
    setCoverLayout(layout)
    res.json({ ok: true, layout })
    broadcastEvent({ type: 'libraries-changed' })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 改完设置后这些图库的新状态，界面不自己推
const settingsOf = (roots: (string | null)[]) => roots.map((root) => ({ root, ...getLibrarySettingsState(root) }))

// 设置单个或批量图库的高像素图片预览生成方式（eager / on-demand / off）
librariesRouter.put('/preview-mode', requireToken, (req, res) => {
  const body = req.body ?? {}
  const mode = body.mode as PreviewMode
  if (mode !== 'eager' && mode !== 'on-demand' && mode !== 'off') {
    return res.status(400).json({ error: "mode 必须是 'eager'、'on-demand' 或 'off'" })
  }
  try {
    const roots: (string | null)[] = []
    if (Array.isArray(body.roots)) {
      for (const r of body.roots) {
        if (r !== null && (typeof r !== 'string' || r === '')) {
          return res.status(400).json({ error: 'roots 里的每一项必须是非空字符串或 null' })
        }
        roots.push(r)
      }
      setPreviewModesBatch(roots, mode)
    } else {
      const p = parseRoot(body)
      if ('error' in p) return res.status(400).json({ error: p.error })
      roots.push(p.root)
      setPreviewMode(p.root, mode)
    }
    // 只有「常驻」的图库有缺口、要核对原图，改了方式要重新统计
    invalidateLibraryStorage()
    const evict = mode === 'on-demand' ? evictOnDemandPreviews() : { evicted: 0, freedBytes: 0 }
    res.json({ ok: true, mode, ...evict, libraries: settingsOf(roots) })
    broadcastEvent({ type: 'libraries-changed' })
    broadcastEvent({ type: 'photos-changed' })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 预估这批改动会清掉多少预览（只读），界面在改成按需前据此决定要不要先确认
librariesRouter.post('/preview-mode/eviction-estimate', (req, res) => {
  const changes = req.body?.changes
  if (!Array.isArray(changes)) return res.status(400).json({ error: 'changes 必须是数组' })
  const overrides = new Map<string, PreviewMode>()
  for (const c of changes) {
    const mode = c?.mode as PreviewMode
    if ((mode !== 'eager' && mode !== 'on-demand' && mode !== 'off') || !Array.isArray(c.roots)) {
      return res.status(400).json({ error: 'changes 里的每一项需要 mode 和 roots' })
    }
    for (const r of c.roots) {
      if (r !== null && (typeof r !== 'string' || r === '')) {
        return res.status(400).json({ error: 'roots 里的每一项必须是非空字符串或 null' })
      }
      overrides.set(libraryScopeKey(r), mode)
    }
  }
  try {
    res.json(estimateOnDemandEviction(overrides))
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 停用或重新启用单个/批量图库的派生项（mini-thumb / thumbhash / heic / geocode）
librariesRouter.put('/feature-state', requireToken, (req, res) => {
  const body = req.body ?? {}
  const feature = body.feature as FeatureKey
  if (!FEATURE_KEYS.includes(feature)) {
    return res.status(400).json({ error: `feature 必须是 ${FEATURE_KEYS.join(' / ')} 之一` })
  }
  if (typeof body.disabled !== 'boolean') {
    return res.status(400).json({ error: 'disabled 必须是布尔值' })
  }
  try {
    const roots: (string | null)[] = []
    if (Array.isArray(body.roots)) {
      for (const r of body.roots) {
        if (r !== null && (typeof r !== 'string' || r === '')) {
          return res.status(400).json({ error: 'roots 里的每一项必须是非空字符串或 null' })
        }
        roots.push(r)
      }
      setFeaturesDisabledBatch(roots, feature, body.disabled)
    } else {
      const p = parseRoot(body)
      if ('error' in p) return res.status(400).json({ error: p.error })
      roots.push(p.root)
      setFeatureDisabled(p.root, feature, body.disabled)
    }
    // 停用 HEIC 转换会影响哪些缩略图还能生成
    invalidateLibraryStorage()
    res.json({ ok: true, feature, disabled: body.disabled, libraries: settingsOf(roots) })
    broadcastEvent({ type: 'libraries-changed' })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 清空指定图库（或批量）独有地点组的自动地名（保留共用组和手动改过的地名）
librariesRouter.post('/geocode/clear-auto', requireToken, (req, res) => {
  const body = req.body ?? {}
  try {
    let clearedGroups = 0
    let keptSharedGroups = 0
    if (Array.isArray(body.roots)) {
      for (const r of body.roots) {
        if (r !== null && (typeof r !== 'string' || r === '')) {
          return res.status(400).json({ error: 'roots 里的每一项必须是非空字符串或 null' })
        }
        const res1 = clearLibraryAutoPlaceNames(r)
        clearedGroups += res1.clearedGroups
        keptSharedGroups += res1.keptSharedGroups
      }
    } else {
      const p = parseRoot(body)
      if ('error' in p) return res.status(400).json({ error: p.error })
      const res1 = clearLibraryAutoPlaceNames(p.root)
      clearedGroups = res1.clearedGroups
      keptSharedGroups = res1.keptSharedGroups
    }
    res.json({ ok: true, clearedGroups, keptSharedGroups })
    if (clearedGroups > 0) broadcastEvent({ type: 'photos-changed' })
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
  if (hasActiveTask('delete')) return res.status(409).json({ error: '正在删除照片，请等结束后再移除图库' })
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
    broadcastLibraryChanged()
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 重新指定图库位置：解析 { root, newRoot }
function parseRelocateBody(body: any): { root: string; newRoot: string } | { error: string } {
  const root = body?.root
  const newRoot = body?.newRoot
  if (typeof root !== 'string' || root === '') return { error: 'root 必须是非空字符串' }
  if (typeof newRoot !== 'string' || newRoot === '') return { error: 'newRoot 必须是非空字符串' }
  return { root, newRoot }
}

function sendRelocateError(res: any, e: any) {
  if (e instanceof RelocateError) {
    const status = e.code === 'no-library' ? 404 : e.code === 'busy' || e.code === 'overlap' || e.code === 'empty' ? 409 : 400
    return res.status(status).json({ error: e.message, code: e.code })
  }
  res.status(500).json({ error: e?.message || String(e) })
}

// 核对新位置：按原来的相对路径检查这个图库的照片在新位置是否存在，返回找到数 / 总数；不改任何数据
librariesRouter.post('/relocate/check', async (req, res) => {
  const p = parseRelocateBody(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  try {
    res.json(await checkRelocate(p.root, p.newRoot))
  } catch (e: any) {
    sendRelocateError(res, e)
  }
})

// 重新指定图库位置：一个事务内把该图库所有照片的路径改到新位置，照片 id 不变；有后台任务时拒绝
librariesRouter.post('/relocate', async (req, res) => {
  const p = parseRelocateBody(req.body)
  if ('error' in p) return res.status(400).json({ error: p.error })
  try {
    res.json(await changingLibrary(() => applyRelocate(p.root, p.newRoot)))
    broadcastLibraryChanged()
  } catch (e: any) {
    sendRelocateError(res, e)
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

// 上次扫描出错的文件明细
librariesRouter.get('/scan-errors', (req, res) => {
  const root = req.query.root
  if (typeof root !== 'string' || root === '') return res.status(400).json({ error: 'root 必须是非空字符串' })
  try {
    res.json(listScanErrors(root))
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 在系统文件管理器中选中一个出错的文件（只认明细里记着的路径）
librariesRouter.post('/scan-errors/reveal', (req, res) => {
  const { root, path: rel } = req.body ?? {}
  if (typeof root !== 'string' || root === '' || typeof rel !== 'string' || rel === '') {
    return res.status(400).json({ error: 'root 和 path 必须是非空字符串' })
  }
  try {
    const r = revealScanError(root, rel)
    if (r === 'not-found') return res.status(404).json({ error: '列表里没有这个文件' })
    if (r === 'inaccessible') return res.status(409).json({ error: '文件已不在原位置' })
    res.json({ ok: true })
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
