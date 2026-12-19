import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getPreviewStatus } from '../services/previewBackfill'
import { startPreviewTask } from '../services/previewTask'

export const previewsRouter = Router()

// 屏幕尺寸预览的补生成：状态可查询（已完成 / 总数 / 占用空间），支持可选的 root 参数按图库过滤（空字符串或 null 表示未归属，不传表示全库）。
// 开始是手动的，登记成后台任务（kind=preview，和扫描在 disk 车道排队），进度、取消、完成提示都走统一的任务列表（/api/tasks，取消用 POST /api/tasks/:id/cancel）；
// 取消后再开始从没做的接着做
previewsRouter.get(
  '/status',
  route((req, res) => {
    let root: string | null | undefined
    if ('root' in req.query && req.query.root !== undefined) {
      if (typeof req.query.root !== 'string') return res.status(400).json({ error: 'root 参数无效' })
      root = req.query.root === '' ? null : req.query.root
    }
    res.json(getPreviewStatus(root))
  }),
)

previewsRouter.post(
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
    const r = startPreviewTask(root)
    if (!r.started && !r.task) return res.json({ started: false, ...getPreviewStatus(root) })
    if (r.duplicate) {
      return res.status(409).json({
        error: '正在生成预览',
        message: root !== undefined ? '这个图库的预览已经在生成或排队了，可以在设置按钮里查看进度' : '预览已经在生成或排队了，可以在设置按钮里查看进度',
        task: r.task,
      })
    }
    // 不等做完：返回后在后台继续
    res.status(202).json({ started: true, task: r.task, ...getPreviewStatus(root) })
  }),
)
