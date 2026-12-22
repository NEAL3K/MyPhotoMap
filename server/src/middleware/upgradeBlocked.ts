import type { RequestHandler } from 'express'

const escapeHtml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

/** 数据库没能升级时接管所有请求：接口返回 503 和原因，网页显示同一段说明。/api/version、/api/shutdown 在它之前注册，照常可用 */
export function upgradeBlockedHandler(message: string, version: { version: string; buildId: string; packaged: boolean }): RequestHandler {
  return (req, res) => {
    // 健康检查照常报 ok：控制程序这样才会打开网页，用户看得到下面的说明
    if (req.path === '/health') return res.json({ status: 'ok', ...version, upgradeError: message })
    if (req.path.startsWith('/api/')) return res.status(503).json({ error: message })
    res.status(503).type('html').send(`<!doctype html><meta charset="utf-8"><title>MyPhotoMap</title><body style="font-family:sans-serif;max-width:40em;margin:15vh auto;padding:0 1em;line-height:1.8"><h1 style="font-size:1.3em">数据库升级失败</h1><p>${escapeHtml(message)}</p>`)
  }
}
