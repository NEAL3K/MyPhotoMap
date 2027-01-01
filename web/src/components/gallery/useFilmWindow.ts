import { computed, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { useSmoothHScroll } from '../../composables/useSmoothHScroll'
import { nextRange, type CardRange } from './cardWindow'
import { firstBelow } from './galleryRows'

// 普通胶片和组内胶片等宽等距。相册还要计入画格前的日期分隔。
export function filmTrack(count: number, sequence = false) {
  const size = sequence ? 56 : 64
  return fixedTrack(count, size, 6, sequence ? 0 : 12, 12)
}

// 对照的格宽含左右留白，普通胶片条的间距和两端留白另计。
export function fixedTrack(count: number, size: number, gap = 0, pad = 0, end = 0) {
  const step = size + gap
  return {
    count, size, width: pad + Math.max(0, count * step - gap) + end,
    left: (i: number) => pad + i * step,
    first: (x: number) => Math.max(0, Math.floor((x - pad) / step)),
  }
}

export const DIVIDER = 26
export const REEL_GAP = 10
export function reelTrack(items: readonly { divider?: string }[], viewport: number) {
  const size = 93
  const pad = Math.max(0, (viewport - size) / 2)
  let x = pad
  // 与画廊的纵向区间共用二分查找，这里的 top、height 对应横向起点和宽度。
  const blocks = items.map(item => {
    if (item.divider) x += DIVIDER + REEL_GAP
    const top = x
    x += size + REEL_GAP
    return { top, height: size }
  })
  return {
    count: items.length, size, width: x + pad - (items.length ? REEL_GAP : 0),
    left: (i: number) => blocks[i]?.top ?? pad,
    first: (x: number) => firstBelow(blocks, x),
  }
}

type Track = ReturnType<typeof filmTrack>
export function filmIndices(track: Track, [lo, hi]: CardRange, current: number, focus: number) {
  const indices = new Set<number>()
  for (let i = track.first(lo); i < track.count && track.left(i) <= hi; i++) indices.add(i)
  // 首尾供 Tab 正反向进入，当前格保留勾选控件。手动滚走后焦点和它的相邻格仍在。
  for (const i of [0, track.count - 1, current, focus - 1, focus, focus + 1]) {
    if (i >= 0 && i < track.count) indices.add(i)
  }
  return [...indices].sort((a, b) => a - b)
}

export function useFilmWindow(
  el: Ref<HTMLElement | null>, geometry: (width: number) => Track,
  current: () => number,
  options: {
    scope?: () => string | undefined
    // 同一连拍组里换照片时，主胶片条的画格序号不变，仍要把这一格移回正中。
    selection?: () => number
    measure?: (strip: HTMLElement) => void
    revealOnly?: boolean
  } = {},
) {
  const { selection = current, scope = () => undefined } = options
  const width = ref(0)
  const track = computed(() => geometry(width.value))
  const range = shallowRef<CardRange>([0, 0])
  const focus = ref(-1)
  const indices = computed(() => filmIndices(track.value, range.value, current(), focus.value))
  function update() {
    if (el.value) range.value = nextRange(range.value, -el.value.scrollLeft, width.value, track.value.width)
  }
  const smooth = useSmoothHScroll(el, update)
  function onScroll() {
    smooth.onScroll()
    update()
  }
  function onFocus(e: FocusEvent) {
    const target = e.target as HTMLElement
    focus.value = Number(target.closest<HTMLElement>('[data-film-index]')?.dataset.filmIndex ?? -1)
  }
  function center(animate: boolean) {
    const i = current()
    const t = track.value
    if (i < 0 || i >= t.count) return update()
    // 对照只在当前格被遮住时直接移到中间，格子还在视野内时不打断滚动。
    if (options.revealOnly && el.value) {
      const x = t.left(i) - el.value.scrollLeft
      if (x >= 0 && x + t.size <= width.value) return update()
      animate = false
    }
    // 已知条宽和画格位置。平滑翻页时不必在 DOM 刚更新后同步读取布局。
    const limit = Math.max(0, t.width - width.value)
    smooth.scrollToX(t.left(i) + (t.size - width.value) / 2, animate, limit)
  }
  let observer: ResizeObserver | undefined
  onMounted(() => {
    const strip = el.value!
    function measure() {
      width.value = strip.clientWidth
      options.measure?.(strip)
    }
    measure()
    observer = new ResizeObserver(measure)
    observer.observe(strip)
  })
  onUnmounted(() => observer?.disconnect())
  watch([selection, width, scope, track], ([i, w, source, t], [previous, oldWidth, oldSource, oldTrack]) => {
    center(i !== previous && previous >= 0 && w === oldWidth && source === oldSource && t === oldTrack)
  }, { flush: 'post' })
  return { track, indices, onFocus, onScroll, onWheel: smooth.onWheel, cancel: smooth.cancel }
}
