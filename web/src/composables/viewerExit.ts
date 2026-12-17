import { ref } from 'vue'

/**
 * 退出看图时的定位方式（画廊与相册通用）：
 * - follow：把最后查看的那张带到视野中央（默认）
 * - stay：回到进入看图前的位置，不移动
 */
export type ViewerExitBehavior = 'follow' | 'stay'

const STORAGE_KEY = 'viewer-exit-behavior'

const isBehavior = (v: unknown): v is ViewerExitBehavior => v === 'follow' || v === 'stay'

function readInitial(): ViewerExitBehavior {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isBehavior(saved)) return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'follow'
}

// 模块级状态，所有调用方共享
const exitBehavior = ref<ViewerExitBehavior>(readInitial())

function setExitBehavior(v: ViewerExitBehavior) {
  if (!isBehavior(v)) return
  exitBehavior.value = v
  try { localStorage.setItem(STORAGE_KEY, v) } catch { /* 忽略 */ }
}

export function useViewerExit() {
  return { exitBehavior, setExitBehavior }
}
