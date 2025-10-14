import { Router } from 'express'
import { scanOnce } from '../services/scan'

export const scanRouter = Router()

scanRouter.post('/', async (req, res) => {
  const { folderPath } = req.body || {}

  // 要求必須提供文件夾路徑
  if (!folderPath || folderPath.trim() === '') {
    return res.status(400).json({
      error: '必須提供文件夾路徑',
      message: '請在掃描時輸入要掃描的文件夾完整路徑'
    })
  }

  const result = await scanOnce(folderPath)
  res.json({ ok: true, result })
})

