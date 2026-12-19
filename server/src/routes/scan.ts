import { Router } from 'express'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { startScanTask } from '../services/scanTask'

export const scanRouter = Router()

// 获取CPU信息端点
scanRouter.get('/cpu-info', (req, res) => {
  const cpus = os.cpus()
  const logicalCores = cpus.length

  // 检测超线程：通过比较逻辑核心数和物理核心数
  // 注意：Node.js的os.cpus()返回逻辑核心数
  // 在Windows上，如果支持超线程，逻辑核心数通常是物理核心数的2倍
  // 这里我们假设如果逻辑核心数是偶数且大于2，则可能支持超线程
  const hasHyperThreading = logicalCores > 2 && logicalCores % 2 === 0
  const physicalCores = hasHyperThreading ? logicalCores / 2 : logicalCores

  res.json({
    logicalCores,
    physicalCores,
    hasHyperThreading,
    cpuModel: cpus[0]?.model || 'Unknown'
  })
})

// 验证路径端点（不执行扫描）
scanRouter.post('/validate', async (req, res) => {
  const { folderPath } = req.body || {}

  if (!folderPath || folderPath.trim() === '') {
    return res.status(400).json({
      error: '必須提供文件夾路徑',
      message: '請輸入要掃描的文件夾完整路徑'
    })
  }

  try {
    const trimmedPath = folderPath.trim()

    // 驗證必須是絕對路徑
    if (!path.isAbsolute(trimmedPath)) {
      return res.status(400).json({
        error: '路徑格式錯誤',
        message: '請提供完整的絕對路徑（例如：C:\\Users\\YourName\\Pictures 或 /Users/yourname/Pictures）'
      })
    }

    // 規範化路徑
    const normalizedPath = path.normalize(trimmedPath)

    try {
      const stat = await fsp.stat(normalizedPath)
      if (!stat.isDirectory()) {
        return res.status(400).json({
          error: '路徑無效',
          message: '指定的路徑不是一個文件夾，請提供有效的文件夾路徑'
        })
      }
    } catch (statError: any) {
      if (statError.code === 'ENOENT') {
        return res.status(404).json({
          error: '路徑不存在',
          message: `找不到指定的文件夾：${normalizedPath}`
        })
      } else if (statError.code === 'EACCES') {
        return res.status(403).json({
          error: '權限不足',
          message: `無法訪問文件夾：${normalizedPath}，請檢查文件夾權限`
        })
      } else {
        throw statError
      }
    }

    // 驗證通過
    res.json({ ok: true, message: '路徑驗證成功', path: normalizedPath })

  } catch (error: any) {
    console.error('路徑驗證失敗:', error)
    res.status(500).json({
      error: '驗證失敗',
      message: error.message || '驗證過程中發生未知錯誤'
    })
  }
})

scanRouter.post('/', async (req, res) => {
  const { folderPath, threadCount } = req.body || {}

  // 要求必須提供文件夾路徑
  if (!folderPath || folderPath.trim() === '') {
    return res.status(400).json({
      error: '必須提供文件夾路徑',
      message: '請在掃描時輸入要掃描的文件夾完整路徑'
    })
  }

  try {
    const trimmedPath = folderPath.trim()

    // 驗證必須是絕對路徑
    if (!path.isAbsolute(trimmedPath)) {
      return res.status(400).json({
        error: '路徑格式錯誤',
        message: '请提供完整的绝对路径（例如：C:\\Users\\YourName\\Pictures 或 /Users/yourname/Pictures）'
      })
    }

    // 規範化路徑（處理 .. 和 . 等）
    const normalizedPath = path.normalize(trimmedPath)

    try {
      const stat = await fsp.stat(normalizedPath)
      if (!stat.isDirectory()) {
        return res.status(400).json({
          error: '路徑無效',
          message: '指定的路徑不是一個文件夾，請提供有效的文件夾路徑'
        })
      }
    } catch (statError: any) {
      if (statError.code === 'ENOENT') {
        return res.status(404).json({
          error: '路徑不存在',
          message: `找不到指定的文件夾：${normalizedPath}`
        })
      } else if (statError.code === 'EACCES') {
        return res.status(403).json({
          error: '權限不足',
          message: `無法訪問文件夾：${normalizedPath}，請檢查文件夾權限`
        })
      } else {
        throw statError // 重新抛出未知错误
      }
    }

    // 登记成后台任务后立即返回；进度和取消见 /api/tasks
    const { task, duplicate } = startScanTask(normalizedPath, Number.isFinite(Number(threadCount)) ? Number(threadCount) : undefined)
    if (duplicate) {
      return res.status(409).json({
        error: '正在扫描',
        message: '这个文件夹已经在扫描了，可以在设置按钮里查看进度',
        task
      })
    }
    console.log(`[Scan] 已登记扫描任务 ${task.id}：${normalizedPath}`)
    res.status(202).json({ ok: true, task })

  } catch (error: any) {
    console.error('掃描失敗:', error)
    res.status(500).json({
      error: '掃描失敗',
      message: error.message || '掃描過程中發生未知錯誤，請檢查服務器日誌'
    })
  }
})

