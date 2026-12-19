import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getPreviewStatus, runPreviewBackfill, stopPreviewBackfill } from '../services/previewBackfill'

export const previewsRouter = Router()

// 屏幕尺寸预览的补生成：状态可查询（已完成 / 总数 / 占用空间），开始和中断是手动的，中断后再开始从没做的接着做。
// 进度同时输出在服务器日志里。以后可以接进统一的任务列表
previewsRouter.get('/status', route((_req, res) => res.json(getPreviewStatus())))

previewsRouter.post(
  '/backfill',
  requireToken,
  route((_req, res) => {
    const status = getPreviewStatus()
    if (status.running) return res.json({ started: false, ...status })
    // 不等做完：返回后在后台继续
    void runPreviewBackfill().catch((e) => console.error('[预览] 补生成出错:', e))
    res.status(202).json({ started: true, ...getPreviewStatus() })
  }),
)

previewsRouter.post(
  '/backfill/stop',
  requireToken,
  route(async (_req, res) => {
    await stopPreviewBackfill()
    res.json(getPreviewStatus())
  }),
)
