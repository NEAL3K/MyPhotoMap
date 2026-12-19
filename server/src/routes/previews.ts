import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getPreviewStatus } from '../services/previewBackfill'
import { startPreviewTask } from '../services/previewTask'

export const previewsRouter = Router()

// 屏幕尺寸预览的补生成：状态可查询（已完成 / 总数 / 占用空间）。开始是手动的，登记成后台任务（kind=preview，
// 和扫描排队），进度、取消、完成提示都走统一的任务列表（/api/tasks，取消用 POST /api/tasks/:id/cancel）；
// 取消后再开始从没做的接着做
previewsRouter.get('/status', route((_req, res) => res.json(getPreviewStatus())))

previewsRouter.post(
  '/backfill',
  requireToken,
  route((_req, res) => {
    const r = startPreviewTask()
    if (!r.started && !r.task) return res.json({ started: false, ...getPreviewStatus() })
    if (r.duplicate) return res.status(409).json({ error: '正在生成预览', message: '预览已经在生成或排队了，可以在设置按钮里查看进度', task: r.task })
    // 不等做完：返回后在后台继续
    res.status(202).json({ started: true, task: r.task, ...getPreviewStatus() })
  }),
)
