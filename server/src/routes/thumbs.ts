import { changingLibrary } from './picks'
import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getThumbStatus, type ThumbBackfillMode } from '../services/thumbBackfill'
import { startThumbTask } from '../services/thumbTask'

export const thumbsRouter = Router()

function parseBodyRoot(body: any): { root: string | null | undefined } | { error: string } {
  if (!body || typeof body !== 'object' || !('root' in body) || body.root === undefined) {
    return { root: undefined }
  }
  if (body.root !== null && (typeof body.root !== 'string' || body.root === '')) {
    return { error: 'root 必须是非空字符串或 null' }
  }
  return { root: body.root }
}

// 缩略图维护：仅提供状态查询与补齐/重新生成，不提供删除接口
thumbsRouter.get(
  '/status',
  route(async (req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(await getThumbStatus(root))
  }),
)

thumbsRouter.post(
  '/backfill',
  requireToken,
  route(async (req, res) => {
    const p = parseBodyRoot(req.body)
    if ('error' in p) return res.status(400).json({ error: p.error })
    const rawMode = req.body?.mode
    if (rawMode !== undefined && rawMode !== 'fill' && rawMode !== 'rebuild') {
      return res.status(400).json({ error: "mode 必须是 'fill' 或 'rebuild'" })
    }
    const mode: ThumbBackfillMode = rawMode === 'rebuild' ? 'rebuild' : 'fill'
    const r = await changingLibrary(() => startThumbTask(p.root, mode), 'check')
    if (!r.started && !r.task) return res.json({ started: false, ...(r.status ?? await getThumbStatus(p.root)) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在处理缩略图',
        message: p.root !== undefined ? '这个图库的缩略图已经在生成或排队了，可以在设置按钮里查看进度' : '缩略图已经在生成或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    res.status(202).json({ started: true, task: r.task, ...await getThumbStatus(p.root) })
  }),
)
