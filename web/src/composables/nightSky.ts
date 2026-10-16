import { ref } from 'vue'

export type NightSky = 'nebula' | 'milkyway'

const STORAGE_KEY = 'night-sky'

// 读取初始夜空背景：本地存储 > 默认星云
function readInitial(): NightSky {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'nebula' || saved === 'milkyway') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'nebula'
}

// 模块级状态，所有调用方共享
const sky = ref<NightSky>(readInitial())

// 同步到 <html data-night-sky="...">，供画廊样式读取
function reflect() {
  document.documentElement.dataset.nightSky = sky.value
}
reflect()

function setSky(s: NightSky) {
  if (s !== 'nebula' && s !== 'milkyway') return
  sky.value = s
  reflect()
  try { localStorage.setItem(STORAGE_KEY, s) } catch { /* 忽略 */ }
}

export function useNightSky() {
  return { sky, setSky }
}

// 应用启动时调用，保证页面挂载前 data-night-sky 属性已存在
export function initNightSky() {
  reflect()
}
