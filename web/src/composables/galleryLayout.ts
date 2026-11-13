import { ref } from 'vue'

// 瀑布流：分列排布；横向排列：等高行，按时间从左到右排满整行
export type GalleryLayout = 'masonry' | 'justified'

const STORAGE_KEY = 'gallery-layout'

const isGalleryLayout = (s: unknown): s is GalleryLayout => s === 'masonry' || s === 'justified'

// 读取初始画廊布局：本地存储 > 默认瀑布流
function readInitial(): GalleryLayout {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isGalleryLayout(saved)) return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'masonry'
}

// 模块级状态，所有调用方共享
const galleryLayout = ref<GalleryLayout>(readInitial())

function setGalleryLayout(s: GalleryLayout) {
  if (!isGalleryLayout(s)) return
  galleryLayout.value = s
  try { localStorage.setItem(STORAGE_KEY, s) } catch { /* 忽略 */ }
}

export function useGalleryLayout() {
  return { galleryLayout, setGalleryLayout }
}
