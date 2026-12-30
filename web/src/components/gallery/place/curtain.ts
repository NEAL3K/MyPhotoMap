/**
 * 「地点」中间：地图铺满，照片像帘子一样盖在它的下半部。拖横条只移动帘子，地图和照片都不动。
 * 拖到哪里记在本机，几个页签、换照片组、下次打开共用。
 */
import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

const KEY = 'places-curtain'
/** 横条、「已选 N 张」那一行的高度（px），和 placeDialog.css 一致 */
const BAR = 18
const ROW = 50
/** 只剩这么高时已经看不到照片，松手就滑到底 */
const SLIVER = BAR + ROW + 24
/** 默认盖住下面三分之一；往上最多到地图剩三分之一，并且不小于 240px */
const START = 2 / 3
const LEAST = 1 / 3
const LEAST_PX = 240

/** 帘子上沿在中间高度的几成，1 是收到底。back 是收起前的位置 */
interface Rest { split: number; back: number }
function saved(): Rest {
  try {
    const { split, back } = JSON.parse(localStorage.getItem(KEY)!)
    if (split > 0 && split <= 1 && back > 0 && back < 1) return { split, back }
  } catch { /* 没存过或存不了 */ }
  return { split: START, back: START }
}
const rest = ref(saved())
/** 正在拖的位置，松手才记下来 */
const live = ref<number | null>(null)

function topAt(split: number, height: number) {
  const low = Math.max(0, height - BAR)
  if (split >= 1) return low
  return Math.min(low, Math.max(split * height, height * LEAST, LEAST_PX))
}
/** 停下来时地图被盖住多高（px）。拖动途中不变，地图就不会跟着动 */
export const curtainCover = (height: number) => height - topAt(rest.value.split, height)

export function useCurtain(mid: Ref<HTMLElement | null>) {
  const height = ref(0)
  /** 松手、点按钮时滑过去；拖动和窗口变化时直接到位 */
  const glide = ref(false)
  const dragging = computed(() => live.value !== null)
  const shut = computed(() => rest.value.split >= 1 && !dragging.value)
  const top = computed(() => topAt(live.value ?? rest.value.split, height.value))

  let timer: ReturnType<typeof setTimeout> | undefined
  function settle(next: Rest) {
    live.value = null
    rest.value = next
    glide.value = true
    clearTimeout(timer)
    timer = setTimeout(() => { glide.value = false }, 300)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* 只在这次有效 */ }
  }
  function settleAt(y: number) {
    const { split, back } = rest.value
    if (height.value - y < SLIVER) settle({ split: 1, back: split < 1 ? split : back })
    else settle({ split: y / height.value, back: y / height.value })
  }
  function toggle() {
    const { split, back } = rest.value
    settle(split >= 1 ? { split: back, back } : { split: 1, back: split })
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || !height.value) return
    e.preventDefault()
    const bar = e.currentTarget as HTMLElement
    const offset = e.clientY - top.value
    const lift = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null }
    glide.value = false
    live.value = top.value / height.value
    bar.setPointerCapture(e.pointerId)
    bar.focus({ preventScroll: true })
    bar.onpointermove = (m) => { live.value = topAt((m.clientY - offset) / height.value, height.value) / height.value }
    bar.onpointerup = bar.onpointercancel = () => {
      lift()
      settleAt(top.value)
    }
  }
  function onKey(e: KeyboardEvent) {
    const step = { ArrowUp: -40, ArrowDown: 40 }[e.key]
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    // 从最下面往上：先露出一点照片，不会又滑回去
    const y = shut.value && step < 0 ? height.value - SLIVER - 40 : top.value + step
    settleAt(topAt(Math.min(y / height.value, 0.999), height.value))
  }

  const observer = new ResizeObserver(([entry]) => {
    // 切到别的页签时藏起来，高度是 0
    if (entry.contentRect.height) height.value = entry.contentRect.height
  })
  onMounted(() => {
    height.value = mid.value!.clientHeight
    observer.observe(mid.value!)
  })
  onBeforeUnmount(() => {
    observer.disconnect()
    clearTimeout(timer)
    live.value = null
  })
  return { top, shut, glide, dragging, shown: computed(() => height.value ? Math.round((1 - top.value / height.value) * 100) : 0), toggle, onPointerDown, onKey }
}
