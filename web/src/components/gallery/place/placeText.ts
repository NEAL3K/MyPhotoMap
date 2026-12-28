import { ui, isEnglish } from '../../../composables/uiText'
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
  ['照片已不在原地点组', 'The photo is no longer in this place group'],
  ['照片的地点已修改，无法撤销', 'The photo’s location changed and this edit can no longer be undone.'],
  ['照片不存在', 'Photo not found'],
  ['地理编码失败', 'Could not look up the location'],
  ['获取失败', 'Could not load places'],
])

export function placeFailure(action: '保存失败' | '读取失败' | '读取照片失败' | '查找失败' | '搜索失败' | '获取失败' | '确认失败' | '撤销失败' | '移除失败' | '设置失败', error: unknown) {
  let message = error instanceof Error ? error.message : String(error)
  // 部分旧请求仍把整个 JSON 响应交给 Error。
  if (message.startsWith('{')) {
    try {
      const detail = JSON.parse(message)?.error
      if (typeof detail === 'string') message = detail
    } catch { /* 普通文本 */ }
  }
  if (!isEnglish.value) return `${ui(action)}：${message}`
  const detail = errors.get(message) ?? message.replace(/^请求失败（(\d+)）$/, 'Request failed ($1)')
    .replace(/^(?:地名|名字)不能超过 (\d+) 个字符$/, 'Name must be at most $1 characters')
    .replace(/^搜索内容不能超过 (\d+) 个字符$/, 'Search must be at most $1 characters')
    .replace(/^范围必须在 (\d+) 到 (\d+) 米之间$/, 'Radius must be between $1 and $2 m')
  return `${ui(action)}: ${detail}`
}
