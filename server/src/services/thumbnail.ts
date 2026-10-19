import sharp from 'sharp'
import crypto from 'node:crypto'

// 缩略图宽度（像素）与 WebP 质量
export const THUMB_WIDTH = 460
export const THUMB_QUALITY = 80

/**
 * 生成缩略图
 * @param input - 可以是Buffer或文件路径
 * - 文件路径模式：让Sharp直接处理，利用其内部I/O优化
 * - Buffer模式：向后兼容
 * 返回：
 * - thumbnailHash：平均色 avg(r,g,b)，前端聚类使用，不是内容哈希
 * - thumbnailVersion：缩略图内容哈希（sha1 前 10 位），拼进 URL 用于缓存失效
 */
export async function generateThumbnail(input: Buffer | string) {
  const thumbnailBuffer = await sharp(input)
    .rotate()
    .resize(THUMB_WIDTH, null, { withoutEnlargement: true, fastShrinkOnLoad: true })
    .webp({ quality: THUMB_QUALITY })
    .toBuffer()

  const { channels } = await sharp(thumbnailBuffer).stats()
  const r = Math.round(channels[0]?.mean || 0)
  const g = Math.round(channels[1]?.mean || 0)
  const b = Math.round(channels[2]?.mean || 0)
  const thumbnailHash = `avg(${r},${g},${b})`

  const thumbnailVersion = crypto.createHash('sha1').update(thumbnailBuffer).digest('hex').slice(0, 10)

  return { thumbnailBuffer, thumbnailHash, thumbnailVersion }
}
