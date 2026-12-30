/** 关系图的排版，以及图库页里的平滑滚动。 */

/** 三列方块之外还留着的行数。5.5～7.5 行给「智能识别」和它下面的三项 */
const ROWS = 8

/**
 * 按能用的宽和高（px）算出方块的位置。宽了三列拉开，方块只略微变宽；高了行距变大。
 * 字号由样式定，不随这里放大，所以方块的高度只有两档。
 */
export function graphGeometry(width: number, room: number, big: boolean) {
  const scale = big ? 1.45 : 1.15
  const kx = Math.max(0.8, Math.min(scale, width / 806))
  const spare = Math.max(0, width / kx - 806)
  const x = (base: number, grow: number) => Math.round((base + spare * grow) * kx)
  const pitch = Math.min(74 * scale, Math.max(54 * scale, room / ROWS))
  const col = (left: number, w: number, h: number) => ({ x: left, w, h, r: left + w })
  const boxH = Math.round(50 * scale)
  return {
    /** 圆点、锁、小标签这些的放大倍数 */
    mark: big ? 1.35 : 1,
    width: Math.max(width, Math.round(806 * kx)),
    height: Math.round(pitch * ROWS),
    orig: { ...col(x(8, 0), x(158, 0.08), Math.round(69 * scale)), cy: pitch * 3.75 },
    col2: col(x(282, 0.42), x(210, 0.1), boxH),
    col3: col(x(616, 0.92), x(188, 0.08), boxH),
    /** 第几行的中线，可以是半行 */
    row: (n: number) => pitch * n,
  }
}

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
