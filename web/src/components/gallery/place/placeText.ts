import { localWallTime } from '../../../utils/localDay'

const pad = (n: number) => String(n).padStart(2, '0')

/** 照片里记录的钟点：「09:05」；没有时间为空 */
export function wallClock(wall: string | null): string {
  const t = localWallTime(wall)
  return t ? `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` : ''
}

/** 「09:05–11:20」；跨天时写明结束在哪天：「19:20–22 日 08:05」 */
export function clockRange(a: string | null, b: string | null): string {
  const from = wallClock(a)
  const to = wallClock(b)
  if (from && to && a!.slice(0, 10) !== b!.slice(0, 10)) return `${from}–${localWallTime(b)!.getUTCDate()} 日 ${to}`
  return from && to && from !== to ? `${from}–${to}` : from
}

export function dayTitle(day: string | null): string {
  if (!day) return '未知日期'
  const [y, m, d] = day.split('-').map(Number)
  return `${y} 年 ${m} 月 ${d} 日`
}
