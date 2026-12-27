import { localWallTime } from '../../../utils/localDay'
import type { PlaceGroup } from '../../../stores/photos'

// 只用本地文案。上次失败可能发生在更早的日期，不能把当时的限额说成今天仍然用完。
const services = new Map([['amap', ['高德地图', 'Amap']], ['google', ['Google Places', 'Google Places']], ['mapbox', ['Mapbox', 'Mapbox']]])
const reasons = new Map([
  ['day', ['当天的额度已用完', 'daily quota exhausted']],
  ['month', ['当月的额度已用完', 'monthly quota exhausted']],
  ['search', ['地点搜索额度已用完', 'place search quota exhausted']],
  ['balance', ['服务余额已用完', 'service balance exhausted']],
  ['network', ['无法连接', 'connection failed']],
  ['timeout', ['连接超时', 'connection timed out']],
  ['rate', ['请求过于频繁', 'too many requests']],
  ['server', ['服务暂时故障', 'service unavailable']],
  ['nokey', ['尚未配置密钥', 'API key missing']],
  ['invalid', ['密钥无效', 'invalid API key']],
  ['key', ['密钥不可用', 'API key unavailable']],
  ['denied', ['拒绝访问', 'access denied']],
  ['abroad', ['将该地点判定为境外，无法查询', 'location outside the service area']],
  ['item', ['无法查询该地点', 'location lookup failed']],
  ['request', ['请求失败', 'request failed']],
])

export function lastLookupError(group: Pick<PlaceGroup, 'incomplete' | 'geocodeFailure'> | null, en: boolean): string {
  if (!group?.incomplete || !group.geocodeFailure) return ''
  const [service, reason, extra] = typeof group.geocodeFailure === 'string' ? group.geocodeFailure.split('.') : []
  const name = services.get(service)
  const detail = reasons.get(reason)
  if (!name || !detail || extra !== undefined) return en ? 'Last lookup failed' : '上次获取失败'
  return en ? `Last lookup failed: ${name[1]} ${detail[1]}` : `上次获取失败：${name[0]}${service === 'amap' ? '' : ' '}${detail[0]}`
}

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
