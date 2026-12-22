import { ref, readonly } from 'vue'
import { useMotion } from './motion'
import {
  DAY_NIGHT_STORAGE_KEY, SYSTEM_DARK_QUERY, parseSetting, resolveDayNight,
  type DayNightSetting, type Mode,
} from '../utils/dayNight'

// 读取保存的选项；没保存过就是「跟随系统」
function readSetting(): DayNightSetting {
  try {
    return parseSetting(localStorage.getItem(DAY_NIGHT_STORAGE_KEY))
  } catch { /* 本地存储不可用时忽略 */ }
  return 'system'
}

// 系统深浅色的查询对象；读不到时为 null，按日间处理
function querySystem(): MediaQueryList | null {
  try {
    return window.matchMedia(SYSTEM_DARK_QUERY)
  } catch {
    return null
  }
}
const systemQuery = querySystem()

function modeFor(next: DayNightSetting): Mode {
  return resolveDayNight(next, systemQuery?.matches ?? false)
}

// 模块级状态，所有调用方共享。
// setting 是外观里选的选项；mode 是当前实际的日间 / 夜间，全应用只读这一个
// （样式读它写在 <html> 上的 dark 类）
const setting = ref<DayNightSetting>(readSetting())
const mode = ref<Mode>(modeFor(setting.value))

// 主题切换是否被临时禁用（如地图动画期间），所有调用方共享
const locked = ref(false)
function setLocked(v: boolean) {
  locked.value = v
  // 补上锁定期间错过的系统切换
  if (!v) syncSystem()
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

export interface SwitchOptions {
  origin?: { x: number; y: number }
  animate?: boolean
}

// 把页面换到 next；commit 是要和换色放在同一帧里的其他状态变化
function switchTo(next: Mode, opts: SwitchOptions, commit?: () => void) {
  const root = document.documentElement
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } }
  const { isLow } = useMotion()

  // 与当前一致时不用换色
  if (mode.value === next && root.classList.contains('dark') === (next === 'dark')) {
    commit?.()
    return
  }

  const update = () => {
    commit?.()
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

// 用户在外观里选择
export function setDayNight(next: DayNightSetting, opts: SwitchOptions = {}) {
  try { localStorage.setItem(DAY_NIGHT_STORAGE_KEY, next) } catch { /* 忽略 */ }
  switchTo(modeFor(next), opts, () => { setting.value = next })
}

// 「跟随系统」下按系统现在的深浅色换色；固定日间 / 夜间时不做事。
// 系统换色不是在页面里点出来的，不做圆形揭示动画
function syncSystem() {
  if (setting.value !== 'system' || locked.value) return
  switchTo(modeFor('system'), { animate: false })
}

// 模块加载时立即应用，避免首屏闪烁
apply(mode.value)

// 应用启动时调用：保证页面挂载前 <html> 的 dark 类已就绪，并开始跟随系统的变化
export function initColorMode() {
  apply(mode.value)
  systemQuery?.addEventListener('change', syncSystem)
}

export function useColorMode() {
  return {
    value: readonly(mode),
    setting: readonly(setting),
    locked,
    setLocked,
    setDayNight,
  }
}
