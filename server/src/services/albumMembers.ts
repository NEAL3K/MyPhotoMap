import { getDB } from '../db'
import { getRow, membershipSql, parseStoredFilter } from './albums'
import { FROM_PHOTOS, orderLimitSql } from './photoQuery'

/** 内页已有排版索引，只缺成员和顺序。与完整列表使用同一个成员条件、同刻排序。 */
export function albumMemberIds(id: number): string[] {
  const m = membershipSql(id, parseStoredFilter(getRow(id).filter))
  const order = orderLimitSql({})
  return getDB().prepare(`SELECT p.id FROM ${FROM_PHOTOS} WHERE ${m.where}${order.sql}`).pluck().all(...m.params) as string[]
}
