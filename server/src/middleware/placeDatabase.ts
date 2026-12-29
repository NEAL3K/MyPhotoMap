import type { RequestHandler } from 'express'
import { currentDatabaseId } from '../db'

// 地点写入是同步事务。必须先核对发起保存的库，不能等写完才靠界面丢弃旧回执。
// 未带原库条件的旧调用方和独立地点窗口沿用原行为。
export const checkPlaceDatabase: RequestHandler = (req, res, next) => {
  const expected = req.header('X-PhotoMap-Database')
  if (expected !== undefined && expected !== currentDatabaseId()) {
    res.status(412).json({ error: '数据库已更换，请重新选择照片' })
    return
  }
  next()
}
