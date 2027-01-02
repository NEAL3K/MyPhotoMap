import { changingLibrary } from './picks'
import { Router } from 'express'
import { settleLibraryStorage } from '../services/libraryStorage'
import { requireToken } from '../middleware/auth'
import { ApiError, route } from '../utils/apiError'
import { deleteLibraryThumbhashes, getThumbhashStatus, type ThumbhashBackfillMode } from '../services/thumbhashBackfill'
import { startThumbhashTask } from '../services/thumbhashTask'
import { hasLibraryTask } from '../services/tasks'
import { broadcastEvent } from '../services/websocket'

export const thumbhashRouter = Router()

function parseBodyRoot(body: any): { root: string | null | undefined } | { error: string } {
  if (!body || typeof body !== 'object' || !('root' in body) || body.root === undefined) {
    return { root: undefined }
  }
  if (body.root !== null && (typeof body.root !== 'string' || body.root === '')) {
    return { error: 'root 必须是非空字符串或 null' }
  }
  return { root: body.root }
}

// 旧照片 thumbhash 补算 / 重新生成 / 删除
thumbhashRouter.get(
  '/status',
  route(async (req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(await getThumbhashStatus(root))
  }),
)

thumbhashRouter.post(
  '/backfill',
  requireToken,
  route(async (req, res) => {
    const p = parseBodyRoot(req.body)
    if ('error' in p) return res.status(400).json({ error: p.error })
    const rawMode = req.body?.mode
    if (rawMode !== undefined && rawMode !== 'fill' && rawMode !== 'rebuild') {
      return res.status(400).json({ error: "mode 必须是 'fill' 或 'rebuild'" })
    }
    const mode: ThumbhashBackfillMode = rawMode === 'rebuild' ? 'rebuild' : 'fill'
    const r = await changingLibrary(() => startThumbhashTask(p.root, mode), 'check')
    if (!r.started && !r.task) return res.json({ started: false, ...(r.status ?? await getThumbhashStatus(p.root)) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在补算占位图',
        message: p.root !== undefined ? '这个图库的占位图已经在补算或排队了，可以在设置按钮里查看进度' : '占位图已经在补算或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    res.status(202).json({ started: true, task: r.task, ...await getThumbhashStatus(p.root) })
  }),
)

thumbhashRouter.delete(
  '/',
  requireToken,
  route(async (req, res) => {
    const p = parseBodyRoot(req.body)
    if ('error' in p) return res.status(400).json({ error: p.error })
    const result = await changingLibrary(async () => {
      if (hasLibraryTask(['scan', 'thumbhash', 'thumb'], p.root)) {
        throw new ApiError(409, '有相关任务在进行，结束后再清除')
      }
      return deleteLibraryThumbhashes(p.root)
    }, 'exclusive')
    res.json({ ...result, finishedAt: settleLibraryStorage() })
    broadcastEvent({ type: 'photos-changed' }) // 已读进来的照片带着清掉的缓存地址
  }),
)
