import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getDB, resetDBFiles } from '../db'
import { PATHS } from '../config'
import { invalidateLibraryStorage, pauseLibraryStorage } from './libraryStorage'
import { forgetVectors } from './people'
import { pauseComparison } from './compareLibrary'
import { stopFaceTask } from './faceTask'
import { pauseAlbumReads, resumeAlbumReads } from './albumWorkers'
import { suspendAi } from './ai'

export interface ResetResult {
  success: boolean
  dbFilesDeleted: number
  thumbnailsDeleted: number
  previewsDeleted: number
  exifCacheDeleted: boolean
  error?: string
}

// 并发请求共用同一次重置，避免一方重开连接时另一方还在删文件。
let pendingReset: Promise<ResetResult> | undefined
export function isResettingDatabase() {
  return !!pendingReset
}

export function resetDatabase(): Promise<ResetResult> {
  return pendingReset ??= reset().finally(() => {
    resumeAlbumReads()
    pendingReset = undefined
  })
}

async function reset(): Promise<ResetResult> {
  let resumeStorage: (() => void) | undefined
  let releaseComparison: (() => void) | undefined
  let releaseAi: (() => void) | undefined
  try {
    // 第一次让出执行权之前先关入口，准备期间也不允许新建相册线程。
    const stopped = pauseAlbumReads()
    resumeStorage = await pauseLibraryStorage()
    await stopped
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
    stopFaceTask()
    forgetVectors()
    let removed = false
    try {
      await resetDBFiles(async () => {
        // 主文件仍在时，必须保留 SQLite 辅助文件和所有缓存。
        for (const suffix of ['', '-shm', '-wal']) {
          try {
            await fsp.unlink(PATHS.DB_PATH + suffix)
            result.dbFilesDeleted++
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
            if (!suffix) throw error
            console.error('删除数据库辅助文件失败', error)
          }
        }
        removed = true
        await clearCaches(result)
      })
    } catch (error) {
      if (removed) throw error
      console.error('重置数据库失败', error)
      getDB()
      // 已停稳就调用 resumeFaceTask，仍在取消的等任务结束再按原开关恢复。
      stopFaceTask(true)
      return { ...result, success: false, error: '无法删除数据库文件，数据未改变。' }
    }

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
  }
}

async function clearCaches(result: ResetResult) {
  const dataDir = PATHS.DATA_DIR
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
}
