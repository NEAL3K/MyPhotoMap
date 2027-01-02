import { Router } from 'express'
import { currentDatabaseId } from '../db'
import { requireToken } from '../middleware/auth'
import { ApiError, route } from '../utils/apiError'
import { backdropSample, wallThumbnails, addPhotos, createAlbum, deleteAlbum, getAlbum, getLoose, listAlbumPhotos, listLoosePhotos, listAlbums, membershipOf, previewCover, previewFilter, previewFilterPage, previewPhotos, removePhotos, resetPhotos, updateAlbum } from '../services/albums'
import { computeAlbumFacets } from '../services/albumFacets'
import { listMoveBatches, splitPhotos, undoSplit } from '../services/albumMoves'
import { validatePage } from '../services/photoQuery'
import { broadcastEvent } from '../services/websocket'
import { listRemovedPhotos, restoreEarlyRemoval } from '../services/albums'
import { readAlbum } from '../services/albumRead'

export const albumsRouter = Router()

function albumId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, '相册 id 必须是正整数')
  return id
}

// 查询参数里的非负整数；未提供返回 undefined
function queryInt(v: unknown, name: string): number | undefined {
  if (v == null || v === '') return undefined
  const n = Number(v)
  if (!Number.isInteger(n)) throw new ApiError(400, `${name} 必须是整数`)
  return n
}

// 任何成功的修改（预览、分面、成员查询等只读的 POST 除外）之后通知界面刷新；界面和命令行的改动走同一条路
albumsRouter.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.path.endsWith('/preview') && req.path !== '/preview/page' && req.path !== '/membership' && req.path !== '/facets') {
    res.on('finish', () => {
      if (res.statusCode >= 400) return
      // 拆分和撤销同时改了原相册和目标相册，不指定是哪一本，各处都刷新
      const m = /\/split(\/undo)?\/?$/i.test(req.path) ? null : /^\/(\d+)(\/|$)/.exec(req.path)
      broadcastEvent({ type: 'albums-changed', albumId: m ? Number(m[1]) : undefined })
    })
  }
  next()
})

// 只读接口不需要令牌；所有会修改相册的接口都挂 requireToken（见 middleware/auth.ts）

albumsRouter.get('/', route((_req, res) => res.json(listAlbums())))

// 新建相册前预览：这组筛选条件会收进多少张、哪些照片（只读）。必须注册在 /:id 之前
albumsRouter.post('/preview', route((req, res) => res.json(previewFilter(req.body))))
// 预览里的照片网格：同样的条件，按拍摄时间分批取（只读）
albumsRouter.post('/preview/page', route((req, res) => res.json(previewFilterPage(req.body))))

// 保存前的封面预览（只读）。必须注册在 /:id/preview 之前
albumsRouter.post('/cover/preview', route((req, res) => res.json(previewCover(req.body))))

// 分面计数：{ filter? }，返回每个维度排除自身条件后的候选项与张数（只读）。必须注册在 /:id 之前
albumsRouter.post('/facets', route((req, res) => res.json(computeAlbumFacets((req.body ?? {}).filter))))

// 一批照片各自在哪些相册里 { ids }（只读，POST 只是为了装下大量 id）。必须注册在 /:id 之前
albumsRouter.post('/membership', route((req, res) => res.json(membershipOf(req.body))))

albumsRouter.get('/thumbnails', route((req, res) => {
  const ids = Array.isArray(req.query.id) ? req.query.id : [req.query.id]
  if (ids.length > 96 || !ids.every((v): v is string => typeof v === 'string' && !!v)) return res.sendStatus(400)
  res.json(wallThumbnails(ids))
}))

albumsRouter.get('/backdrop', route((req, res) => {
  const total = Number(req.query.total)
  const groups = String(req.query.groups || '').split(',').filter(Boolean)
  if (!Number.isInteger(total) || total < 1 || total > 384 || groups.length > 31) return res.sendStatus(400)
  const targets = groups.map((group) => {
    const [key, n] = group.split(':')
    return { id: key === 'loose' ? 'loose' as const : albumId(key), count: Number(n) }
  })
  if (targets.some(t => !Number.isInteger(t.count) || t.count < 1) ||
      targets.reduce((sum, t) => sum + t.count, 0) > total) return res.sendStatus(400)
  res.json(backdropSample(targets, total))
}))

