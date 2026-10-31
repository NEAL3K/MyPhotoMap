import { ref } from 'vue'

export type NavStyle = 'classic' | 'film'

const STORAGE_KEY = 'nav-style'

// 读取初始导航风格：本地存储 > 默认胶片条
function readInitial(): NavStyle {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'classic' || saved === 'film') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'film'
}

// 模块级状态，所有调用方共享
const navStyle = ref<NavStyle>(readInitial())

function setNavStyle(s: NavStyle) {
  if (s !== 'classic' && s !== 'film') return
  navStyle.value = s
  try { localStorage.setItem(STORAGE_KEY, s) } catch { /* 忽略 */ }
}

export function useNavStyle() {
  return { navStyle, setNavStyle }
}
