import type { NextFunction, Request, RequestHandler, Response } from 'express'

/** 带 HTTP 状态码的错误：路由层统一转成 { error } JSON */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** 包装路由处理函数：ApiError 按其状态码返回 { error }，其他异常记日志后返回 500 { error } */
export function route(fn: (req: Request, res: Response) => unknown | Promise<unknown>): RequestHandler {
  return async (req: Request, res: Response, _next: NextFunction) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof ApiError) return res.status(e.status).json({ error: e.message })
      console.error(`[api] ${req.method} ${req.originalUrl} 失败：`, e)
      res.status(500).json({ error: '服务器内部错误' })
    }
  }
}
