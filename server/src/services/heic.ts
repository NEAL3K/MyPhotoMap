import { promises as fsp } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import decode from 'heic-decode'
import { exiftool } from 'exiftool-vendored'

// 预览图长边上限
const PREVIEW_MAX_EDGE = 2560
const PREVIEW_QUALITY = 90

/**
 * 解码 HEIC 并写出预览 JPEG
 * - sharp 预编译包没有 HEVC 解码器，改用 heic-decode（wasm 版 libheif）
 * - libheif 已应用 irot/imir，解码出的像素是正向的，不能再按 EXIF Orientation 旋转
 * - heic-decode 会丢掉 ICC（iPhone 多为 Display P3），写完后再从源文件拷贝回预览图
 */
export async function createHeicPreview(srcPath: string, previewPath: string) {
  const buffer = await fsp.readFile(srcPath)
  const { width, height, data } = await decode({ buffer })

  await fsp.mkdir(path.dirname(previewPath), { recursive: true })
  await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    raw: { width, height, channels: 4 },
  })
    .resize(PREVIEW_MAX_EDGE, PREVIEW_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: PREVIEW_QUALITY })
    .toFile(previewPath)

  try {
    // 源文件没有 ICC 时 exiftool 不会写入任何内容，视为正常
    await exiftool.write(previewPath, {}, {
      writeArgs: ['-tagsFromFile', srcPath, '-ICC_Profile', '-overwrite_original'],
    })
  } catch (e) {
    console.warn(`[HEIC] 拷贝 ICC 失败 ${srcPath}:`, (e as Error).message)
  }

  return { width, height }
}
