import { onMounted, onUnmounted, shallowRef } from 'vue'
import { ui } from '../../composables/uiText'
import { aiApi, type AiState } from '../../utils/aiApi'
import { SEARCH_KINDS, type SearchKind } from './searchBox'

/** 上次读到的状态。读的是本机记下的设置和进度，不会去连识别服务 */
const state = shallowRef<AiState>()

/** 这种搜索现在用不了的原因，能用则为空。读不到状态时不拦，照常去找 */
export function blockedReason(kind: SearchKind): string {
  const { ai } = SEARCH_KINDS[kind] as { ai?: 'clip' | 'ocr' }
  const task = ai && state.value?.tasks.find((t) => t.task === ai)
  if (!task) return ''
  // 识别过的字存在本机，关闭以后、没有连接服务时照样能找
  if (ai === 'ocr') return task.mode === 'off' && !task.activeCoverage.analysed ? ui('未开启') : ''
  if (!state.value!.configured || task.error === 'offline') return ui('没有连接 MyPhotoMap AI')
  return task.mode === 'off' ? ui('未开启') : ''
}

/** 由下拉栏负责更新状态 */
export function useSearchAi() {
  let timer: number | undefined
  async function refresh() {
    clearTimeout(timer)
    try { state.value = await aiApi.status() } catch { /* 沿用上次的状态 */ }
  }
  // 分析进行中每秒都有通知，合并成一次
  function later() {
    clearTimeout(timer)
    timer = window.setTimeout(refresh, 500)
  }
  onMounted(() => {
    void refresh()
    window.addEventListener('mpm-ai-changed', later)
  })
  onUnmounted(() => {
    clearTimeout(timer)
    window.removeEventListener('mpm-ai-changed', later)
  })
  return refresh
}
