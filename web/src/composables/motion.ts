import { ref, computed } from 'vue'

export type MotionLevel = 'high' | 'low'

const STORAGE_KEY = 'motion-level'

// 读取初始动效等级：本地存储 > 系统“减少动态效果”偏好 > 默认高
function readInitial(): MotionLevel {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'high' || saved === 'low') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'low'
  } catch { /* 忽略 */ }
  return 'high'
}

// 模块级状态，所有调用方共享
const level = ref<MotionLevel>(readInitial())

// 同步到 <html data-motion="...">，供全局 CSS 与其他组件读取
function reflect() {
  document.documentElement.dataset.motion = level.value
}
reflect()

function setLevel(l: MotionLevel) {
  if (l !== 'high' && l !== 'low') return
  level.value = l
  reflect()
  try { localStorage.setItem(STORAGE_KEY, l) } catch { /* 忽略 */ }
}

export function useMotion() {
  return {
    level,
    isLow: computed(() => level.value === 'low'),
    setLevel,
  }
}

// 应用启动时调用，保证页面挂载前 data-motion 属性已存在
export function initMotion() {
  reflect()
}
