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

/** 从哪一张开始翻看：点了某张就从它开始，否则接着上次看的那张，不在组里时从第一张开始 */
export function startPhoto(photos: PhotoMarker[], picked?: string, lastViewed?: string | null): string {
  return picked ?? photos.find(p => p.id === lastViewed)?.id ?? photos[0].id
}

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

// 是否在两个框之间：一个方向取空隙，另一个方向取重叠的部分。留 1 像素容差，抵消取整。
function between(p: Point, a: Box, b: Box) {
  const within = (v: number, x: number, y: number) => v >= Math.min(x, y) - 1 && v <= Math.max(x, y) + 1
  return within(p.clientX, Math.max(a.left, b.left), Math.min(a.right, b.right))
    && within(p.clientY, Math.max(a.top, b.top), Math.min(a.bottom, b.bottom))
}

// 同一张地图只保留一个预览。鼠标在气泡、浮框或两者之间的空隙里时显示，离开就收起，不用计时器。
export function createBubblePreview(actions: {
  enabled: () => boolean
  display: (bubble: Bubble | null) => void
  focusCard: () => void
  card: () => Pick<HTMLElement, 'contains' | 'getBoundingClientRect'> | undefined
  elementAt: (x: number, y: number) => Element | null
  zoom: (item: MarkerItem) => boolean
}) {
  const touchOnly = globalThis.matchMedia?.('(pointer: coarse) and (any-hover: none)')
  let current: Bubble | null = null
  let hovering = false // 由鼠标悬停打开。键盘和触屏打开的不随鼠标移动收起
  let waiting: { button: HTMLButtonElement; show: () => void } | undefined // 空隙里压着的另一个气泡
  let mouse: Point & { buttons: number } | undefined // 鼠标最后的真实位置。离开窗口、改用键盘或触屏后清空
  const hovers = new WeakMap<Element, () => void>()
  let tapped = false
  let restoring = false

  function close() {
    waiting = undefined
    if (!current) return
    current.button.setAttribute('aria-expanded', 'false')
    current = null
    hovering = false
    tapped = false
    actions.display(null)
  }
  function inside(e: PointerEvent) {
    if (!current) return false
    const target = e.target as Node | null
    const { button } = current, card = actions.card()
    if (button.contains(target) || card?.contains(target)) return true
    if (!card) return false
    // 张数徽章伸出气泡，从徽章出去也算
    const box = card.getBoundingClientRect()
    return [button, ...button.children].some(el => between(e, el.getBoundingClientRect(), box))
  }
  function remember(e: PointerEvent | WheelEvent) {
    mouse = 'pointerType' in e && e.pointerType !== 'mouse' ? undefined
      : { clientX: e.clientX, clientY: e.clientY, buttons: e.buttons }
  }
  function forget() { mouse = undefined }
  // 镜头移动时不显示预览，气泡移到静止的鼠标下面也收不到新的进入事件，所以停稳、排好标记后补判一次。
  function settle() {
    if (current || !mouse || mouse.buttons || touchOnly?.matches) return
    const button = actions.elementAt(mouse.clientX, mouse.clientY)?.closest('button')
    if (button) hovers.get(button)?.()
  }
  // 整页的 pointerover 和 pointermove 都走这里，先于气泡自己的 pointerenter
  function track(e: PointerEvent) {
    // 页面变化也会让浏览器补发 pointerover，不能当成鼠标动过
    if (e.type !== 'pointerover') remember(e)
    if (!hovering || e.pointerType !== 'mouse' || inside(e)) return
    const next = waiting
    close()
    if (!e.buttons) next?.show()
  }
  // 整页的 pointerout：没有下一个元素，说明鼠标离开了窗口
  function exit(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.relatedTarget) return
    forget()
    if (hovering) close()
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

    function show(hover = false, tap = false) {
      waiting = undefined
      const item = read()
      if (!item || !actions.enabled()) return
      if (current?.button !== button) {
        close()
        current = { button, item }
        button.setAttribute('aria-expanded', 'true')
        actions.display(current)
      }
      hovering = hover
      tapped = tap
    }

    hovers.set(button, () => show(true))
    button.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'mouse' || touchOnly?.matches || e.buttons || !actions.enabled()) return
      // 空隙里压着另一个气泡时，去浮框的路上不换组
      if (hovering && current?.button !== button && inside(e)) waiting = { button, show: () => show(true) }
      else show(true)
    })
    button.addEventListener('pointerleave', () => { if (waiting?.button === button) waiting = undefined })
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
      if (touch && (!tapped || current?.button !== button)) return show(false, true)
      if (!touch && e.detail > 1) return
      if (actions.zoom(item)) close()
      else show(!touch && !!e.detail, touch)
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
      else if (waiting?.button === button) waiting = undefined
    }
  }

  return { bind, track, exit, remember, forget, settle, close, focus }
}
