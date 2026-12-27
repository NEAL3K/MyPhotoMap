const DURATION = 560

const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * 照片被吸进垃圾桶图标（像 Mac 最小化窗口）；back 为倒放，从图标里出来。
 * 画面切成一条条横条：下边先收成图标那么宽，再整体滑进去。调用时就把画面存下来，之后页面换成下一张不受影响
 */
export function genie(img: HTMLImageElement, from: DOMRect, can: HTMLElement, back = false): Promise<void> {
  const box = can.getBoundingClientRect()
  if (!from.width || !from.height || !img.complete || !img.naturalWidth) return Promise.resolve()
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const W = window.innerWidth
  const H = window.innerHeight
  // 高分屏上整屏画布很大，动起来看不出差别，照片宽度最多取 1400 像素
  const k = Math.min(ratio, 1400 / from.width)
  const photo = document.createElement('canvas')
  photo.width = Math.ceil(from.width * k)
  photo.height = Math.ceil(from.height * k)
  photo.getContext('2d')?.drawImage(img, 0, 0, photo.width, photo.height)

  const canvas = document.createElement('canvas')
  canvas.width = W * ratio
  canvas.height = H * ratio
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:1050;pointer-events:none'
  document.body.append(canvas)
  const g = canvas.getContext('2d')
  if (!g) {
    canvas.remove()
    return Promise.resolve()
  }

  const { left, right, top, height } = from
  const mouthX = box.left + box.width / 2
  const mouthY = box.top + box.height / 2
  const reach = Math.max(mouthY - top, 1)
  const rows = Math.min(photo.height, Math.ceil(height))

  return new Promise((resolve) => {
    let start: number | null = null
    const frame = (now: number) => {
      start ??= now
      const u = Math.min(1, (now - start) / DURATION)
      const p = back ? 1 - u : u
      const funnel = ease(p / 0.5)
      const slide = Math.pow(Math.max(0, (p - 0.28) / 0.72), 1.7)
      const h = mix(height, reach, funnel)
      g.setTransform(ratio, 0, 0, ratio, 0, 0)
      g.clearRect(0, 0, W, H)
      for (let i = 0; i < rows; i++) {
        const y = top + (i / rows) * h + slide * reach
        if (funnel > 0.98 && y > mouthY) break
        const s = ease((y - top) / reach) * funnel
        const l = mix(left, mouthX - 6, s)
        g.drawImage(photo, 0, (i / rows) * photo.height, photo.width, photo.height / rows, l, y, mix(right, mouthX + 6, s) - l, h / rows + 0.6)
      }
      if (u < 1) return void requestAnimationFrame(frame)
      canvas.remove()
      if (!back) can.animate([{ scale: 1 }, { scale: 1.22 }, { scale: 1 }], { duration: 200 })
      resolve()
    }
    requestAnimationFrame(frame)
  })
}
