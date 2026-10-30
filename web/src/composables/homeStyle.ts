import { computed, ref } from 'vue'

export type HomeStyle = 'camera' | 'portfolio'

const STORAGE_KEY = 'home-style'

// 读取初始首页风格：本地存储 > 默认相机
function readInitial(): HomeStyle {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'camera' || saved === 'portfolio') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'camera'
}

// 模块级状态，所有调用方共享
const style = ref<HomeStyle>(readInitial())

// 当前风格对应的首页路径
const homePath = computed(() => (style.value === 'portfolio' ? '/portfolio' : '/home2'))

function setStyle(s: HomeStyle) {
  if (s !== 'camera' && s !== 'portfolio') return
  style.value = s
  try { localStorage.setItem(STORAGE_KEY, s) } catch { /* 忽略 */ }
}

export function useHomeStyle() {
  return { style, setStyle, homePath }
}
