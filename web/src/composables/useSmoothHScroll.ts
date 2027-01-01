import { onUnmounted, type Ref } from 'vue'

// 横向滚动条的平滑滚动（带惯性，帧率无关）：
// 滚轮与「切换后居中」共用一个目标位置，逐帧按 1 - exp(-dt * 12) 向它靠近。
// 相册的 FilmReel 与画廊查看器的两条胶片条共用这一套手感。
//
// 用法：把 onWheel 绑到 @wheel（不能是 passive），onScroll 绑到 @scroll.passive，
// 再把 cancel 绑到 @pointerdown.passive / @touchstart.passive，按下就立即停止补间。
export function useSmoothHScroll(elRef: Ref<HTMLElement | null>, onStep?: () => void) {
  let target = 0
  let raf = 0
  let animating = false
  let lastTs = 0

  const isLow = () => document.documentElement.dataset.motion === 'low'

  function maxScroll() {
    const el = elRef.value
    return el ? Math.max(0, el.scrollWidth - el.clientWidth) : 0
  }

  // 停掉补间，目标位置回到当前位置
  function cancel() {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    animating = false
    lastTs = 0
    if (elRef.value) target = elRef.value.scrollLeft
  }

  function step(ts: number) {
    const el = elRef.value
    raf = 0
    if (!el) {
      animating = false
      lastTs = 0
      return
    }
    const d = target - el.scrollLeft
    if (Math.abs(d) < 0.6) {
      el.scrollLeft = target
      onStep?.()
      animating = false
      lastTs = 0
      return
    }
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 1 / 60
    lastTs = ts
    const ease = 1 - Math.exp(-dt * 12)
    el.scrollLeft += d * ease
    onStep?.()
    raf = requestAnimationFrame(step)
  }

  // 滚到横向位置 x（自动夹在可滚范围内）；smooth 为 false 或低动效模式时直接跳到位
  function scrollToX(x: number, smooth: boolean, limit = maxScroll()) {
    const el = elRef.value
    if (!el) return
    target = Math.min(limit, Math.max(0, x))
    if (!smooth || isLow()) {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      animating = false
      lastTs = 0
      el.scrollLeft = target
      onStep?.()
      return
    }
    // 立即标记 animating，同一帧内连续滚轮就能基于 target 累加而不会丢事件
    animating = true
    if (!raf) {
      lastTs = 0
      raf = requestAnimationFrame(step)
    }
  }

  // 竖向滚轮转成横向滚动；横向为主的手势（触控板左右滑）先停掉补间动画，再交给浏览器原生滚动
  function onWheel(e: WheelEvent) {
    const el = elRef.value
    if (!el) return
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
      if (animating && Math.abs(e.deltaX) > 0) cancel()
      return
    }
    e.preventDefault()
    // deltaMode：0 像素，1 行，2 页
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
    const base = animating ? target : el.scrollLeft
    scrollToX(base + e.deltaY * unit * 1.25, true)
  }

  // 原生滚动（触控板、拖滚动条）时同步目标，后续滚轮从当前位置接着滚
  function onScroll() {
    if (!animating && elRef.value) target = elRef.value.scrollLeft
  }

  onUnmounted(() => {
    if (raf) cancelAnimationFrame(raf)
  })

  return { onWheel, onScroll, cancel, scrollToX }
}
