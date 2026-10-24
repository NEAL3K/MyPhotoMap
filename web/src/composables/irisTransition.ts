import { ref } from 'vue'

// 站内切换到画廊时的光圈闭合过渡：模块级状态，所有调用方共享

// 全局闭合光圈遮罩是否显示
const closing = ref(false)

// 等待“闭合完成”的 resolve；没有进行中的过渡时为 null
let pendingResolve: (() => void) | null = null
let closedTimer: ReturnType<typeof setTimeout> | null = null
let releaseTimer: ReturnType<typeof setTimeout> | null = null

// 闭合完成的兜底时长（毫秒）：后台标签页 rAF 被节流时也不会卡住导航
const CLOSE_FALLBACK_MS = 800
// 兜底释放遮罩的时长（毫秒）：万一没有任何地方调用 releaseIris
const RELEASE_FAILSAFE_MS = 2000

// 显示闭合光圈，返回的 Promise 在闭合完成（或兜底超时）后 resolve
export function closeIris(): Promise<void> {
  if (releaseTimer) clearTimeout(releaseTimer)
  closing.value = true
  const p = new Promise<void>((resolve) => {
    pendingResolve = resolve
  })
  closedTimer = setTimeout(notifyClosed, CLOSE_FALLBACK_MS)
  releaseTimer = setTimeout(releaseIris, CLOSE_FALLBACK_MS + RELEASE_FAILSAFE_MS)
  return p
}

// 闭合动画开始时按实际时长重设兜底的余量（毫秒）
const CLOSE_FALLBACK_MARGIN_MS = 400

// 闭合动画开始时调用：按动画时长重设兜底，避免兜底先于动画结束触发、提前切换路由
export function armCloseFallback(durationMs: number) {
  if (!pendingResolve) return
  if (closedTimer) clearTimeout(closedTimer)
  if (releaseTimer) clearTimeout(releaseTimer)
  closedTimer = setTimeout(notifyClosed, durationMs + CLOSE_FALLBACK_MARGIN_MS)
  releaseTimer = setTimeout(releaseIris, durationMs + CLOSE_FALLBACK_MARGIN_MS + RELEASE_FAILSAFE_MS)
}

// 光圈已完全闭合：放行等待中的导航（没有等待则忽略）
export function notifyClosed() {
  if (closedTimer) clearTimeout(closedTimer)
  closedTimer = null
  const r = pendingResolve
  pendingResolve = null
  r?.()
}

// 移除闭合光圈遮罩（可重复调用）
export function releaseIris() {
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = null
  closing.value = false
}

export function useIrisTransition() {
  return { closing }
}
