import { resetConfirmGeneration } from '../services/confirmSkip'
import { Router } from 'express'
import { hasActiveTask } from '../services/tasks'
import { changingLibrary } from './picks'
import { resetDatabase } from '../services/reset'
import { broadcastEvent, broadcastLibraryChanged } from '../services/websocket'

export const resetRouter = Router()

resetRouter.post('/', async (req, res) => {
  if (hasActiveTask('delete')) return res.status(409).json({ error: '正在删除照片，请等结束后再重置数据库' })
  try {
    console.log('📢 收到数据库重置请求...')
    const result = await changingLibrary(resetDatabase)

    if (result.success) {
      resetConfirmGeneration()
      res.json({
        ok: true,
        message: '数据库重置成功',
        result: {
          dbFilesDeleted: result.dbFilesDeleted,
          thumbnailsDeleted: result.thumbnailsDeleted,
          exifCacheDeleted: result.exifCacheDeleted
        }
      })
      broadcastLibraryChanged()
      broadcastEvent({ type: 'confirms-changed' })
      broadcastEvent({ type: 'people-changed' })
    } else {
      res.status(500).json({
        ok: false,
        message: '数据库重置失败',
        error: result.error
      })
    }
  } catch (error) {
    console.error('❌ 重置数据库 API 错误:', error)
    res.status(500).json({
      ok: false,
      message: '数据库重置失败',
      error: error instanceof Error ? error.message : String(error)
    })
  }
})
