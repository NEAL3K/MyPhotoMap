import { ref } from 'vue'

/** 画廊侧栏按哪个范围算：day = 正在看的那一天（默认），month = 整个月 */
export type SidebarRange = 'day' | 'month'

const STORAGE_KEY = 'gallery-sidebar-range'

const isRange = (v: unknown): v is SidebarRange => v === 'day' || v === 'month'

function readInitial(): SidebarRange {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isRange(saved)) return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'day'
}

// 模块级状态，所有调用方共享
const sidebarRange = ref<SidebarRange>(readInitial())

function setSidebarRange(v: SidebarRange) {
  if (!isRange(v)) return
  sidebarRange.value = v
  try { localStorage.setItem(STORAGE_KEY, v) } catch { /* 忽略 */ }
}

export function useSidebarRange() {
  return { sidebarRange, setSidebarRange }
}
