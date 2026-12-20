import sharp from 'sharp'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { rgbaToThumbHash } from 'thumbhash'

// 缩略图宽度（像素）与 WebP 质量
export const THUMB_WIDTH = 460
export const THUMB_QUALITY = 80
// 迷你缩略图档：长边 160px WebP
export const MINI_THUMB_EDGE = 160
export const MINI_THUMB_QUALITY = 75
// thumbhash 编码输入最大边长（库要求 ≤100px）
const THUMBHASH_MAX_EDGE = 100

/**
 * 生成迷你缩略图（长边 ≤160px WebP）。
 * 调用方传入的输入应当已完成方向旋转（例如已生成的 460px 缩略图 Buffer 或文件路径）。
 * 文件路径先读成 Buffer 再交给 sharp，避免 Windows 上 libvips 缓存文件句柄导致后续重命名/删除报错。
 */
export async function generateMiniThumbnail(input: Buffer | string) {
  const source = typeof input === 'string' ? await fs.readFile(input) : input
  const miniThumbnailBuffer = await sharp(source)
    .resize(MINI_THUMB_EDGE, MINI_THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: MINI_THUMB_QUALITY })
    .toBuffer()
  const miniThumbnailVersion = crypto.createHash('sha1').update(miniThumbnailBuffer).digest('hex').slice(0, 10)
  return { miniThumbnailBuffer, miniThumbnailVersion }
}

/**
 * 计算 thumbhash（base64 字符串）。
 * 调用方传入的输入应当已完成方向旋转（例如已生成的 460px 缩略图 Buffer 或文件路径）。
 * 文件路径先读成 Buffer 再交给 sharp，避免 libvips 在 Windows 上缓存文件句柄导致后续重命名/删除报错。
 */
export async function computeThumbHash(input: Buffer | string): Promise<string> {
  const source = typeof input === 'string' ? await fs.readFile(input) : input
  const { data, info } = await sharp(source)
    .resize(THUMBHASH_MAX_EDGE, THUMBHASH_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const hash = rgbaToThumbHash(info.width, info.height, data)
  return Buffer.from(hash).toString('base64')
}

/**
 * 生成缩略图（460px 缩略图 + 160px 迷你缩略图 + 平均色 + thumbhash）
 * @param input - 可以是Buffer或文件路径
 * - 文件路径模式：让Sharp直接处理，利用其内部I/O优化
 * - Buffer模式：向后兼容
 * 返回：
 * - thumbnailHash：平均色 avg(r,g,b)，前端聚类及回退使用，不是内容哈希
 * - thumbnailVersion：缩略图内容哈希（sha1 前 10 位），拼进 URL 用于缓存失效
 * - thumbhash：thumbhash 占位（base64 字符串）
 * - miniThumbnailBuffer / miniThumbnailVersion：迷你缩略图档（长边 160px WebP）及内容哈希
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
  const thumbhash = await computeThumbHash(thumbnailBuffer)
  const { miniThumbnailBuffer, miniThumbnailVersion } = await generateMiniThumbnail(thumbnailBuffer)

  return { thumbnailBuffer, thumbnailHash, thumbnailVersion, thumbhash, miniThumbnailBuffer, miniThumbnailVersion }
}
