import { Router } from 'express'
import path from 'node:path'
import { promises as fsp } from 'node:fs'

export const localImagesRouter = Router()

// Route to serve local image files with full path
localImagesRouter.get('/:absPath(*)', async (req, res) => {
  try {
    const { absPath } = req.params

    // Decode the full path
    const fullPath = decodeURIComponent(absPath)

    // Basic security check - prevent path traversal attempts
    if (fullPath.includes('..') || fullPath.includes('~')) {
      return res.status(403).json({ error: 'Access denied' })
    }

    // Check if file exists
    try {
      await fsp.access(fullPath)
    } catch {
      return res.status(404).json({ error: 'File not found' })
    }

    // Set appropriate headers
    const stat = await fsp.stat(fullPath)
    const ext = path.extname(fullPath).toLowerCase()

    // Set content type based on file extension
    const contentTypeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.heic': 'image/heic',
      '.heif': 'image/heif',
      '.bmp': 'image/bmp'
    }

    const contentType = contentTypeMap[ext] || 'application/octet-stream'

    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'public, max-age=31536000') // Cache for 1 year
    res.setHeader('Content-Length', stat.size)

    // Stream the file
    const fileStream = require('fs').createReadStream(fullPath)
    fileStream.pipe(res)

    fileStream.on('error', (error: Error) => {
      console.error('Error streaming file:', error)
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error serving file' })
      }
    })

  } catch (error) {
    console.error('Error serving local image:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})