import { Router } from 'express'
import path from 'node:path'
import fs from 'node:fs'
import mime from 'mime'
import { PATHS } from '../config'
import { recordPreviewViewedByKey } from '../services/screenPreview'

const normalizeKey = (key: string) => key.replace(/^\/+/, '').replace(/\\/g, '/')
const safeJoin = (base: string, key: string) => {
  const resolved = path.resolve(base, key)
  const normalizedBase = path.resolve(base)
  if (!resolved.startsWith(normalizedBase)) throw new Error('Path traversal detected')
  return resolved
}

export const imagesRouter = Router()

imagesRouter.get('/image/*', (req, res) => {
  try {
    const key = normalizeKey((req.params as any)[0] || '')
    const file = safeJoin(PATHS.PHOTOS_BASE_PATH, key)
    if (!fs.existsSync(file)) return res.status(404).end()
    const type = mime.getType(file) || 'application/octet-stream'
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'no-store') // 原图不让浏览器缓存
    fs.createReadStream(file).pipe(res)
  } catch {
    res.status(400).end()
  }
})

// HEIC 转出的预览 JPEG（浏览器无法直接显示 HEIC）
imagesRouter.get('/preview/*', (req, res) => {
  try {
    const key = normalizeKey((req.params as any)[0] || '')
    const file = safeJoin(PATHS.PREVIEWS_BASE_PATH, key)
    if (!fs.existsSync(file)) return res.status(404).end()
    res.setHeader('Content-Type', mime.getType(file) || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store')
    fs.createReadStream(file).pipe(res)
  } catch {
    res.status(400).end()
  }
})

// 屏幕尺寸预览（services/screenPreview.ts）。URL 带 ?v=内容版本，内容变化 URL 即变化，因此和缩略图一样可以长期 immutable 缓存
imagesRouter.get('/screen/*', (req, res) => {
  try {
    const key = normalizeKey((req.params as any)[0] || '')
    const file = safeJoin(PATHS.SCREEN_PREVIEWS_BASE_PATH, key)
    res.sendFile(file, { maxAge: '1y', immutable: true }, (err) => {
      if (!err) {
        recordPreviewViewedByKey(key)
        return
      }
      if (res.headersSent) return
      res.status((err as any).code === 'ENOENT' ? 404 : 500).end()
    })
  } catch {
    res.status(400).end()
  }
})

// 迷你缩略图档（长边 160px WebP）。URL 带 ?v=内容版本，可长期 immutable 缓存
imagesRouter.get('/mini-thumb/*', (req, res) => {
  try {
    const key = normalizeKey((req.params as any)[0] || '')
    const file = safeJoin(PATHS.MINI_THUMBS_BASE_PATH, key)
    res.sendFile(file, { maxAge: '1y', immutable: true }, (err) => {
      if (!err || res.headersSent) return
      res.status((err as any).code === 'ENOENT' ? 404 : 500).end()
    })
  } catch {
    res.status(400).end()
  }
})

imagesRouter.get('/thumb/*', (req, res) => {
  try {
    const key = normalizeKey((req.params as any)[0] || '')
    const candidates: string[] = []
    // Primary path (new scheme)
    candidates.push(safeJoin(PATHS.THUMBS_BASE_PATH, key))
    // Back-compat: old scheme had an extra leading `thumbs/`
    if (key.startsWith('thumbs/')) {
      candidates.push(safeJoin(PATHS.THUMBS_BASE_PATH, key.replace(/^thumbs\//, '')))
    } else {
      candidates.push(safeJoin(PATHS.THUMBS_BASE_PATH, `thumbs/${key}`))
    }

    let file: string | undefined
    for (const c of candidates) {
      if (fs.existsSync(c)) { file = c; break }
    }
    if (!file) return res.status(404).end()

    // 缩略图 URL 带 ?v=内容版本，内容变化 URL 即变化，因此可长期 immutable 缓存；
    // sendFile 自带 ETag / Last-Modified / 304 支持
    res.sendFile(file, { maxAge: '1y', immutable: true }, (err) => {
      if (!err || res.headersSent) return
      res.status((err as any).code === 'ENOENT' ? 404 : 500).end()
    })
  } catch {
    res.status(400).end()
  }
})
