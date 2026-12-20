import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getThumbhashStatus } from '../services/thumbhashBackfill'
import { startThumbhashTask } from '../services/thumbhashTask'

export const thumbhashRouter = Router()

// 旧照片 thumbhash 补算（只读已有 460px 缩略图，不读原图）：状态查询与触发后台任务（kind=thumbhash）
thumbhashRouter.get(
  '/status',
  route((req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(getThumbhashStatus(root))
  }),
)

thumbhashRouter.post(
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
    const r = startThumbhashTask(root)
    if (!r.started && !r.task) return res.json({ started: false, ...getThumbhashStatus(root) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在补算占位图',
        message: root !== undefined ? '这个图库的占位图已经在补算或排队了，可以在设置按钮里查看进度' : '占位图已经在补算或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    res.status(202).json({ started: true, task: r.task, ...getThumbhashStatus(root) })
  }),
)
