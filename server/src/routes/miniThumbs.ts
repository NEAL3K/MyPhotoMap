import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getMiniThumbStatus } from '../services/miniThumbBackfill'
import { startMiniThumbTask } from '../services/miniThumbTask'

export const miniThumbsRouter = Router()

// 旧照片迷你缩略图补生成（只读已有 460px 缩略图，不读原图）：状态查询与触发后台任务（kind=mini-thumb）
miniThumbsRouter.get(
  '/status',
  route((req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(getMiniThumbStatus(root))
  }),
)

miniThumbsRouter.post(
  '/backfill',
  requireToken,
  route((req, res) => {
    let root: string | null | undefined
    if (req.body && typeof req.body === 'object' && 'root' in req.body && req.body.root !== undefined) {
      if (req.body.root !== null && (typeof req.body.root !== 'string' || req.body.root === '')) {
        return res.status(400).json({ error: 'root 必须是非空字符串或 null' })
      }
      root = req.body.root
    }
    const r = startMiniThumbTask(root)
    if (!r.started && !r.task) return res.json({ started: false, ...getMiniThumbStatus(root) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在生成迷你缩略图',
        message: root !== undefined ? '这个图库的迷你缩略图已经在生成或排队了，可以在设置按钮里查看进度' : '迷你缩略图已经在生成或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    res.status(202).json({ started: true, task: r.task, ...getMiniThumbStatus(root) })
  }),
)
