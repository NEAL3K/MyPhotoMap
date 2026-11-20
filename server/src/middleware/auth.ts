import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { getToken } from '../services/runtime'

/**
 * 所有会修改相册的接口统一经过这个入口：请求必须带本次启动的令牌
 * （请求头 Authorization: Bearer <令牌>，或 X-PhotoMap-Token）。
 * 令牌每次启动随机生成，写在运行信息文件里（services/runtime.ts）；界面通过 GET /api/session 取得。
 * 只读接口不需要令牌。
 */
export function requireToken(req: Request, res: Response, next: NextFunction) {
  const auth = req.header('authorization')
  const given = (auth && /^Bearer\s+(.+)$/i.exec(auth)?.[1]) || req.header('x-photomap-token') || ''
  const a = Buffer.from(given)
  const b = Buffer.from(getToken())
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next()
  res.status(401).json({ error: '缺少或无效的令牌：修改数据需要本次启动的令牌（见运行信息文件）' })
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function hostnameOf(hostHeader: string): string {
  // Host 形如 localhost:5173 / [::1]:5175
  const m = /^(\[[^\]]+\]|[^:]+)(?::\d+)?$/.exec(hostHeader.trim().toLowerCase())
  return m ? m[1] : ''
}

/**
 * /api 的整体防护（挡 DNS 重绑定和别的网页发来的修改请求）：
 * 1. Host 必须是本机回环地址；
 * 2. 修改类请求如果带了 Origin，Origin 也必须是本机回环地址（命令行不带 Origin）
 */
export function loopbackGuard(req: Request, res: Response, next: NextFunction) {
  if (!LOOPBACK_HOSTS.has(hostnameOf(req.headers.host ?? ''))) {
    return res.status(403).json({ error: '只接受来自本机的访问（Host 不是回环地址）' })
  }
  const origin = req.header('origin')
  if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    let ok = false
    try {
      ok = LOOPBACK_HOSTS.has(new URL(origin).hostname.toLowerCase())
    } catch {}
    if (!ok) return res.status(403).json({ error: '拒绝来自其他网站的修改请求' })
  }
  next()
}
