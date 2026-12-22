import { ref, readonly } from 'vue'
import { useMotion } from './motion'
import {
  DAY_NIGHT_STORAGE_KEY, modeAt, msUntilNextSwitch, parseSetting,
  type DayNightSetting, type Mode,
} from '../utils/dayNight'

// 读取保存的选项；没保存过就是「自动」
function readSetting(): DayNightSetting {
  try {
    return parseSetting(localStorage.getItem(DAY_NIGHT_STORAGE_KEY))
  } catch { /* 本地存储不可用时忽略 */ }
  return 'auto'
}

// 模块级状态，所有调用方共享。
// setting 是外观里选的选项；mode 是当前实际的日间 / 夜间，全应用只读这一个
// （样式读它写在 <html> 上的 dark 类）
const setting = ref<DayNightSetting>(readSetting())
const mode = ref<Mode>(modeAt(setting.value, new Date()))

// 主题切换是否被临时禁用（如地图动画期间），所有调用方共享
const locked = ref(false)
function setLocked(v: boolean) {
  locked.value = v
  // 补上锁定期间错过的自动切换
  if (!v) syncAuto()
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
  switchTo(modeAt(next, new Date()), opts, () => { setting.value = next })
  syncAuto()
}

let timer: ReturnType<typeof setTimeout> | undefined
// 电脑睡眠时定时器会跟着停走，改系统时间、时区也不会通知页面，所以最长隔这么久重算一次
const RECHECK_MS = 30_000

// 「自动」下按现在的时间换色，并排好下一次检查；固定日间 / 夜间时不做事
function syncAuto() {
  clearTimeout(timer)
  if (setting.value !== 'auto') return
  const now = new Date()
  // 到点自动换色不做圆形揭示动画
  if (!locked.value) switchTo(modeAt('auto', now), { animate: false })
  timer = setTimeout(syncAuto, Math.min(msUntilNextSwitch(now), RECHECK_MS))
}

// 模块加载时立即应用，避免首屏闪烁
apply(mode.value)

// 应用启动时调用：保证页面挂载前 <html> 的 dark 类已就绪，并开始按时间自动切换
export function initColorMode() {
  apply(mode.value)
  // 睡眠唤醒、切回标签页时马上重算，不等定时器
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncAuto()
  })
  window.addEventListener('focus', syncAuto)
  syncAuto()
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
