import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

// 只记主动选择。临时显示胶片、人物或文字时不改偏好。
function preference(key: string, initial = false) {
  const value = ref(initial)
  try { value.value = (localStorage.getItem(key) ?? (initial ? '1' : '0')) === '1' } catch { /* 用默认值 */ }
  function set(on: boolean) {
    value.value = on
    try { localStorage.setItem(key, on ? '1' : '0') } catch { /* 本次打开仍生效 */ }
  }
  return { value, set }
}

// 顶栏和底栏在不在。第一次看大图时都在，之后跟着上次
const { value: toolsOn, set: setTools } = preference('viewer-tools', true)
const { value: savedInfo, set: setInfo } = preference('viewer-info')
export function useFullView() {
  return { toolsOn, setTools, savedInfo, setInfo }
}

/** Esc 一次只退一层，按这个顺序；都没有时关闭大图 */
const LAYERS = ['menu', 'shortcuts', 'text', 'people', 'zoom'] as const
type ViewerLayer = (typeof LAYERS)[number]
export function escapeLayer(open: Record<ViewerLayer, boolean>): ViewerLayer | 'close' {
  return LAYERS.find((layer) => open[layer]) ?? 'close'
}

const NEAR = 70
const STILL_MS = 2000
const RETRY_MS = 400
const PEEK_MS = 1300

/** 只看照片时，鼠标靠近窗口的一边，那一边的工具临时出来：移开马上收，停住不动一会儿也收 */
export function createEdge(o: {
  /** 出来以后，离这一边多远还算停在它上面 */
  reach: () => number
  /** 从它打开的菜单还开着，或正按着它的滚动条 */
  hold: () => boolean
  /** 鼠标停在它的按钮上，可能在看提示 */
  resting: () => boolean
}) {
  const shown = ref(false)
  let distance = Infinity
  // 停住收起以后，鼠标还在原来的范围里，动一下就再出来
  let parked = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const near = () => distance < (shown.value || parked ? Math.max(NEAR, o.reach()) : NEAR)
  function check() {
    clearTimeout(timer)
    if (!shown.value) return
    if (o.hold() || (near() && o.resting())) {
      timer = setTimeout(check, RETRY_MS)
      return
    }
    parked = near()
    shown.value = false
  }
  /** 鼠标到了离这一边 d 像素的地方 */
  function move(d: number) {
    distance = d
    const on = near()
    parked = false
    if (!on) return check()
    shown.value = true
    clearTimeout(timer)
    timer = setTimeout(check, STILL_MS)
  }
  /** 打开着的菜单关上了：鼠标不在这一边就马上收 */
  function release() {
    if (!near()) check()
  }
  function stop() {
    clearTimeout(timer)
    distance = Infinity
    parked = shown.value = false
  }
  return { shown, move, release, stop }
}

type Edge = 'top' | 'bar'
const EDGES: Edge[] = ['top', 'bar']
const PARTS = { top: '.top-actions, .viewer-back', bar: '.bottom-bar, .trash-bar' }

/**
 * 按 H 或在「更多操作」里固定、收起顶栏和底栏：固定时照片让出位置，收起时照片铺满窗口。
 * 收起时，鼠标靠边、按键改了什么、用 Tab 走到按钮上，对应的一边临时出来，盖在照片上，不改变选择。
 */
