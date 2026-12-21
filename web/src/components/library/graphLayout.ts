/**
 * 关系图「展开卡片」时的布局辅助：把用户正在操作的东西留在视野里，滚动只在必要时发生，并且是平滑的。
 * 约定见 AgentDocs/UI.md「展开内容不能把用户正在操作的东西挤出视野」。
 */

let cancelCurrent: (() => void) | null = null

const reducedMotion = () =>
  document.documentElement.dataset.motion === 'low' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** 找最近的纵向滚动容器（含自己）；找不到返回 null */
export function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if (oy === 'auto' || oy === 'scroll') return n
  }
  return null
}

/**
 * 平滑滚到目标位置。
 * 不用原生 smooth：卡片展开是高度动画，原生滚动在开始时就按当时的内容高度截断，会停在半路；
 * 这里每帧重新按当前最大可滚动距离取值，和高度动画同步。用户滚轮 / 触摸 / 按键介入时立即停止。
 */
export function smoothScrollTo(sc: HTMLElement, target: number, duration = 260) {
  cancelCurrent?.()
  const from = sc.scrollTop
  if (Math.abs(target - from) < 1) return
  if (reducedMotion()) {
    sc.scrollTop = target
    return
  }
  const t0 = performance.now()
  let raf = 0
  const stop = () => {
    cancelAnimationFrame(raf)
    sc.removeEventListener('wheel', stop)
    sc.removeEventListener('touchstart', stop)
    sc.removeEventListener('pointerdown', stop)
    if (cancelCurrent === stop) cancelCurrent = null
  }
  cancelCurrent = stop
  sc.addEventListener('wheel', stop, { passive: true })
  sc.addEventListener('touchstart', stop, { passive: true })
  sc.addEventListener('pointerdown', stop, { passive: true })
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / duration)
    const eased = 1 - Math.pow(1 - p, 3)
    sc.scrollTop = from + (target - from) * eased
    if (p < 1) raf = requestAnimationFrame(step)
    else stop()
  }
  raf = requestAnimationFrame(step)
}
