import { onMounted, onUnmounted, ref, watch } from 'vue'

// 只记主动选择。临时显示胶片、人物或文字时不改偏好。
function preference(key: string) {
  const value = ref(false)
  try { value.value = localStorage.getItem(key) === '1' } catch { /* 默认收起 */ }
  function set(on: boolean) {
    value.value = on
    try { localStorage.setItem(key, on ? '1' : '0') } catch { /* 本次打开仍生效 */ }
  }
  return { value, set }
}

const { value: pinned, set: setPinned } = preference('viewer-pin-bottom')
const { value: savedInfo, set: setInfo } = preference('viewer-info')
export function useFullView() {
  return { pinned, setPinned, savedInfo, setInfo }
}

/** Esc 一次只退一层，按这个顺序；都没有时关闭大图 */
const LAYERS = ['menu', 'shortcuts', 'text', 'zoom'] as const
type ViewerLayer = (typeof LAYERS)[number]
export function escapeLayer(open: Record<ViewerLayer, boolean>): ViewerLayer | 'close' {
  return LAYERS.find((layer) => open[layer]) ?? 'close'
}

const NEAR = 70
const STILL_MS = 2000
const RETRY_MS = 400

/** 底栏滑进滑出的规则。只量实际显示的行，包括相册自带的胶片条。 */
export function createEdgeTools(o: {
  height: () => number
  barHeight: () => number
  hold: () => boolean
}) {
  const shown = ref(false)
  const still = ref(true)
  let idle = false
  let distance = Infinity
  let keepUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stillTimer: ReturnType<typeof setTimeout> | undefined

  const far = () => Math.max(NEAR + 8, o.barHeight() + 12)
  function hide() {
    clearTimeout(timer)
    if (o.hold() || Date.now() < keepUntil) {
      timer = setTimeout(hide, Math.max(RETRY_MS, keepUntil - Date.now()))
      return
    }
    idle = distance < far()
    shown.value = false
  }

  function show() {
    shown.value = true
    clearTimeout(timer)
    timer = setTimeout(hide, STILL_MS)
  }

  /** 从菜单切换范围时，鼠标还停在刚消失的选项上，留出看清新胶片的时间。 */
  function keep() {
    keepUntil = Date.now() + STILL_MS
    show()
  }

  function move(y: number, dragging = false) {
    distance = o.height() - y
    still.value = false
    clearTimeout(stillTimer)
    stillTimer = setTimeout(() => { still.value = true }, STILL_MS)
    if (!dragging && distance < (shown.value || idle ? far() : NEAR)) show()
    else {
      idle = false
      if (shown.value) hide()
    }
  }

  function out() {
    distance = Infinity
    idle = false
    if (shown.value) hide()
  }

  function stop() {
    clearTimeout(timer)
    clearTimeout(stillTimer)
    idle = shown.value = false
    still.value = true
    keepUntil = 0
    distance = Infinity
  }

  return { shown, still, show, keep, move, out, stop }
}

export function useFullTools(o: {
  open: () => boolean
  bar: () => HTMLElement | null
  dragging: () => boolean
  hold: () => boolean
}) {
  let focused = false
  let tabbing = false
  let pressing = false
  const tools = createEdgeTools({
    height: () => window.innerHeight,
    barHeight: () => o.bar()?.offsetHeight ?? 0,
    hold: () => focused || pressing || o.hold(),
  })
  const active = () => !pinned.value && o.open()
  const inBar = (e: Event) => !!o.bar()?.contains(e.target as Node)

  function onPointer(e: PointerEvent) {
    if (!active()) return
    focused = tabbing = false
    if (e.type === 'pointerdown') pressing = inBar(e)
    else if (!e.buttons) pressing = false
    // 在照片上按着拖动，哪怕还没有越过拖动阈值，也不唤出底栏。
    tools.move(e.clientY, o.dragging() || (!!e.buttons && !!(e.target as Element)?.closest?.('.stage')))
  }
  function onRelease() {
    pressing = false
  }
  function onWheel(e: WheelEvent) {
    if (active() && inBar(e)) tools.show()
  }
  function onKey(e: KeyboardEvent) {
    tabbing = e.key === 'Tab'
  }
  function onFocus(e: FocusEvent) {
    if (!tabbing || !active()) return
    focused = inBar(e)
    if (focused) tools.show()
  }
  function onBlur() {
    focused = false
  }

  watch([pinned, o.open], () => {
    focused = pressing = false
    tools.stop()
  }, { flush: 'sync' })

  onMounted(() => {
    window.addEventListener('pointermove', onPointer, true)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('focusin', onFocus)
    window.addEventListener('focusout', onBlur)
    document.documentElement.addEventListener('mouseleave', tools.out)
  })
  onUnmounted(() => {
    window.removeEventListener('pointermove', onPointer, true)
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('pointerup', onRelease, true)
    window.removeEventListener('pointercancel', onRelease, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('focusin', onFocus)
    window.removeEventListener('focusout', onBlur)
    document.documentElement.removeEventListener('mouseleave', tools.out)
    tools.stop()
  })
  return tools
}
