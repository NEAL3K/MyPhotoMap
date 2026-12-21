import express, { type Express } from 'express'
import fs from 'node:fs'
import path from 'node:path'

const RESERVED_PREFIXES = ['/api/', '/ws/', '/thumb/', '/mini-thumb/', '/preview/', '/screen/', '/image/', '/local-image/']

export function isSpaFallbackPath(reqPath: string): boolean {
  if (reqPath === '/health' || reqPath === '/api' || reqPath === '/ws') return false
  return !RESERVED_PREFIXES.some((p) => reqPath.startsWith(p))
}

/**
 * 托管构建好的前端静态资源（打包模式使用；开发模式仍由 Vite 提供）。
 * 对 index.html 关闭长期缓存，保证更新后浏览器立即加载新版入口。
 */
export function mountStaticWeb(app: Express, webDistDir: string): boolean {
  if (!webDistDir) return false
  const indexHtml = path.join(webDistDir, 'index.html')
  if (!fs.existsSync(indexHtml)) return false

  app.use(
    express.static(webDistDir, {
      index: false,
      setHeaders(res, filePath) {
        if (path.basename(filePath).toLowerCase() === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache')
        }
      },
    }),
  )

  app.get('*', (req, res, next) => {
    if (!isSpaFallbackPath(req.path)) return next()
    // 有文件扩展名且前面 static 未命中的资源请求直接 404，避免把 missing js/css 回退成 html
    if (path.extname(req.path)) return res.status(404).end()
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(indexHtml)
  })

  return true
}
