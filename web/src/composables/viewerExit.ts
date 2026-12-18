import { ref } from 'vue'

/**
 * 退出看图时的定位方式（画廊与相册分别独立设置）：
 * - follow：把最后查看的那张带到视野中央（默认）
 * - stay：回到进入看图前的位置，不移动
 */
export type ViewerExitBehavior = 'follow' | 'stay'

const LEGACY_KEY = 'viewer-exit-behavior'
const GALLERY_KEY = 'viewer-exit-gallery'
const ALBUM_KEY = 'viewer-exit-album'

const isBehavior = (v: unknown): v is ViewerExitBehavior => v === 'follow' || v === 'stay'

// 读取初始值：独立 key > 兼容旧的通用 key > 默认 follow
function readInitial(key: string): ViewerExitBehavior {
  try {
    const saved = localStorage.getItem(key)
    if (isBehavior(saved)) return saved
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (isBehavior(legacy)) return legacy
  } catch { /* 本地存储不可用时忽略 */ }
  return 'follow'
}

// 模块级状态，所有调用方共享
const galleryExitBehavior = ref<ViewerExitBehavior>(readInitial(GALLERY_KEY))
const albumExitBehavior = ref<ViewerExitBehavior>(readInitial(ALBUM_KEY))

function setGalleryExitBehavior(v: ViewerExitBehavior) {
  if (!isBehavior(v)) return
  galleryExitBehavior.value = v
  try { localStorage.setItem(GALLERY_KEY, v) } catch { /* 忽略 */ }
}

function setAlbumExitBehavior(v: ViewerExitBehavior) {
  if (!isBehavior(v)) return
  albumExitBehavior.value = v
  try { localStorage.setItem(ALBUM_KEY, v) } catch { /* 忽略 */ }
}

export function useViewerExit() {
  return {
    galleryExitBehavior,
    setGalleryExitBehavior,
    albumExitBehavior,
    setAlbumExitBehavior,
  }
}
