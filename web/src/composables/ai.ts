import { onUnmounted, ref, shallowRef } from 'vue'
import { aiApi, type AiState } from '../utils/aiApi'
import { subscribeAiEvents } from './appEvents'

/** 智能识别的情况：设置、图库、搜索框共用这一份，有变化时重新读取 */
export const aiState = shallowRef<AiState>()
export const aiError = ref('')

let users = 0
let stop: (() => void) | undefined
let timer: number | undefined
let seq = 0

export async function refreshAi(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  const mine = ++seq
  try {
    const next = await aiApi.state()
    if (mine !== seq) return
    aiState.value = next
    aiError.value = ''
  } catch (e) {
    if (mine === seq) aiError.value = (e as Error).message
  }
}

/** 识别进行中通知很密，合并成半秒一次 */
function later() {
  timer ??= window.setTimeout(refreshAi, 500)
}

/** 改动后直接换成接口返回的最新情况。失败时抛出，由调用处显示原因 */
export async function changeAi(work: Promise<AiState>): Promise<void> {
  const next = await work
  seq++
  aiState.value = next
  aiError.value = ''
}

/** 打开看识别情况的页面时马上检测一次服务，平时后端隔几分钟才查。没连上时原因已在状态里，不另外提示 */
export function recheckAi() {
  // 图库页首次挂载也会检查连接，返回值已经包含完整状态。
  clearTimeout(timer)
  timer = undefined
  return changeAi(aiApi.refresh()).catch(() => refreshAi())
}

/** 组件挂载期间跟踪变化 */
export function useAi() {
  if (users++ === 0) {
    stop = subscribeAiEvents(later)
    timer = window.setTimeout(refreshAi, 0)
  }
  onUnmounted(() => {
    if (--users) return
    stop?.()
    clearTimeout(timer)
    timer = undefined
  })
  return { state: aiState, error: aiError }
}
