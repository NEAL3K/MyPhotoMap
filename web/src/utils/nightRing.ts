import type { PhotoMarker } from './clustering'
import type { NightLight } from './nightLights'
import { takenMs } from './localDay'

export const RING_RADIUS = 48
export type Pixel = { x: number; y: number }
export type Hit = Pixel & { light: NightLight; spot: boolean }

// 只有鼠标点灯的这一次飞行可以触发展开。中断或落地后，普通 moveend 不再触发。
export function createRingReveal(
  setScale: (scale: number) => void,
  frames: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame' | 'performance'> = window,
) {
  const duration = 280
  let pending = false
  let deadline: ReturnType<typeof setTimeout>
  let frame: number | undefined
  function cancel() {
    pending = false
    if (frame === undefined) return
    clearTimeout(deadline)
    frames.cancelAnimationFrame(frame)
    frame = undefined
    setScale(1)
  }
  function land() {
    if (!pending) return
    pending = false
    const start = frames.performance.now()
    function tick(now: number) {
      const t = Math.max(0, now - start) / duration
      if (t >= 1) return cancel()
      setScale(1 - (1 - t) ** 3)
      frame = frames.requestAnimationFrame(tick)
    }
    // 内置浏览器空闲时可能一秒才给一帧，卡片不应跟着等下一帧。
    deadline = setTimeout(cancel, duration)
    tick(start)
  }
  return { get pending() { return pending }, arm() { pending = true }, cancel, land }
}

// 只改变亮点的可见性，完整选区始终按 RING_RADIUS 计算。
export function spotLit(center: Pixel, hit: Pixel, scale: number) {
  return scale === 1 || (hit.x - center.x) ** 2 + (hit.y - center.y) ** 2 <= (RING_RADIUS * scale) ** 2
}

// 地图不动时只要查询相邻九格。按光点中心判定，边界算在圈内。
export function indexSpots(hits: Hit[]) {
  const bins = new Map<string, Hit[]>()
  const cell = (n: number) => Math.floor(n / RING_RADIUS)
  for (const h of hits) {
    const key = cell(h.x) + ',' + cell(h.y)
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key)!.push(h)
  }
  return ({ x, y }: Pixel) => {
    const selected: Hit[] = []
    const cx = cell(x), cy = cell(y)
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        for (const h of bins.get(i + ',' + j) ?? []) {
          if ((h.x - x) ** 2 + (h.y - y) ** 2 <= RING_RADIUS ** 2) selected.push(h)
        }
      }
    }
    return selected
  }
}

export function ringGroup(hits: Pick<Hit, 'light'>[], previous: PhotoMarker[] = []) {
  const unique = new Map<string, PhotoMarker>()
  const names = new Map<string, number>()
  const covers: PhotoMarker[] = []
  const capacity = 4
  let finals = 0
  for (const { light } of hits) {
    for (const p of light.photos) {
      if (unique.has(p.id)) continue
      unique.set(p.id, p)
      if (p.isFinal === 1 && finals < capacity) finals++
      const place = p.locationName?.trim()
      if (place) names.set(place, (names.get(place) ?? 0) + 1)
    }
    if (light.photos.length) covers.push(light.photos[0])
  }
  let name = '', most = 0
  for (const [place, n] of names) {
    if (n > most || (n === most && place < name)) { name = place; most = n }
  }
  const photos = [...unique.values()]
  // 成片占前面的格位。尽量保留原图和格位，其次从不同光点取图。
  const size = Math.min(capacity, photos.length)
  const thumbs = Array.from({ length: size }, (_, i) => {
    const p = unique.get(previous[i]?.id)
    return p && (p.isFinal === 1) === (i < finals) ? p : undefined
  })
  const used = new Set<string>()
  for (const p of thumbs) if (p) used.add(p.id)
  let remaining = size - used.size
  for (const list of [previous, covers, photos]) {
    for (const candidate of list) {
      if (!remaining) break
      const p = unique.get(candidate.id)
      if (!p || used.has(p.id)) continue
      const slot = thumbs.indexOf(undefined, p.isFinal === 1 ? 0 : finals)
      if (slot < 0) continue
      thumbs[slot] = p
      used.add(p.id)
      remaining--
    }
  }
  return { name, photos, count: photos.length, thumbs: thumbs as PhotoMarker[] }
}

export function chronological(photos: PhotoMarker[]) {
  return photos.map(p => ({ p, t: takenMs(p) ?? Infinity }))
    .sort((a, b) => a.t - b.t || a.p.id.localeCompare(b.p.id)).map(entry => entry.p)
}

// 用键盘从位置光点打开大图时记下它的按钮，退出后还原焦点。看图时改窗口大小等会移除按钮，改为回到地图。
// 每次成功打开都重新记，鼠标和触屏传空，不会留下上一次的按钮。
export function createSpotFocus(
  free: () => boolean, // 焦点没有被别的控件或对话框占用
  canvas: () => HTMLElement | undefined, // 仍在夜景时的当前地图
) {
  let spot: HTMLElement | undefined
  return {
    opened(button?: HTMLElement) { spot = button },
    closed() {
      const button = spot
      spot = undefined
      if (!button || !free()) return
      const target = button.isConnected ? button : canvas()
      target?.focus({ preventScroll: true })
    },
  }
}

// 优先上下，再尝试左右。四边都不够时在空间最大的一侧等比缩小。
export function ringCardPosition({ x, y }: Pixel, width: number, height: number, nav: number) {
  const w = 292, h = 218
  const margin = 6, gap = RING_RADIUS + 8
  const top = nav + margin
  const available = [
    [width - 2 * margin, y - gap - top],
    [width - 2 * margin, height - margin - y - gap],
    [x - gap - margin, height - top - margin],
    [width - margin - x - gap, height - top - margin],
  ]
  const scales = available.map(([a, b]) => Math.min(1, a / w, b / h))
  const scale = Math.max(0, ...scales)
  const side = scales.indexOf(scale)
  const cw = w * scale, ch = h * scale
  const left = side === 2 ? x - gap - cw : side === 3 ? x + gap : x - cw / 2
  const above = side === 0 ? y - gap - ch : side === 1 ? y + gap : y - ch / 2
  return {
    x: Math.max(margin, Math.min(width - margin - cw, left)),
    y: Math.max(top, Math.min(height - margin - ch, above)),
    width: w, height: h, scale,
  }
}

// Mapbox 在拖动结束后可能继续用 mouseup 启动惯性动画，直到 moveend 才能恢复卡片。
export type RingMotion = 'idle' | 'drag' | 'hidden'
export function ringMotion(previous: RingMotion, event: string | undefined, touch: boolean, wheel: boolean): RingMotion {
  if (!touch && (event === 'mousemove' || (event === 'mouseup' && previous === 'drag'))) return 'drag'
  if (event === 'wheel' || wheel) return 'idle'
  return 'hidden'
}

export function ringPresentation(motion: RingMotion, near: boolean, dragged = false) {
  return {
    showRing: near && motion !== 'hidden',
    showCard: near && motion === 'idle',
    canClick: motion === 'idle' && !dragged,
  }
}
