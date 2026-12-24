import { localWallTime } from '../../../utils/localDay'

const pad = (n: number) => String(n).padStart(2, '0')

/** 照片里记录的钟点：「09:05」；没有时间为空 */
export function wallClock(wall: string | null): string {
  const t = localWallTime(wall)
  return t ? `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` : ''
}

const dayOf = (wall: string | null) => localWallTime(wall)?.getUTCDate()

/** 分段标题：「2026 年 5 月」 */
export function monthTitle(day: string | null): string {
  if (!day) return '未知日期'
  const [y, m] = day.split('-').map(Number)
  return `${y} 年 ${m} 月`
}

/** 列表里的时间：start「3 日 09:05」，end「–11:20」「–4 日 08:05」「–6 月 1 日 08:05」；没有时间都为空 */
export function timeSpan(a: string | null, b: string | null): { start: string; end: string } {
  const from = wallClock(a)
  const to = wallClock(b)
  if (!from) return { start: '', end: '' }
  const start = `${dayOf(a)} 日 ${from}`
  if (!to || a!.slice(0, 16) === b!.slice(0, 16)) return { start, end: '' }
  if (a!.slice(0, 10) === b!.slice(0, 10)) return { start, end: `–${to}` }
  const month = a!.slice(0, 7) === b!.slice(0, 7) ? '' : `${localWallTime(b)!.getUTCMonth() + 1} 月 `
  return { start, end: `–${month}${dayOf(b)} 日 ${to}` }
}
