import { ref } from 'vue'

export type NavStyle = 'classic' | 'film' | 'ruler'

const STORAGE_KEY = 'nav-style'

const isNavStyle = (s: unknown): s is NavStyle => s === 'classic' || s === 'film' || s === 'ruler'

// 读取初始导航风格：本地存储 > 默认曝光标尺
function readInitial(): NavStyle {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isNavStyle(saved)) return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'ruler'
}

// 模块级状态，所有调用方共享
const navStyle = ref<NavStyle>(readInitial())

function setNavStyle(s: NavStyle) {
  if (!isNavStyle(s)) return
  navStyle.value = s
  try { localStorage.setItem(STORAGE_KEY, s) } catch { /* 忽略 */ }
}

export function useNavStyle() {
  return { navStyle, setNavStyle }
}
