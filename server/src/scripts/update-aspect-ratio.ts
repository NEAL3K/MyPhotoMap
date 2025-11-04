import { getDB } from '../db'
import { extractExifData } from '../services/exif'
import { readFile } from 'fs/promises'
import { existsSync } from 'fs'

/**
 * 批量更新数据库中所有照片的 aspectRatio
 *
 * 此脚本会：
 * 1. 从数据库读取所有照片记录
 * 2. 通过 storageKey 找到原图文件
 * 3. 重新提取 EXIF 数据
 * 4. 根据 Orientation 标签正确计算宽高比
 * 5. 更新数据库记录
 */
async function updateAspectRatios() {
  console.log('开始批量更新 aspectRatio...\n')

  const db = getDB()
  const photos = db.prepare('SELECT id, storageKey, exif FROM photos').all() as Array<{
    id: string
    storageKey: string
    exif: string
  }>

  console.log(`找到 ${photos.length} 张照片记录\n`)

  let updated = 0
  let skipped = 0
  let errors = 0
  let fileNotFound = 0

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i]
    const progress = `[${i + 1}/${photos.length}]`

    try {
      // 检查原图文件是否存在
      if (!existsSync(photo.storageKey)) {
        console.warn(`${progress} ⚠️  文件不存在: ${photo.storageKey}`)
        fileNotFound++
        continue
      }

      // 读取文件并重新提取 EXIF
      const buf = await readFile(photo.storageKey)
      const { exif, metadata } = await extractExifData(buf)

      let width = exif?.ImageWidth || metadata.width || undefined
      let height = exif?.ImageHeight || metadata.height || undefined

      // 处理 EXIF Orientation：如果照片需要旋转90°或270°，交换宽高
      const orientation = exif?.Orientation || 1
      if ([5, 6, 7, 8].includes(orientation)) {
        // 交换宽高以反映旋转后的实际尺寸
        ;[width, height] = [height, width]
      }

      const aspectRatio = width && height ? width / height : undefined

      if (aspectRatio) {
        // 更新数据库
        db.prepare('UPDATE photos SET width = ?, height = ?, aspectRatio = ? WHERE id = ?')
          .run(width, height, aspectRatio, photo.id)

        const orientation_label = orientation === 6 ? '⟳90°' : orientation === 8 ? '⟲90°' : ''
        const aspect_label = aspectRatio < 1 ? '竖版' : '横版'
        console.log(`${progress} ✓ ${aspect_label} ${width}x${height} (${aspectRatio.toFixed(2)}) ${orientation_label}`)
        updated++
      } else {
        console.warn(`${progress} ⊘ 无法计算 aspectRatio: ${photo.storageKey}`)
        skipped++
      }
    } catch (err: any) {
      console.error(`${progress} ✗ 处理失败 ${photo.storageKey}:`, err.message)
      errors++
    }
  }

  console.log('\n' + '='.repeat(60))
  console.log('更新完成！')
  console.log('='.repeat(60))
  console.log(`✓ 成功更新: ${updated} 张`)
  console.log(`⊘ 跳过: ${skipped} 张`)
  console.log(`⚠️  文件不存在: ${fileNotFound} 张`)
  console.log(`✗ 错误: ${errors} 张`)
  console.log('='.repeat(60))
}

// 运行脚本
updateAspectRatios()
  .then(() => {
    console.log('\n脚本执行完成，可以刷新前端页面查看效果。')
    process.exit(0)
  })
  .catch((err) => {
    console.error('\n脚本执行失败:', err)
    process.exit(1)
  })
