import { changingLibrary } from './picks'
import { Router } from 'express'
import { settleLibraryStorage } from '../services/libraryStorage'
import { requireToken } from '../middleware/auth'
import { ApiError, route } from '../utils/apiError'
import { deleteLibraryPreviews, getPreviewStatus, type PreviewBackfillMode } from '../services/previewBackfill'
import { startPreviewTask } from '../services/previewTask'
import { hasLibraryTask } from '../services/tasks'
import { broadcastEvent } from '../services/websocket'

export const previewsRouter = Router()

function parseBodyRoot(body: any): { root: string | null | undefined } | { error: string } {
  if (!body || typeof body !== 'object' || !('root' in body) || body.root === undefined) {
    return { root: undefined }
  }
  if (body.root !== null && (typeof body.root !== 'string' || body.root === '')) {
    return { error: 'root 必须是非空字符串或 null' }
  }
  return { root: body.root }
}

// 屏幕尺寸预览的补生成 / 重新生成 / 删除
previewsRouter.get(
  '/status',
  route(async (req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(await getPreviewStatus(root))
  }),
)

previewsRouter.post(
  '/backfill',
  requireToken,
  route(async (req, res) => {
    const p = parseBodyRoot(req.body)
    if ('error' in p) return res.status(400).json({ error: p.error })
    const rawMode = req.body?.mode
    if (rawMode !== undefined && rawMode !== 'fill' && rawMode !== 'rebuild') {
      return res.status(400).json({ error: "mode 必须是 'fill' 或 'rebuild'" })
    }
    const mode: PreviewBackfillMode = rawMode === 'rebuild' ? 'rebuild' : 'fill'
    const r = await changingLibrary(() => startPreviewTask(p.root, mode), 'check')
    if (!r.started && !r.task) return res.json({ started: false, ...await getPreviewStatus(p.root) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在生成预览',
        message: p.root !== undefined ? '这个图库的预览已经在生成或排队了，可以在设置按钮里查看进度' : '预览已经在生成或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    res.status(202).json({ started: true, task: r.task, ...await getPreviewStatus(p.root) })
  }),
)

previewsRouter.delete(
  '/',
  requireToken,
  route(async (req, res) => {
    const p = parseBodyRoot(req.body)
    if ('error' in p) return res.status(400).json({ error: p.error })
    const result = await changingLibrary(async () => {
      if (hasLibraryTask(['scan', 'preview'], p.root)) {
        throw new ApiError(409, '有扫描或预览任务在进行，结束后再删除')
      }
      return deleteLibraryPreviews(p.root)
    }, 'exclusive')
    res.json({ ...result, finishedAt: settleLibraryStorage() })
    broadcastEvent({ type: 'photos-changed' }) // 已读进来的照片带着清掉的缓存地址
  }),
)
