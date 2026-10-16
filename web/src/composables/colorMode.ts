import { ref, onMounted, watch } from 'vue'
import { useMotion } from './motion'

type Mode = 'light' | 'dark'

const STORAGE_KEY = 'color-mode'

// 读取初始模式：本地存储 > 默认日间
function readInitial(): Mode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch { /* 本地存储不可用时忽略 */ }
  return 'light'
}

// 模块级状态，所有调用方共享
const mode = ref<Mode>(readInitial())

// 主题切换是否被临时禁用（如地图动画期间），所有调用方共享
const locked = ref(false)
function setLocked(v: boolean) {
  locked.value = v
}

function apply(modeVal: Mode) {
  const root = document.documentElement
  if (modeVal === 'dark') root.classList.add('dark')
  else root.classList.remove('dark')
}

// 切换期间给 <html> 加上该类，全局 CSS 会禁用所有过渡，避免大量元素同时做颜色过渡造成卡顿
const SWITCHING_CLASS = 'theme-switching'

function endSwitching() {
  // 等两帧，确保新样式已经绘制后再恢复过渡
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.classList.remove(SWITCHING_CLASS)
    })
  })
}

export interface SetModeOptions {
  origin?: { x: number; y: number }
  animate?: boolean
}

export function setMode(next: Mode, opts: SetModeOptions = {}) {
  const root = document.documentElement
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } }
  const { isLow } = useMotion()

  // 与当前一致时不处理
  if (mode.value === next && root.classList.contains('dark') === (next === 'dark')) return

  const update = () => {
    mode.value = next
    apply(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch { /* 忽略 */ }
  }

  root.classList.add(SWITCHING_CLASS)

  const canAnimate = opts.animate !== false && !isLow.value && typeof doc.startViewTransition === 'function'
  if (!canAnimate) {
    update()
    endSwitching()
    return
  }

  const x = opts.origin?.x ?? window.innerWidth / 2
  const y = opts.origin?.y ?? window.innerHeight / 2
  // 到最远角的距离，作为圆形揭示的最终半径
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

  const transition = doc.startViewTransition!(update)
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 500, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' },
      )
    })
    .catch(() => { /* 过渡被跳过时忽略 */ })
  transition.finished.finally(endSwitching)
}

// 模块加载时立即应用，避免首屏闪烁
apply(mode.value)

// 应用启动时调用，保证页面挂载前 <html> 的 dark 类已就绪
export function initColorMode() {
  apply(mode.value)
}

export function useColorMode() {
  onMounted(() => {
    apply(mode.value)
  })
  // 兼容外部直接写 value 的用法：类名与状态不一致时同步（瞬时）
  watch(mode, (v) => {
    if (document.documentElement.classList.contains('dark') !== (v === 'dark')) apply(v)
  })
  return {
    value: mode,
    locked,
    setLocked,
    setMode,
    toggle: (origin?: { x: number; y: number }) => setMode(mode.value === 'dark' ? 'light' : 'dark', { origin }),
  }
}
