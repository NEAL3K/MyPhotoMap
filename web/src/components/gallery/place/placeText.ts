import { ui, isEnglish } from '../../../composables/uiText'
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
  ['key', ['密钥不可用', 'API key unavailable']], // 旧接口
  ['permission', ['密钥无权使用该服务', 'API key lacks permission for this service']],
  ['allowlist', ['的 IP 白名单不包含本机', 'IP address not on the allowlist']],
  ['domain', ['密钥绑定的域名无效', 'invalid domain for this API key']],
  ['signature', ['数字签名验证失败', 'signature verification failed']],
  ['securityCode', ['安全码验证失败', 'security code verification failed']],
  ['keyType', ['需要「Web服务」类型的密钥', 'Web Service API key required']],
  ['ipBlocked', ['已封停本机 IP 的请求', 'requests from this IP address blocked']],
  ['deleted', ['密钥已被删除', 'API key deleted']],
  ['accountBlocked', ['账号已被封禁', 'account suspended']],
  ['expiredAccess', ['接口权限已过期', 'API access expired']],
  ['expiredService', ['购买的服务已到期', 'service subscription expired']],
  ['apiRestriction', ['密钥不允许调用 Places API (New)', 'key restrictions exclude Places API (New)']],
  ['appRestriction', ['密钥的应用限制不允许本机调用', 'application restrictions block this device']],
  ['disabled', ['项目未启用 Places API (New)', 'Places API (New) not enabled for this project']],
  ['billing', ['项目未启用结算', 'billing not enabled for this project']],
  ['suspended', ['项目已被停用', 'project suspended']],
  ['project', ['项目不可用', 'project unavailable']],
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
  if (!day) return ui('未知日期')
  const [y, m] = day.split('-').map(Number)
  if (isEnglish.value) return new Date(Date.UTC(y, m - 1)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })
  return `${y} 年 ${m} 月`
}

/** 列表里的时间：start「3 日 09:05」，end「–11:20」「–4 日 08:05」「–6 月 1 日 08:05」；没有时间都为空 */
export function timeSpan(a: string | null, b: string | null): { start: string; end: string } {
  const from = wallClock(a)
  const to = wallClock(b)
  if (!from) return { start: '', end: '' }
  const stamp = (wall: string) => localWallTime(wall)!.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
  const start = isEnglish.value ? `${stamp(a!)} ${from}` : `${dayOf(a)} 日 ${from}`
  if (!to || a!.slice(0, 16) === b!.slice(0, 16)) return { start, end: '' }
  if (a!.slice(0, 10) === b!.slice(0, 10)) return { start, end: `–${to}` }
  if (isEnglish.value) return { start, end: `–${stamp(b!)} ${to}` }
  const month = a!.slice(0, 7) === b!.slice(0, 7) ? '' : `${localWallTime(b)!.getUTCMonth() + 1} 月 `
  return { start, end: `–${month}${dayOf(b)} 日 ${to}` }
}

// 只映射地点接口的已知错误，保留未识别的服务商信息和用户输入。
const errors = new Map([
  ['请输入要搜索的地名', 'Enter a place name'],
  ['尚未配置高德地图或 Google Places 密钥，请到「接口与额度」填写', 'Add an Amap or Google Places key in Settings'],
  ['请选择高德或 Google', 'Select Amap or Google'],
  ['尚未配置所选地图服务的密钥', 'No key configured for this map service'],
  ['名字不能为空', 'Enter a name'],
  ['地名不能为空', 'Enter a place name'],
  ['已有同名的常用地点', 'A favorite with this name already exists'],
  ['坐标不正确', 'Invalid coordinates'],
  ['无法读取地图服务设置', 'Could not load map service settings'],
  ['常用地点不存在', 'Favorite not found'],
  ['地点组不存在', 'Place group not found'],
  ['这张照片没有地点组（没有坐标）', 'This photo has no coordinates or place group'],
  ['照片不属于同一地点组', 'The photos are not in the same place group'],
  ['照片已不在原地点组', 'The photo is no longer in this place group'],
  ['照片的地点已修改，无法撤销', 'The photo’s location changed and this edit can no longer be undone.'],
  ['照片不存在', 'Photo not found'],
  ['照片的地点或拍摄时间已改变', 'The location or capture time of a photo changed'],
  ['地理编码失败', 'Could not look up the location'],
  ['获取失败', 'Could not load places'],
])

function errorMessage(error: unknown) {
  let message = error instanceof Error ? error.message : String(error)
  // 部分旧请求仍把整个 JSON 响应交给 Error。
  if (message.startsWith('{')) {
    try {
      const detail = JSON.parse(message)?.error
      if (typeof detail === 'string') message = detail
    } catch { /* 普通文本 */ }
  }
  return message
}

// 撤掉和撤销只展示已知的本地原因，不拼接原始异常、响应正文或请求地址。
export function placeActionFailure(action: string, error: unknown, en: boolean) {
  const message = errorMessage(error)
  const zh = message === 'Not found' ? '照片不存在' : message
  const detail = errors.get(zh)
  return detail ? action + (en ? ': ' + detail : '：' + zh) : action
}

export function placeFailure(action: '保存失败' | '读取失败' | '读取照片失败' | '查找失败' | '搜索失败' | '获取失败' | '确认失败' | '撤销失败' | '移除失败' | '设置失败', error: unknown) {
  if (action === '撤销失败') return placeActionFailure(ui(action), error, isEnglish.value)
  const message = errorMessage(error)
  if (!isEnglish.value) return `${ui(action)}：${message}`
  const detail = errors.get(message) ?? message.replace(/^请求失败（(\d+)）$/, 'Request failed ($1)')
    .replace(/^(?:地名|名字)不能超过 (\d+) 个字符$/, 'Name must be at most $1 characters')
    .replace(/^搜索内容不能超过 (\d+) 个字符$/, 'Search must be at most $1 characters')
    .replace(/^范围必须在 (\d+) 到 (\d+) 米之间$/, 'Radius must be between $1 and $2 m')
  return `${ui(action)}: ${detail}`
}
