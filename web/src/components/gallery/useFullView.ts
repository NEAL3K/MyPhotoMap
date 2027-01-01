import { onMounted, onUnmounted, reactive, ref, watch, type Ref } from 'vue'

/**
 * 照片占满屏幕：开关状态，和四周工具什么时候滑进滑出。
 * 照片大小只跟开关有关，工具滑出来时盖在照片上，不改变照片
 */

const KEY = 'viewer-full'
function read() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}
// 所有大图共用，翻页、关掉再打开都保持
const full = ref(read())

export function useFullView() {
  function setFull(on: boolean) {
    full.value = on
    try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* 本次打开仍生效 */ }
  }
  return { full, setFull }
}

/** Esc 一次只退一层，按这个顺序；都没有时关闭大图 */
const LAYERS = ['copyMenu', 'shortcuts', 'text', 'people', 'info', 'zoom', 'full'] as const
export type ViewerLayer = (typeof LAYERS)[number]
export function escapeLayer(open: Record<ViewerLayer, boolean>): ViewerLayer | 'close' {
  return LAYERS.find((layer) => open[layer]) ?? 'close'
}

/** low：胶片条、连拍、标签和星星、垃圾桶；top：右上角按钮和 JPG / RAW */
export type Edge = 'low' | 'top'
/** 鼠标离窗口边多近算靠近，多远算离开（像素） */
const NEAR: Record<Edge, number> = { low: 70, top: 50 }
const FAR: Record<Edge, number> = { low: 156, top: 80 }
/** 离开以后多久收回 */
const LEAVE_MS = 450
/** 停着不动多久收回 */
const STILL_MS = 2000
/** 还不能收回时，隔多久再看一次 */
const RETRY_MS = 400
/** 刚进入时鼠标还停在图标上，移动这么远才重新算 */
const REST_PX = 48

/** 工具滑进滑出的规则，不碰页面元素 */
export function createEdgeTools(o: {
  height: () => number
  /** 正在加标签、选相册等，这一边先不收回 */
  hold: (edge: Edge) => boolean
}) {
  const shown = reactive<Record<Edge, boolean>>({ low: false, top: false })
  /** 鼠标停着不动。左右翻页按钮据此淡出 */
  const still = ref(false)
  const timers: Partial<Record<Edge, { id: ReturnType<typeof setTimeout>; due: number }>> = {}
  // 停着不动收回以后，鼠标还在原来的范围里，再动一下就出来
  const idle = { low: false, top: false }
  let pointer: [number, number] | null = null
  let rest: [number, number] | null = null
  let resting = false
  let stillTimer: ReturnType<typeof setTimeout> | undefined

  const distance = (edge: Edge) => !pointer ? Infinity : edge === 'top' ? pointer[1] : o.height() - pointer[1]

  function hideIn(edge: Edge, ms: number) {
    clearTimeout(timers[edge]?.id)
    const due = Date.now() + ms
    const check = () => {
      if (o.hold(edge)) {
        timers[edge] = { id: setTimeout(check, RETRY_MS), due }
        return
      }
      delete timers[edge]
      idle[edge] = distance(edge) < FAR[edge]
      shown[edge] = false
    }
    timers[edge] = { id: setTimeout(check, ms), due }
  }

  /** 露出这一边，过一会儿自己收回 */
  function show(edge: Edge, ms = LEAVE_MS) {
    shown[edge] = true
    hideIn(edge, ms)
  }

  function leave(edge: Edge) {
    if (shown[edge] && !(timers[edge]!.due <= Date.now() + LEAVE_MS)) hideIn(edge, LEAVE_MS)
  }

  /** 鼠标动了。panning：正在拖动放大后的照片，不算靠近 */
  function move(x: number, y: number, panning = false) {
    pointer = [x, y]
    if (resting) {
      rest ??= pointer
      if (Math.hypot(x - rest[0], y - rest[1]) < REST_PX) return
      resting = false
    }
    still.value = false
    clearTimeout(stillTimer)
    stillTimer = setTimeout(() => { still.value = true }, STILL_MS)
    for (const edge of ['low', 'top'] as const) {
      if (!panning && distance(edge) < (shown[edge] || idle[edge] ? FAR : NEAR)[edge]) show(edge, STILL_MS)
      else {
        idle[edge] = false
        leave(edge)
      }
    }
  }

  /** 不在占满屏幕时只记位置，进入的那一刻要用 */
  function track(x: number, y: number) {
    pointer = [x, y]
  }

  /** 鼠标移出窗口 */
  function out() {
    pointer = null
    leave('low')
    leave('top')
  }

  function stop() {
    for (const edge of ['low', 'top'] as const) {
      clearTimeout(timers[edge]?.id)
      delete timers[edge]
      idle[edge] = shown[edge] = false
    }
    clearTimeout(stillTimer)
    still.value = false
  }

  /** 全部马上收回，左右翻页按钮也是。鼠标移开以前当作停着不动 */
  function hide() {
    stop()
    still.value = true
    rest = pointer
    resting = true
  }

  return { shown, still, show, move, track, out, hide, stop }
}

const edgeOf = (el: Element | null): Edge | null => !el ? null
  : el.closest('.top-actions, .source-bar') ? 'top' : el.closest('.bottom-bar, .trash-bar') ? 'low' : null

/** 把上面的规则接到大图上 */
export function useFullTools(o: {
  open: () => boolean
  isZoomed: () => boolean
  isPanning: () => boolean
  /** 没有放大时正把照片拖向垃圾桶 */
  dragging: Ref<boolean>
  hold: (edge: Edge) => boolean
}) {
  // 用 Tab 移到的那一排：焦点还在就不收回，动了鼠标以后照常
  const focused = ref<Edge | null>(null)
  let tabbing = false
  const tools = createEdgeTools({
    height: () => window.innerHeight,
    hold: (edge) => focused.value === edge || (edge === 'low' && o.dragging.value) || o.hold(edge),
  })
  const active = () => full.value && o.open()

  function onPointer(e: PointerEvent) {
    if (!active()) return tools.track(e.clientX, e.clientY)
    focused.value = null
    const onPhoto = e.buttons && o.isZoomed() && (e.target as Element | null)?.closest?.('.stage')
    tools.move(e.clientX, e.clientY, o.isPanning() || !!onPhoto)
  }
  /** 在胶片条上滚动也算在用 */
  function onWheel(e: WheelEvent) {
    if (active() && edgeOf(e.target as Element | null)) tools.move(e.clientX, e.clientY)
  }
  function onKey(e: KeyboardEvent) {
    tabbing = e.key === 'Tab'
  }
  function onFocus(e: FocusEvent) {
    if (!tabbing || !active()) return
    focused.value = edgeOf(e.target as Element | null)
    if (focused.value) tools.show(focused.value)
  }
  function onBlur() {
    focused.value = null
  }

  // 进入占满、占满时打开大图：马上全部收回
  watch(() => [full.value, o.open()] as const, () => {
    focused.value = null
    if (active()) tools.hide()
    else tools.stop()
  }, { immediate: true, flush: 'sync' })
  watch(o.dragging, (on) => {
    if (on && active()) tools.show('low')
  })

  onMounted(() => {
    window.addEventListener('pointermove', onPointer, true)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('focusin', onFocus)
    window.addEventListener('focusout', onBlur)
    document.documentElement.addEventListener('mouseleave', tools.out)
  })
  onUnmounted(() => {
    window.removeEventListener('pointermove', onPointer, true)
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('focusin', onFocus)
    window.removeEventListener('focusout', onBlur)
    document.documentElement.removeEventListener('mouseleave', tools.out)
    tools.stop()
  })
  return tools
}
