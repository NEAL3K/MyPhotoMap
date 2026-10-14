import { ref, onMounted, watch } from 'vue'
import { useMotion } from './motion'

type Mode = 'light' | 'dark'

const mode = ref<Mode>('light')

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

export function useColorMode() {
  onMounted(() => {
    // 不读取本地存储或系统偏好，由调用方（如 ThemeToggleButton）决定初始模式
    apply(mode.value)
  })
  // 兼容外部直接写 value 的用法：类名与状态不一致时同步（瞬时）
  watch(mode, (v) => {
    if (document.documentElement.classList.contains('dark') !== (v === 'dark')) apply(v)
  })
  return {
    value: mode,
    setMode,
    toggle: (origin?: { x: number; y: number }) => setMode(mode.value === 'dark' ? 'light' : 'dark', { origin }),
  }
}
