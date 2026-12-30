import { aiState } from '../../composables/ai'
import { ui } from '../../composables/uiText'
import { linkProblem } from '../ai/connection'
import { SEARCH_KINDS, type SearchKind } from './searchBox'

/** 这种搜索现在用不了的原因，能用则为空。读不到状态时不拦，照常去找。识别过的照片关闭以后照样能搜 */
export function blockedReason(kind: SearchKind): string {
  const { ai } = SEARCH_KINDS[kind] as { ai?: 'clip' | 'ocr' }
  const state = aiState.value
  const feature = ai && state?.features.find((f) => f.task === ai)
  if (!feature) return ''
  const found = feature.libraries.some((l) => l.usable)
  // 识别过的字存在本机，没有连接服务时照样能找
  if (ai === 'ocr' && found) return ''
  if (!state!.connected) return linkProblem(state)
  if (found) return ''
  if (!feature.ready) return ui('还没有下载模型')
  return feature.libraries.some((l) => l.enabled) ? ui('还没有识别照片') : ui('未开启')
}
