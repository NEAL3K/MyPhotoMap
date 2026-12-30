import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { closeDB, prepareDB } from '../db'
import { PATHS } from '../config'
import { invalidateLibraryStorage, pauseLibraryStorage } from './libraryStorage'
import { forgetVectors } from './people'
import { cancelTask, findActiveTask } from './tasks'
import { pauseComparison } from './compareLibrary'
import { suspendAi } from './ai'

export interface ResetResult {
  success: boolean
  dbFilesDeleted: number
  thumbnailsDeleted: number
  previewsDeleted: number
  exifCacheDeleted: boolean
  error?: string
}

// 从等待统计结束到新库就绪都属于重置期。多个重置请求重叠时，等最后一个退出。
let pendingResets = 0
export function isResettingDatabase() {
  return pendingResets > 0
}

export async function resetDatabase(): Promise<ResetResult> {
  pendingResets++
  let resumeStorage: (() => void) | undefined
  let releaseComparison: (() => void) | undefined
  let releaseAi: (() => void) | undefined
  try {
    resumeStorage = await pauseLibraryStorage()
    releaseAi = suspendAi()
    releaseComparison = await pauseComparison()
    const result: ResetResult = {
      success: true,
      dbFilesDeleted: 0,
      thumbnailsDeleted: 0,
      previewsDeleted: 0,
      exifCacheDeleted: false
    }

    // 1. 关闭数据库连接（运行时重置的关键步骤）
    console.log('🔒 正在关闭数据库连接...')
    const faces = findActiveTask('faces')
    if (faces) cancelTask(faces.id)
    forgetVectors()
    closeDB()

    // 2. 删除数据库文件
    console.log('🗑️  正在删除数据库文件...')
    const dataDir = PATHS.DATA_DIR
    const dbFiles = ['app.sqlite3', 'app.sqlite3-shm', 'app.sqlite3-wal']

    for (const file of dbFiles) {
      const filePath = path.join(dataDir, file)
      console.log(`📂 数据库文件路径: ${filePath}`)
      try {
        await fsp.unlink(filePath)
        result.dbFilesDeleted++
        console.log(`✅ 已删除: ${file}`)
      } catch (error) {
        // 文件可能不存在，这是正常的
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          console.log(`⚠️  无法删除 ${file}: ${error}`)
        }
      }
    }

    // 3. 清空缩略图目录
    console.log('🖼️  正在清空缩略图目录...')
    const thumbsDir = PATHS.THUMBS_BASE_PATH
    console.log(`📂 缩略图目录路径: ${thumbsDir}`)
    try {
      const thumbs = await fsp.readdir(thumbsDir, { withFileTypes: true })
      console.log(`📊 找到 ${thumbs.length} 个项目`)

      for (const thumb of thumbs) {
        const thumbPath = path.join(thumbsDir, thumb.name)
        try {
          if (thumb.isDirectory()) {
            // 如果是目录，递归删除
            await fsp.rm(thumbPath, { recursive: true, force: true })
            console.log(`📁 已删除目录: ${thumb.name}`)
          } else {
            // 如果是文件，直接删除
            await fsp.unlink(thumbPath)
            result.thumbnailsDeleted++
            console.log(`🗑️  已删除文件: ${thumb.name}`)
          }
        } catch (err) {
          console.error(`❌ 无法删除 ${thumb.name}:`, err)
        }
      }
      console.log(`✅ 已清空 ${result.thumbnailsDeleted} 个缩略图`)
    } catch (error) {
      // 目录可能不存在，这是正常的
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`⚠️  无法清空缩略图目录:`, error)
      } else {
        console.log(`ℹ️  缩略图目录不存在，跳过清理`)
      }
    }

    // 3b. 清空迷你缩略图目录
    try {
      const dir = PATHS.MINI_THUMBS_BASE_PATH
      for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
        try {
          await fsp.rm(path.join(dir, item.name), { recursive: true, force: true })
          if (!item.isDirectory()) result.thumbnailsDeleted++
        } catch (err) {
          console.error(`❌ 无法删除迷你缩略图 ${item.name}:`, err)
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('⚠️  无法清空迷你缩略图目录:', error)
    }

    // 4. 清空 HEIC 预览图目录
    console.log('🖼️  正在清空预览图目录...')
    const previewsDir = PATHS.PREVIEWS_BASE_PATH
    try {
      const previews = await fsp.readdir(previewsDir, { withFileTypes: true })
      for (const item of previews) {
        const itemPath = path.join(previewsDir, item.name)
        try {
          if (item.isDirectory()) {
            await fsp.rm(itemPath, { recursive: true, force: true })
          } else {
            await fsp.unlink(itemPath)
            result.previewsDeleted++
          }
        } catch (err) {
          console.error(`❌ 无法删除 ${item.name}:`, err)
        }
      }
      console.log(`✅ 已清空 ${result.previewsDeleted} 个预览图`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`⚠️  无法清空预览图目录:`, error)
      }
    }

    // 4b. 清空屏幕尺寸预览目录
    try {
      const dir = PATHS.SCREEN_PREVIEWS_BASE_PATH
      for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
        try {
          await fsp.rm(path.join(dir, item.name), { recursive: true, force: true })
          if (!item.isDirectory()) result.previewsDeleted++
        } catch (err) {
          console.error(`❌ 无法删除 ${item.name}:`, err)
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('⚠️  无法清空屏幕尺寸预览目录:', error)
    }

    // 5. 删除 ExifTool 工作目录（Buffer 模式读取 EXIF 时的临时文件）
    try {
      await fsp.rm(path.join(dataDir, '.exif_workdir'), { recursive: true, force: true })
      result.exifCacheDeleted = true
    } catch (error) {
      console.error('⚠️  无法删除 ExifTool 工作目录:', error)
    }

    // 6. 重新初始化数据库（会自动重新打开连接）
    console.log('🔄 正在重新初始化数据库...')
    prepareDB()
    resumeStorage()
    invalidateLibraryStorage()
    console.log('🎉 数据库重置完成！')

    return result

  } catch (error) {
    console.error('❌ 重置数据库时发生错误:', error)
    return {
      success: false,
      dbFilesDeleted: 0,
      thumbnailsDeleted: 0,
      previewsDeleted: 0,
      exifCacheDeleted: false,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    releaseComparison?.()
    releaseAi?.()
    resumeStorage?.()
    pendingResets--
  }
}