export function useViewerTools(o: {
  root: () => HTMLElement | null
  /** 大图开着，上面没有盖着确认框或别的窗口 */
  open: () => boolean
  /** 从这一边打开的菜单还开着 */
  hold: Record<Edge, () => boolean>
}) {
  const still = ref(true)
  const focused = ref<Edge | null>(null)
  const peeked = { top: ref(false), bar: ref(false) }
  const timers = { top: 0, bar: 0, still: 0 }
  let mouse = { x: -1, y: -1 }
  let pressing = false
  let tabbing = false

  const box = (part: string) => o.root()?.querySelector<HTMLElement>(part)
  // 工具出来以后鼠标可能没有再动过，要看鼠标下面现在是什么
  const under = (part: string) => !!document.elementFromPoint(mouse.x, mouse.y)?.closest(part)
  const edges = {
    top: createEdge({
      reach: () => {
        const row = box('.top-actions')
        return row ? row.offsetTop + row.offsetHeight + 22 : 0
      },
      hold: o.hold.top,
      resting: () => under(PARTS.top),
    }),
    bar: createEdge({
      reach: () => {
        const actions = box('.trash-bar')
        return (box('.bottom-bar')?.offsetHeight ?? 0) + (actions ? actions.offsetHeight + 36 : 12)
      },
      hold: () => pressing || o.hold.bar(),
      // 停在小图上看大图时照样收起，停在按钮上不收
      resting: () => under('.trash-bar, .scope-anchor'),
    }),
  }
  const toggle = () => setTools(!toolsOn.value)

  function peek(which: Edge, ms = PEEK_MS) {
    if (toolsOn.value) return
    peeked[which].value = true
    clearTimeout(timers[which])
    timers[which] = window.setTimeout(() => { peeked[which].value = false }, ms)
  }

  // ---- 鼠标靠边 ----
  function leave() {
    for (const edge of EDGES) edges[edge].move(Infinity)
  }
  function onMove(e: PointerEvent) {
    still.value = false
    clearTimeout(timers.still)
    timers.still = window.setTimeout(() => { still.value = true }, STILL_MS)
    if (!e.buttons) pressing = false
    mouse = { x: e.clientX, y: e.clientY }
    const over = e.target instanceof Element ? e.target : null
    if (toolsOn.value || !o.open() || e.pointerType === 'touch') return
    // 按着照片拖动、停在信息栏或别的窗口上，都不算靠边
    if (!over || !o.root()?.contains(over) || over.closest('.sidebar') || (e.buttons && over.closest('.stage'))) return leave()
    edges.top.move(over.closest(PARTS.top) ? 0 : e.clientY)
    edges.bar.move(over.closest(PARTS.bar) ? 0 : window.innerHeight - e.clientY)
  }
  function onPointerDown(e: PointerEvent) {
    tabbing = false
    focused.value = null
    const target = e.target as Element | null
    pressing = !!target?.closest?.('.bottom-bar')
  }
  function onRelease() {
    pressing = false
  }
  function onWheel(e: WheelEvent) {
    if (!toolsOn.value && o.open() && (e.target as Element | null)?.closest?.('.bottom-bar') && edges.bar.shown.value) edges.bar.move(0)
  }

  function onKey(e: KeyboardEvent) {
    tabbing = e.key === 'Tab'
  }
  function onFocus(e: FocusEvent) {
    const target = e.target as Element | null
    if (!tabbing || !target || !o.root()?.contains(target)) return
    focused.value = EDGES.find((edge) => target.closest(PARTS[edge])) ?? null
  }

  watch(toolsOn, () => {
    for (const edge of EDGES) {
      edges[edge].stop()
      clearTimeout(timers[edge])
      peeked[edge].value = false
    }
  }, { flush: 'sync' })
  watch(o.open, () => EDGES.forEach((edge) => edges[edge].stop()), { flush: 'sync' })
  for (const edge of EDGES) watch(o.hold[edge], (held) => { if (!held) edges[edge].release() })

  const visible = (edge: Edge) => computed(() => toolsOn.value || edges[edge].shown.value || peeked[edge].value || focused.value === edge)
  const top = visible('top')
  const bar = visible('bar')
  // 收起以后焦点不留在看不见的按钮上，免得再按空格或回车又点到它
  watch([top, bar], (now) => EDGES.forEach((edge, i) => {
    const el = document.activeElement
    if (!now[i] && el?.closest(PARTS[edge]) && o.root()?.contains(el)) o.root()?.focus({ preventScroll: true })
  }))

  onMounted(() => {
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('focusin', onFocus)
    document.documentElement.addEventListener('mouseleave', leave)
  })
  onUnmounted(() => {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onRelease, true)
    window.removeEventListener('pointercancel', onRelease, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('focusin', onFocus)
    document.documentElement.removeEventListener('mouseleave', leave)
    Object.values(timers).forEach(clearTimeout)
    EDGES.forEach((edge) => edges[edge].stop())
  })

  return { still, top, bar, peek, toggle, onPointerDown }
}
