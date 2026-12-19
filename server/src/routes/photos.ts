import { Router } from 'express'
import { getDB } from '../db'
import { setPlaceName, getPlaceGroup, PlaceError } from '../services/places'
import { validateFilter } from '../services/photoFilter'
import { withPreviewUrl, ensureScreenPreview } from '../services/screenPreview'
import { photoStats, queryPhotos, validatePage, STATS_BY, type StatsBy } from '../services/photoQuery'
import { ApiError, route } from '../utils/apiError'

export const photosRouter = Router()

// 反向关系：哪些成片的 originalPhotoId 指向这张原片。一次查询得到 原片 id -> 成片 id 列表
function editedIdsByOriginal(): Map<string, string[]> {
  const rows = getDB()
    .prepare('SELECT id, originalPhotoId FROM photos WHERE originalPhotoId IS NOT NULL ORDER BY dateTaken ASC, id ASC')
    .all() as { id: string; originalPhotoId: string }[]
  const map = new Map<string, string[]>()
  for (const r of rows) {
    const list = map.get(r.originalPhotoId)
    if (list) list.push(r.id)
    else map.set(r.originalPhotoId, [r.id])
  }
  return map
}

function withEditedIds<T extends { id: string }>(rows: T[]): (T & { editedPhotoIds: string[] })[] {
  const map = editedIdsByOriginal()
  return rows.map((r) => ({ ...withPreviewUrl(r as any), editedPhotoIds: map.get(r.id) ?? [] })) as any
}

photosRouter.get('/', (req, res) => {
  const db = getDB()
  const ids = (req.query.ids as string | undefined)?.split(',').map((s) => s.trim()).filter(Boolean)
  if (ids && ids.length) {
    const placeholders = ids.map(() => '?').join(',')
    const rows = db.prepare(`SELECT * FROM photos WHERE id IN (${placeholders})`).all(...ids)
    return res.json(withEditedIds(rows as { id: string }[]))
  }
  const rows = db.prepare('SELECT * FROM photos ORDER BY dateTaken DESC').all()
  res.json(withEditedIds(rows as { id: string }[]))
})

photosRouter.get('/locations', (_req, res) => {
  const db = getDB()
  const rows = db
    .prepare('SELECT id, latitude, longitude, thumbnailUrl, originalUrl, dateTaken FROM photos WHERE latitude IS NOT NULL AND longitude IS NOT NULL')
    .all()
  res.json(rows)
})

// 按筛选条件查询照片：{ filter?, limit?, offset?, order? }，返回 { total, photos }，每张带 localDay 和 placeSource。必须注册在 /:id 之前
photosRouter.post(
  '/query',
  route((req, res) => {
    const body = req.body ?? {}
    res.json(queryPhotos(validateFilter(body.filter), validatePage(body)))
  }),
)

// 分组统计：{ by, filter? }，by = place / day / city / country / camera / lens / edited，返回 { by, total, groups: [{ key, count }] }
photosRouter.post(
  '/stats',
  route((req, res) => {
    const body = req.body ?? {}
    if (typeof body.by !== 'string' || !STATS_BY.includes(body.by as StatsBy)) throw new ApiError(400, `by 必须是 ${STATS_BY.join(' / ')} 之一`)
    const groups = photoStats(body.by as StatsBy, validateFilter(body.filter))
    res.json({ by: body.by, total: groups.reduce((n, g) => n + g.count, 0), groups })
  }),
)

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

// 屏幕尺寸预览：已有就跳转到带版本号的文件地址；还没生成就现场生成并存下再跳转；这张照片不需要预览返回 404。
// 跳转本身不缓存（文件被删后再请求要能重新生成），跳转到的文件地址是 immutable 长缓存
photosRouter.get(
  '/:id/screen',
  route(async (req, res) => {
    // 请求断开（界面已经翻到别的照片）就放弃：还没开始生成的任务不再做
    const ctrl = new AbortController()
    res.on('close', () => { if (!res.writableEnded) ctrl.abort() })
    const r = await ensureScreenPreview(req.params.id, { priority: 'high', signal: ctrl.signal })
    if (r.status === 'cancelled') return
    if (r.status === 'exists' || r.status === 'generated') {
      res.setHeader('Cache-Control', 'no-store')
      return res.redirect(302, r.url)
    }
    if (r.status === 'error') throw new ApiError(500, `预览生成失败：${r.error}`)
    throw new ApiError(404, r.status === 'missing' ? '照片不存在' : '这张照片不需要预览，直接用原图')
  }),
)

photosRouter.get('/:id', (req, res) => {
  const db = getDB()
  const row = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id)
  if (!row) return res.status(404).json({ error: 'Not found' })
  res.json(withEditedIds([row as { id: string }])[0])
})
