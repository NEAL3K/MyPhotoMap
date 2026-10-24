import { ref } from 'vue'

export type GalleryIntro = 'iris' | 'focus'

const STORAGE_KEY = 'gallery-intro'

// 读取初始进场动画：本地存储 > 默认光圈
function readInitial(): GalleryIntro {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'iris' || saved === 'focus') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'iris'
}

// 模块级状态，所有调用方共享
const intro = ref<GalleryIntro>(readInitial())

function setIntro(v: GalleryIntro) {
  if (v !== 'iris' && v !== 'focus') return
  intro.value = v
  try { localStorage.setItem(STORAGE_KEY, v) } catch { /* 忽略 */ }
}

export function useGalleryIntro() {
  return { intro, setIntro }
}
