import type { PhotoMarker } from './clustering'
import type { MarkerItem } from './mapMarkerPool'
import { buildSpots, lightCity } from './nightLights'
import { ringGroup } from './nightRing'

export interface Bubble {
  button: HTMLButtonElement
  item: MarkerItem
}

/**
 * 一组照片共同的地点：依次看地名、城市、国家，取全组相同的最小一级，有照片缺这一级就往上找。
 * 国家也不同时全部列出，张数多的在前；说不准时返回 ''。
 */
export function sharedPlace(photos: PhotoMarker[]): string {
  const paths = photos.map(p => [p.country?.trim() ?? '', lightCity(p), p.locationName?.trim() ?? ''])
  for (let i = 2; i >= 0; i--) {
    // 连同上级一起比，不同城市的同名地点不算同一处
    const same = (path: string[]) => path.every((v, j) => j > i || v === paths[0][j])
    if (paths[0][i] && paths.every(same)) return paths[0][i]
  }
  const countries = new Map<string, number>()
  for (const [country] of paths) if (country) countries.set(country, (countries.get(country) ?? 0) + 1)
  return countries.size > 1 ? [...countries].sort((a, b) => b[1] - a[1]).map(([name]) => name).join(' · ') : ''
}

/** 群组卡片的内容。代表缩略图与夜景光圈同一套选法：成片优先，其次取自不同光点 */
export function bubbleGroup(photos: PhotoMarker[], previous?: PhotoMarker[]) {
  const { count, thumbs } = ringGroup(buildSpots(photos).map(light => ({ light })), previous)
  return { name: sharedPlace(photos), count, thumbs }
}

// 同一张地图只保留一个预览和一组计时器。跨过气泡和浮框之间的空隙时，
// 即使擦过另一个气泡，进入浮框也会取消那次等待。
export function createBubblePreview(actions: {
  enabled: () => boolean
  display: (bubble: Bubble | null) => void
  focusCard: () => void
  zoom: (item: MarkerItem) => boolean
}) {
  const touchOnly = globalThis.matchMedia?.('(pointer: coarse) and (any-hover: none)')
  let current: Bubble | null = null
  let pending: HTMLButtonElement | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let tapped = false
  let restoring = false

  function hold() {
    clearTimeout(timer)
    pending = undefined
  }
  function close() {
    hold()
    if (!current) return
    current.button.setAttribute('aria-expanded', 'false')
    current = null
    tapped = false
    actions.display(null)
  }
  function leave() {
    hold()
    if (current && !tapped) timer = setTimeout(close, 320)
  }
  function focus(button: HTMLButtonElement) {
    restoring = true
    button.focus({ preventScroll: true })
    restoring = false
  }
  function bind(button: HTMLButtonElement, read: () => MarkerItem | null) {
    let pointer = ''
    let down: PointerEvent | undefined
    let ignoreClick = false

    function show(tap = false) {
      hold()
      const item = read()
      if (!item || !actions.enabled()) return
      if (current?.button !== button) {
        close()
        current = { button, item }
        button.setAttribute('aria-expanded', 'true')
        actions.display(current)
      }
      tapped = tap
    }

    button.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'mouse' || touchOnly?.matches || e.buttons || !actions.enabled()) return
      hold()
      if (current?.button === button) { tapped = false; return }
      pending = button
      timer = setTimeout(show, 300)
    })
    button.addEventListener('pointerleave', e => {
      if (e.pointerType === 'mouse' && (pending === button || current?.button === button)) leave()
    })
    button.addEventListener('pointerdown', e => {
      pointer = e.pointerType
      down = e
      ignoreClick = !e.isPrimary
    })
    button.addEventListener('pointermove', e => {
      if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) ignoreClick = true
    })
    button.addEventListener('pointercancel', () => { ignoreClick = true; down = undefined })
    button.addEventListener('pointerup', () => { down = undefined })
    button.addEventListener('click', e => {
      e.stopPropagation()
      const item = read()
      if (!item || !actions.enabled() || (e.detail && ignoreClick)) return
      // 触屏只消费最终的 click，pointerup 不再执行第二遍。
      const touch = !!e.detail && (pointer === 'touch' || pointer === 'pen' || touchOnly?.matches)
      if (touch) ignoreClick = true // 同一轮触摸产生的兼容点击只能消费一次
      if (touch && (!tapped || current?.button !== button)) return show(true)
      if (!touch && e.detail > 1) return
      if (actions.zoom(item)) close()
      else show(touch)
    })
    button.addEventListener('focus', () => {
      if (!restoring && !down && button.matches(':focus-visible')) show()
    })
    button.addEventListener('keydown', e => {
      if (e.key === 'Escape') close()
      if (e.key !== 'Tab' || e.shiftKey || !actions.enabled()) return
      e.preventDefault()
      show()
      actions.focusCard()
    })
    return () => {
      ignoreClick = true
      down = undefined
      if (current?.button === button) close()
      else if (pending === button) leave()
    }
  }

  return { bind, hold, leave, close, focus }
}