// 散页：不属于任何相册的成片（只读）。必须注册在 /:id 之前
albumsRouter.get('/loose', route((_req, res) => res.json(getLoose())))

albumsRouter.get(
  '/loose/photos',
  route((req, res) => {
    const q = req.query
    res.json(listLoosePhotos(validatePage({ limit: queryInt(q.limit, 'limit'), offset: queryInt(q.offset, 'offset'), order: q.order })))
  }),
)

albumsRouter.post('/', requireToken, route((req, res) => {
  // 与建册同步执行，防止断线、令牌重取或重置通知晚到时把旧地点组号写进新库。
  const expected = req.header('X-PhotoMap-Database')
  if (expected !== undefined && expected !== currentDatabaseId()) throw new ApiError(412, '数据库已更换，请重新选择地点组')
  res.status(201).json(createAlbum(req.body))
}))

albumsRouter.get('/:id/member-ids', route(async (req, res) => {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const result = await readAlbum({ kind: 'ids', id: req.params.id === 'loose' ? 'loose' : albumId(req.params.id) }, controller.signal)
  if (!res.destroyed) res.json(result)
}))

albumsRouter.get('/:id', route((req, res) => res.json(getAlbum(albumId(req.params.id), req.query.preview !== '1'))))

albumsRouter.patch('/:id', requireToken, route((req, res) => res.json(updateAlbum(albumId(req.params.id), req.body))))

albumsRouter.delete('/:id', requireToken, route((req, res) => res.json(deleteAlbum(albumId(req.params.id)))))

// 相册里的照片；editedOnly=1 只看成片；limit / offset 分页；order=desc 倒序
albumsRouter.get(
  '/:id/photos',
  route((req, res) => {
    const q = req.query
    const page = validatePage({ limit: queryInt(q.limit, 'limit'), offset: queryInt(q.offset, 'offset'), order: q.order })
    const editedOnly = q.editedOnly === '1' || q.editedOnly === 'true'
    res.json(listAlbumPhotos(albumId(req.params.id), { ...page, editedOnly }))
  }),
)

// 手动加入 { ids: string[] }
albumsRouter.post('/:id/photos', requireToken, route((req, res) => res.json(addPhotos(albumId(req.params.id), req.body))))

// 手动移出 { ids }：筛选条件也拉不回来
albumsRouter.post('/:id/photos/remove', requireToken, route((req, res) => res.json(removePhotos(albumId(req.params.id), req.body))))

// 恢复自动 { ids }：删掉手动记录，是否在相册里由筛选条件决定
albumsRouter.post('/:id/photos/reset', requireToken, route((req, res) => res.json(resetPhotos(albumId(req.params.id), req.body))))

// 拆分 { ids, action: 'move' | 'copy', to: 目标相册 id | { name, description? } }：放进另一本相册（新建的或已有的）。
// move 时原相册记手动移出并留下移动记录，copy 时原相册不动；一个事务，失败什么都不留
albumsRouter.post('/:id/split', requireToken, route((req, res) => res.json(splitPhotos(albumId(req.params.id), req.body))))

albumsRouter.get('/:id/moves', route((req, res) => res.json(listMoveBatches(albumId(req.params.id), queryInt(req.query.before, 'before')))))

albumsRouter.post('/:id/removed/restore', requireToken, route((req, res) => res.json(restoreEarlyRemoval(albumId(req.params.id), req.body))))

// 移动提示和「已移出」都用服务端返回的 undo，不能由客户端挑选其中的照片。
albumsRouter.post('/:id/split/undo', requireToken, route((req, res) => res.json(undoSplit(albumId(req.params.id), req.body))))

// 加入 / 移出前预览 { ids }（只读）
albumsRouter.post('/:id/preview', route((req, res) => res.json(previewPhotos(albumId(req.params.id), req.body))))

// 手动移出的照片 { total, photos }；limit / offset 分页；order=desc 倒序
albumsRouter.get(
  '/:id/removed',
  route((req, res) => {
    const q = req.query
    const page = validatePage({ limit: queryInt(q.limit, 'limit'), offset: queryInt(q.offset, 'offset'), order: q.order })
    res.json(listRemovedPhotos(albumId(req.params.id), page))
  }),
)
