import sharp from 'sharp'
import { stat } from 'node:fs/promises'

/**
 * 生成缩略图
 * @param input - 可以是Buffer或文件路径
 * - 文件路径模式：让Sharp直接处理，利用其内部I/O优化
 * - Buffer模式：向后兼容
 */
export async function generateThumbnail(input: Buffer | string) {
  const img = sharp(input).rotate()

  // 获取文件大小用于自适应质量
  const fileSizeMB = typeof input === 'string'
    ? (await stat(input)).size / (1024 * 1024)
    : input.length / (1024 * 1024)

  const quality = fileSizeMB > 5 ? 85 : 100

  const thumbnailBuffer = await img
    .resize(600, null, { withoutEnlargement: true, fastShrinkOnLoad: false })
    .webp({ quality })
    .toBuffer()

  const { channels } = await sharp(thumbnailBuffer).stats()
  const r = Math.round(channels[0]?.mean || 0)
  const g = Math.round(channels[1]?.mean || 0)
  const b = Math.round(channels[2]?.mean || 0)
  const thumbnailHash = `avg(${r},${g},${b})`

  return { thumbnailBuffer, thumbnailHash }
}

