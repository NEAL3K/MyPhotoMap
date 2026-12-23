import { Router } from 'express'
import path from 'node:path'
import fs, { promises as fsp } from 'node:fs'
import { getDB } from '../db'
import { imageSource, isRawPath } from '../services/raw'

export const localImagesRouter = Router()

const contentTypeMap: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

// Route to serve local image files with full path
localImagesRouter.get('/:absPath(*)', async (req, res) => {
  try {
    // Express 已经对路由参数做过一次 decodeURIComponent，这里不能再解码，
    // 否则文件名里带 % 的照片会解析错误
    const fullPath = req.params.absPath.replace(/\\/g, '/')

    // 只允许读取扫描入库的照片（storageKey 即扫描时记录的绝对路径），
    // 避免该接口被用来读取磁盘上的任意文件
    const known = getDB().prepare('SELECT mimeType FROM photos WHERE storageKey = ?').get(fullPath) as { mimeType?: string | null } | undefined
    if (!known) {
      return res.status(404).json({ error: 'File not found' })
    }

    let stat: fs.Stats
    try {
      stat = await fsp.stat(fullPath)
    } catch {
      return res.status(404).json({ error: 'File not found' })
    }

    // 浏览器显示不了 RAW：给出它自带的预览图
    if (isRawPath(fullPath)) {
      const jpeg = await imageSource(fullPath)
      res.setHeader('Content-Type', 'image/jpeg')
      res.setHeader('Cache-Control', 'no-store')
      return res.send(jpeg)
    }

    const ext = path.extname(fullPath).toLowerCase()
    const contentType = known.mimeType || contentTypeMap[ext] || 'application/octet-stream'

    const fileStream = fs.createReadStream(fullPath)
    fileStream.on('error', (error: Error) => {
      console.error('Error streaming file:', error)
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error serving file' })
      } else {
        res.destroy()
      }
    })

    // 文件成功打开后再设置图片相关的响应头，出错时不会把错误响应当成图片缓存
    fileStream.once('open', () => {
      res.setHeader('Content-Type', contentType)
      res.setHeader('Cache-Control', 'no-store') // 原图不让浏览器缓存
      res.setHeader('Content-Length', stat.size)
      fileStream.pipe(res)
    })
  } catch (error) {
    console.error('Error serving local image:', error)
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' })
    }
  }
})
