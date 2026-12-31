import { getToken } from '../../../utils/albumsApi'
import { ui } from '../../../composables/uiText'

export type MissingGroup = 'pending' | 'failed'
/** identity 是查找用的模型，还没有识别结果时为空 */
export type Coverage = {
  total: number; analysed: number; unanalysed: number; failed: number; groups: Record<MissingGroup, number>; identity: string | null
}
export type Results = Coverage & { ids: string[]; key: string | null; capped: boolean }
export type MissingPage = Coverage & { ids: string[]; page: number; pages: number }
const messages = {
  offline: '查找失败，请先启动识别服务再重试', key: '查找失败，识别服务密钥无效', timeout: '查找失败，识别服务响应超时',
  protocol: '查找失败，识别结果无效', image: '读取参考图失败', model: '查找失败，搜图模型不可用或已变更',
  library: '查找失败，图库已更换', storage: '查找失败，无法读写识别结果', cancelled: '查找已停止',
  location_missing: '找不到存放模型的文件夹，请检查移动硬盘是否已连接',
  unavailable: '还没有搜图的识别结果', expired: '当前查询已过期，请重新查找',
  size: '参考图不能超过 16 MB', failed: '查找失败，请重试',
} as const
export type Problem = keyof typeof messages
export const problemText = (code: Problem) => ui(messages[code])

export async function request<T>(path: 'image' | 'preview' | 'query' | 'missing', database: string, body: object, signal: AbortSignal): Promise<T> {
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
