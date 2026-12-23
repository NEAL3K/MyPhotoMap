import { getDB } from '../db'
import { extractExifData } from '../services/exif'
import { imageSource } from '../services/raw'
import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import os from 'os'
import sharp from 'sharp'

/**
 * 批量更新数据库中所有照片的 aspectRatio（支持并发处理）
 *
 * 此脚本会：
 * 1. 从数据库读取所有照片记录
 * 2. 通过 storageKey 找到原图文件
 * 3. 使用批量并发（基于 CPU 核心数）重新提取 EXIF 数据
 * 4. 根据 Orientation 标签正确计算宽高比
 * 5. 批量更新数据库记录
 */

// 自动检测 CPU 核心数，默认使用所有核心
const CPU_CORES = os.cpus().length
const BATCH_SIZE = CPU_CORES

interface ProcessResult {
  photo: { id: string; storageKey: string }
  success: boolean
  width?: number
  height?: number
  aspectRatio?: number
  orientation?: number
  error?: string
}

/**
 * 处理单张照片：读取文件、提取 EXIF、计算 aspectRatio
 */
async function processPhoto(photo: { id: string; storageKey: string }): Promise<ProcessResult> {
  try {
    // 检查原图文件是否存在
    if (!existsSync(photo.storageKey)) {
      return {
        photo,
        success: false,
        error: 'FILE_NOT_FOUND'
      }
    }

    // 读取文件并重新提取 EXIF
    // const buf = await readFile(photo.storageKey)
    // const { exif, metadata } = await extractExifData(buf)
    const metadata = await sharp(await imageSource(photo.storageKey)).metadata()

    // let width = exif?.ImageWidth || metadata.width || undefined
    // let height = exif?.ImageHeight || metadata.height || undefined
    let width = metadata.width
    let height = metadata.height

    // 处理 EXIF Orientation：如果照片需要旋转90°或270°，交换宽高
    const orientation = metadata.orientation || 1
    if ([5, 6, 7, 8].includes(orientation)) {
      // 交换宽高以反映旋转后的实际尺寸
      [width, height] = [height, width]
    }

    const aspectRatio = width && height ? width / height : undefined

    if (!aspectRatio) {
      return {
        photo,
        success: false,
        error: 'NO_DIMENSIONS'
      }
    }

    return {
      photo,
      success: true,
      width,
      height,
      aspectRatio,
      orientation
    }
  } catch (err: any) {
    return {
      photo,
      success: false,
      error: err.message || String(err)
    }
  }
}

async function updateAspectRatios() {
  console.log('开始批量更新 aspectRatio...\n')
  console.log(`🚀 检测到 ${CPU_CORES} 个 CPU 核心，使用批量并发处理（批次大小: ${BATCH_SIZE}）\n`)

  const db = getDB()
  const photos = db.prepare('SELECT id, storageKey FROM photos').all() as Array<{
    id: string
    storageKey: string
  }>

  console.log(`找到 ${photos.length} 张照片记录\n`)

  let updated = 0
  let skipped = 0
  let errors = 0
  let fileNotFound = 0

  const startTime = Date.now()

  // 批量并发处理
  for (let i = 0; i < photos.length; i += BATCH_SIZE) {
    const batch = photos.slice(i, i + BATCH_SIZE)
    const batchStart = i
    const batchEnd = Math.min(i + BATCH_SIZE, photos.length)

    console.log(`\n处理批次 ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(photos.length / BATCH_SIZE)} (照片 ${batchStart + 1}-${batchEnd})`)

    // 并发处理这一批照片
    const results = await Promise.all(batch.map(photo => processPhoto(photo)))

    // 批量更新数据库（串行，避免 SQLite 锁冲突）
    for (let j = 0; j < results.length; j++) {
      const result = results[j]
      const globalIndex = i + j
      const progress = `[${globalIndex + 1}/${photos.length}]`

      if (result.success) {
        // 更新数据库
        db.prepare('UPDATE photos SET width = ?, height = ?, aspectRatio = ? WHERE id = ?')
          .run(result.width, result.height, result.aspectRatio, result.photo.id)

        const orientation_label = result.orientation === 6 ? '⟳90°' : result.orientation === 8 ? '⟲90°' : ''
        const aspect_label = result.aspectRatio! < 1 ? '竖版' : '横版'
        console.log(`${progress} ✓ ${aspect_label} ${result.width}x${result.height} (${result.aspectRatio!.toFixed(2)}) ${orientation_label}`)
        updated++
      } else {
        if (result.error === 'FILE_NOT_FOUND') {
          console.warn(`${progress} ⚠️  文件不存在: ${result.photo.storageKey}`)
          fileNotFound++
        } else if (result.error === 'NO_DIMENSIONS') {
          console.warn(`${progress} ⊘ 无法计算 aspectRatio: ${result.photo.storageKey}`)
          skipped++
        } else {
          console.error(`${progress} ✗ 处理失败 ${result.photo.storageKey}: ${result.error}`)
          errors++
        }
      }
    }
  }

  const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2)
  const avgTime = (parseFloat(elapsedTime) / photos.length * 1000).toFixed(0)

  console.log('\n' + '='.repeat(60))
  console.log('更新完成！')
  console.log('='.repeat(60))
  console.log(`✓ 成功更新: ${updated} 张`)
  console.log(`⊘ 跳过: ${skipped} 张`)
  console.log(`⚠️  文件不存在: ${fileNotFound} 张`)
  console.log(`✗ 错误: ${errors} 张`)
  console.log('─'.repeat(60))
  console.log(`⏱️  总耗时: ${elapsedTime} 秒`)
  console.log(`⚡ 平均速度: ${avgTime} 毫秒/张`)
  console.log(`🚀 并发批次: ${BATCH_SIZE} 张/批次 (${CPU_CORES} 核心)`)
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
