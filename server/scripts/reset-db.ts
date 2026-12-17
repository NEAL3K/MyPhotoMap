import { resetDatabase } from '../src/services/reset'

// 与 /api/reset 共用同一套重置逻辑：删除数据库、清空缩略图和 HEIC 预览图、删除 ExifTool 工作目录
const result = await resetDatabase()

if (!result.success) {
  console.error('❌ 重置失败:', result.error)
  process.exit(1)
}

console.log(`📊 数据库文件 ${result.dbFilesDeleted} 个，缩略图 ${result.thumbnailsDeleted} 个，预览图 ${result.previewsDeleted} 个`)
console.log('📝 接下来你可以：')
console.log('   1. 重启服务器 (pnpm run dev)')
console.log('   2. 使用扫描功能重新导入照片')
