import { getToken } from '../../../utils/albumsApi'
import { ui } from '../../../composables/uiText'

export type MissingGroup = 'pending' | 'outside' | 'failedInside' | 'failedOutside'
export type Coverage = {
  total: number; analysed: number; unanalysed: number; failed: number; groups: Record<MissingGroup, number>
  fillable: number; pageSize: number; identity: string | null; enabled: boolean
}
export type Results = Coverage & { ids: string[]; key: string | null; capped: boolean }
export type MissingPage = Coverage & { ids: string[]; page: number; pages: number }
const messages = {
  offline: '查找失败，请先启动识别服务再重试', key: '查找失败，识别服务密钥无效', timeout: '查找失败，识别服务响应超时',
  protocol: '查找失败，识别结果无效', image: '读取参考图失败', model: '查找失败，搜图模型不可用或已变更',
  library: '查找失败，图库已更换', storage: '查找失败，无法读写分析结果', cancelled: '查找已停止',
  unavailable: '尚未设置搜图模型', reference: '参考照片尚未分析', expired: '当前查询已过期，请重新查找',
  size: '参考图不能超过 16 MB', failed: '查找失败，请重试', disabled: '搜图分析已关闭',
  scope: '参考照片不在分析范围内。本次查找不保存分析结果。', paused: '搜图分析已暂停',
} as const
export type Problem = keyof typeof messages
export const problemText = (code: Problem) => ui(messages[code])

export async function request<T>(path: 'image' | 'preview' | 'query' | 'fill' | 'missing', database: string, body: object, signal: AbortSignal): Promise<T> {
  const file = body instanceof File
  for (let attempt = 0; ; attempt++) {
    const token = await getToken(attempt > 0)
    const res = await fetch('/api/ai/find/' + path, {
      method: 'POST', signal,
      headers: { 'X-PhotoMap-Token': token, 'X-PhotoMap-Database': database,
        'Content-Type': file ? 'application/octet-stream' : 'application/json' },
      body: file ? body : JSON.stringify(body),
    })
    if (res.status === 401 && !attempt) continue
    if (res.status === 413 && file) throw 'size'
    if (!res.ok) throw (await res.json()).code
    return res.json()
  }
}
export const problem = (e: unknown): Problem =>
  typeof e === 'string' && Object.prototype.hasOwnProperty.call(messages, e) ? e as Problem : 'failed'
