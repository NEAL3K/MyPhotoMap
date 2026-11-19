import type { NextFunction, Request, Response } from 'express'

/**
 * 所有会修改相册的接口统一经过这个入口。
 * 目前直接放行：令牌、运行信息文件和界面取令牌的方式要一起设计，随命令行一项（#16）实现，
 * 到时只改这里，不需要动各个路由
 */
export function requireToken(_req: Request, _res: Response, next: NextFunction) {
  next()
}
