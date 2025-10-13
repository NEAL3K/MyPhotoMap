import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { prepareDB } from '../src/db'

const cwd = process.cwd()
const dataDir = path.resolve(cwd, './data')

async function resetDatabase() {
  try {
    console.log('🗑️  正在刪除數據庫文件...')

    // 刪除數據庫文件
    const dbFiles = ['app.sqlite3', 'app.sqlite3-shm', 'app.sqlite3-wal']
    for (const file of dbFiles) {
      const filePath = path.join(dataDir, file)
      try {
        await fsp.unlink(filePath)
        console.log(`✅ 已刪除: ${file}`)
      } catch (error) {
        // 文件可能不存在，這是正常的
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          console.log(`⚠️  無法刪除 ${file}: ${error}`)
        }
      }
    }

    // 清空縮略圖目錄
    const thumbsDir = path.join(dataDir, 'thumbs')
    try {
      const thumbs = await fsp.readdir(thumbsDir)
      for (const thumb of thumbs) {
        await fsp.unlink(path.join(thumbsDir, thumb))
      }
      console.log(`✅ 已清空縮略圖目錄`)
    } catch (error) {
      // 目錄可能不存在，這是正常的
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.log(`⚠️  無法清空縮略圖目錄: ${error}`)
      }
    }

    // 刪除 ExifTool 工作目錄
    const exifWorkDir = path.join(dataDir, '.exif_workdir')
    try {
      await fsp.rm(exifWorkDir, { recursive: true, force: true })
      console.log(`✅ 已刪除 ExifTool 工作目錄`)
    } catch (error) {
      // 目錄可能不存在，這是正常的
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.log(`⚠️  無法刪除 ExifTool 工作目錄: ${error}`)
      }
    }

    console.log('🔄 正在重新初始化數據庫...')
    prepareDB()

    console.log('🎉 數據庫重置完成！現在你需要重啟服務器。')
    console.log('📝 接下來你可以：')
    console.log('   1. 重啟服務器 (npm run dev)')
    console.log('   2. 使用掃描功能重新導入照片')

  } catch (error) {
    console.error('❌ 重置數據庫時發生錯誤:', error)
    process.exit(1)
  }
}

resetDatabase()