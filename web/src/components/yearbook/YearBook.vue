<template>
  <Teleport to="body">
    <div class="yb-root" :class="{ closing }">
      <div ref="panel" class="yb gallery-theme" :class="{ 'yb-flow': flow }" role="dialog" aria-modal="true" tabindex="-1"
        :aria-label="ui('{0} 年度画册', year)" @focusin="keys.remember">
        <div v-if="failed" class="yb-state">
          <p role="alert">{{ ui('读取年度画册失败') }}</p>
          <button type="button" class="yb-retry" @click="read">{{ ui('重试') }}</button>
        </div>

        <div v-else-if="book" ref="strip" class="yb-strip" @scroll.passive="onScroll" @wheel="onWheel">
          <section v-for="(p, i) in pages" :key="p.key" class="yb-page" :class="`yb-${p.key}`" :aria-label="p.label" :inert="!flow && i !== current">
            <template v-if="p.key === 'cover'">
              <div class="yb-front">
                <h1 class="yb-year">{{ year }}</h1>
                <dl class="yb-sum">
                  <div><dd>{{ count(book.photos) }}</dd><dt>{{ ui('张照片') }}</dt></div>
                  <div v-if="book.finals"><dd>{{ count(book.finals) }}</dd><dt>{{ ui('张成片') }}</dt></div>
                  <div><dd>{{ count(book.days) }}</dd><dt>{{ ui('天拍摄') }}</dt></div>
                </dl>
              </div>
              <BookWall :items="[{ id: book.cover }]" middle />
            </template>
            <component :is="p.view" v-else-if="p.view" :book="book" />
            <template v-else>
              <h2 v-if="p.title" class="yb-title">{{ p.title }}</h2>
              <p v-if="p.note" class="yb-note">{{ p.note }}</p>
              <div v-if="p.key === 'revisits' && book.revisits.length > 1" class="yb-tabs" role="group" :aria-label="ui('地点')">
                <button v-for="(r, n) in book.revisits" :key="n" type="button" :aria-pressed="n === spot" @click="spot = n">{{ r.name }}</button>
              </div>
              <BookWall :key="p.key === 'revisits' ? spot : p.key" :items="p.items ?? []" :list="p.list" :row="p.row" />
            </template>
          </section>
        </div>

        <template v-if="book && !flow">
          <button v-if="current > 0" type="button" class="yb-turn prev" :aria-label="ui('上一页')" @click="go(current - 1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button v-if="current < pages.length - 1" type="button" class="yb-turn next" :aria-label="ui('下一页')" @click="go(current + 1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
          <nav v-if="pages.length > 1" class="yb-nav" :aria-label="ui('画册目录')">
            <button v-for="(p, i) in pages" :key="p.key" type="button" :aria-current="i === current ? 'page' : undefined" @click="go(i)">{{ p.label }}</button>
          </nav>
        </template>

        <button type="button" class="yb-close" :aria-label="ui('关闭画册')" @click="close">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <!-- 展卷：两根轴从中间向两边推开 -->
      <span class="yb-rod left" aria-hidden="true"></span>
      <span class="yb-rod right" aria-hidden="true"></span>
    </div>
    <PhotoViewer v-model:photo-id="viewing" :photos="viewList" :open-from="viewFrom" group-sequences />
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 年度画册：盖在画廊上的一层，画廊留在下面不动（筛选、勾选、滚动位置都在），关掉就回到原处。
 * 宽屏一页一屏左右翻，窄屏上下滚动。数据见 server/src/services/yearBook.ts；没有内容的页不出现
 */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch, type Component } from 'vue'
import { ui } from '../../composables/uiText'
import { dialogKeys } from '../../composables/dialogKeys'
import { useMotion } from '../../composables/motion'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { instantWallTime, photoDayKey, takenMs } from '../../utils/localDay'
import { count, dayText, loadYearBook, type YearBookData } from '../../utils/yearBook'
import { lockPageScroll } from '../settings/useScrollLock'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import BookWall from './BookWall.vue'
import BookMonths from './BookMonths.vue'
import BookCalendar from './BookCalendar.vue'
import BookGear from './BookGear.vue'
import BookFocal from './BookFocal.vue'
import BookTime from './BookTime.vue'
import BookBurst from './BookBurst.vue'
import { VIEW } from './view'
import './yearbook.css'

const props = defineProps<{ year: string }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const store = usePhotosStore()
const { isLow } = useMotion()

// ---- 数据 ----
const book = shallowRef<YearBookData | null>(null)
const failed = ref(false)
async function read() {
  failed.value = false
  const version = store.version
  try {
    const data = await loadYearBook(props.year, version)
    if (version === store.version) book.value = data
  } catch {
    // 已经打开着的画册重读失败时，留着原来的内容
    failed.value = !book.value
  }
}

const byId = computed(() => new Map(store.items.map((p) => [p.id, p])))
const yearPhotos = computed(() =>
  store.items
    .filter((p) => photoDayKey(p)?.startsWith(`${props.year}-`))
    .map((p) => ({ p, ms: takenMs(p) ?? 0 }))
    .sort((a, b) => a.ms - b.ms)
    .map(({ p }) => p),
)

// ---- 页 ----
interface Page {
  key: string
  label: string
  view?: Component
  title?: string
  note?: string
  items?: { id: string | null; caption?: string[] }[]
  list?: (p: Photo) => Photo[]
  row?: boolean
}
const spot = ref(0) // 再访页选中的地点

const pages = computed<Page[]>(() => {
  const b = book.value
  if (!b) return []
  const out: Page[] = [{ key: 'cover', label: ui('封面') }]
  const dated = (id: string) => {
    const day = photoDayKey(byId.value.get(id) ?? {})
    return day ? [dayText(day)] : []
  }
  if (b.all.length) {
    if (b.all.length > 1) out.push({ key: 'all', label: ui('全部照片'), items: b.all.map((id) => ({ id, caption: dated(id) })) })
    return out
  }

  if (b.months.filter((m) => m.photos).length > 1) out.push({ key: 'months', label: ui('月份'), view: BookMonths })
  if (b.days > 1) out.push({ key: 'calendar', label: ui('日历'), view: BookCalendar })
  if (b.places.count > 1) {
    out.push({
      key: 'places',
      label: ui('地点'),
      title: b.places.cities > 1 ? ui('在 {1} 座城市的 {0} 个地点拍过照片', count(b.places.count), count(b.places.cities)) : ui('在 {0} 个地点拍过照片', count(b.places.count)),
      items: b.places.top.map((p) => ({ id: p.pick, caption: [p.name, ui('{0} 天 · {1} 张', p.days, count(p.photos))] })),
      list: (p) => yearPhotos.value.filter((x) => x.locationName === p.locationName && x.city === p.city && x.country === p.country),
    })
  }
  const again = b.revisits[spot.value] ?? b.revisits[0]
  if (again) {
    out.push({
      key: 'revisits',
      label: ui('再访'),
      title: ui('隔 {0} 天再到{1}', again.span, again.name),
      items: again.shots.map((s) => ({ id: s.id, caption: [dayText(s.day)] })),
      row: true,
    })
  }
  if (b.cameras.length || b.lenses.length) out.push({ key: 'gear', label: ui('器材'), view: BookGear })
  if (b.focal.counts.length > 1) out.push({ key: 'focal', label: ui('焦距'), view: BookFocal })
  if (b.hours.known) out.push({ key: 'hours', label: ui('钟点'), view: BookTime })
  if ((b.bursts.longest?.ids.length ?? 0) > 2) out.push({ key: 'bursts', label: ui('连拍'), view: BookBurst })
  if (b.finalPicks.length > 3 && b.finals < b.photos) {
    out.push({ key: 'finals', label: ui('成片'), title: ui('{0} 张照片里有 {1} 张成片', count(b.photos), count(b.finals)), items: b.finalPicks.map((id) => ({ id })) })
  }
  if (b.ends.length) {
    const thisYear = b.year === instantWallTime(new Date().toISOString())?.getUTCFullYear()
    out.push({
      key: 'ending',
      label: ui('结尾'),
      title: ui('从{0}到{1}', dayText(b.firstDay), dayText(b.lastDay)),
      note: b.gap && b.gap.days > 6 ? ui('最长一段没有拍照是 {0} 天，在{1}和{2}之间', b.gap.days, dayText(b.gap.from), dayText(b.gap.to)) : '',
      items: b.ends.map((id, i) => ({ id, caption: [i ? ui(thisYear ? '最近一张' : '最后一张') : ui('第一张')] })),
      row: true,
    })
  }
  return out
})

// ---- 翻页 ----
const wide = window.matchMedia('(min-width: 860px) and (min-height: 540px)')
const flow = ref(!wide.matches)
const onWide = () => { flow.value = !wide.matches }
const panel = ref<HTMLElement | null>(null)
const strip = ref<HTMLElement | null>(null)
const current = ref(0)
let target = 0

function go(i: number, smooth = !isLow.value) {
  const el = strip.value
  if (!el) return
  target = Math.min(pages.value.length - 1, Math.max(0, i))
  // 差得远的直接到隔壁页再滑过去，中间的页不用一张张读图
  if (smooth && Math.abs(target - current.value) > 1) {
    el.scrollTo({ left: (target - Math.sign(target - current.value)) * el.clientWidth, behavior: 'instant' as ScrollBehavior })
  }
  el.scrollTo({ left: target * el.clientWidth, behavior: smooth ? 'smooth' : ('instant' as ScrollBehavior) })
}

let settle: ReturnType<typeof setTimeout> | undefined
function onScroll() {
  const el = strip.value
  if (!el || flow.value) return
  current.value = Math.round(el.scrollLeft / el.clientWidth)
  clearTimeout(settle)
  settle = setTimeout(() => { target = current.value }, 160)
}

// 滚轮拨一下翻一页。触控板松手后还会送来一串越来越小的惯性滚动，不能算成接着翻
let wheelAt = 0
let wheelSize = 0
let turnedAt = 0
function onWheel(e: WheelEvent) {
  if (flow.value || e.ctrlKey) return
  e.preventDefault()
  const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  const size = Math.abs(d)
  const fresh = e.timeStamp - wheelAt > 160 || (size >= 40 && size >= wheelSize)
  wheelAt = e.timeStamp
  wheelSize = size
  if (!fresh || size < 4 || e.timeStamp - turnedAt < 450) return
  turnedAt = e.timeStamp
  go(target + Math.sign(d))
}

// 窗口大小或排法变了，留在原来那页；按页名找，数据重读后页数可能不同
let pageKey = 'cover'
watch(current, (i) => { pageKey = pages.value[i]?.key ?? pageKey })
let ro: ResizeObserver | null = null
async function restore() {
  await nextTick()
  if (!flow.value) go(Math.max(0, pages.value.findIndex((p) => p.key === pageKey)), false)
}
watch(strip, (el) => {
  ro?.disconnect()
  if (!el) return
  ro = new ResizeObserver(() => void restore())
  ro.observe(el)
})
watch([() => pages.value.map((p) => p.key).join(), flow], () => void restore())

// ---- 看单张 ----
const viewing = ref<string | null>(null)
const viewList = shallowRef<Photo[]>([])
const viewFrom = shallowRef<{ x: number; y: number; w: number; h: number } | null>(null)
let viewed: HTMLElement | null = null
// 查看器开着时改了成片、地名，跟着用最新的照片数据
watch(byId, (map) => { viewList.value = viewList.value.flatMap((p) => map.get(p.id) ?? []) })

provide(VIEW, {
  flow, byId, yearPhotos,
  open(id, list, from) {
    const r = from.getBoundingClientRect()
    viewFrom.value = { x: r.left, y: r.top, w: r.width, h: r.height }
    viewList.value = list
    viewing.value = id
    viewed = from
  },
})
// 看完回到点开的那张；期间照片数据变过就重读统计
watch([viewing, () => store.version], ([id], [before]) => {
  if (id !== null) return
  if (before) void nextTick(() => viewed?.isConnected && viewed.focus({ preventScroll: true }))
  void read()
})

// ---- 打开、关闭与按键 ----
const closing = ref(false)
function close() {
  if (closing.value) return
  closing.value = true
  setTimeout(() => emit('close'), isLow.value ? 0 : 220)
}

const keys = dialogKeys(() => panel.value, close)
function onKey(e: KeyboardEvent) {
  // 查看器开着时按键都归它
  if (viewing.value) return
  keys.onKey(e)
  if (e.defaultPrevented || flow.value || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
  const el = e.target as HTMLElement
  if (el.tagName === 'INPUT' || el.closest('.bc-grid')) return
  const to = { ArrowLeft: target - 1, PageUp: target - 1, ArrowRight: target + 1, PageDown: target + 1, Home: 0, End: pages.value.length - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  if (!e.repeat) go(to)
}

let unlock: (() => void) | null = null
onMounted(() => {
  unlock = lockPageScroll('padding')
  keys.open()
  window.addEventListener('keydown', onKey, true)
  wide.addEventListener('change', onWide)
  panel.value?.focus({ preventScroll: true })
  void read()
})
onBeforeUnmount(() => {
  clearTimeout(settle)
  ro?.disconnect()
  window.removeEventListener('keydown', onKey, true)
  wide.removeEventListener('change', onWide)
  unlock?.()
  keys.close()
})
</script>

<style scoped>
.yb-root {
  position: fixed;
  inset: 0;
  z-index: 400;
  overflow: hidden;
  transition: opacity 0.2s ease;
}

.yb-root.closing {
  opacity: 0;
  pointer-events: none;
}

.yb {
  position: absolute;
  inset: 0;
  outline: none;
  animation: yb-unroll 0.75s cubic-bezier(0.3, 0.75, 0.2, 1);
}

/* 画廊页的夜间星点和星云层会盖在照片上，画册里不用 */
.yb::before,
.yb::after {
  display: none;
}

.yb-rod {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 26px;
  margin-left: -13px;
  opacity: 0;
  pointer-events: none;
  background: linear-gradient(90deg, #2a3a4c, #6d86a0 35%, #33465c 70%, #1d2936);
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.35);
  animation: yb-rod-left 0.75s cubic-bezier(0.3, 0.75, 0.2, 1);
}

.yb-rod.right {
  animation-name: yb-rod-right;
}

@keyframes yb-unroll {
  from { clip-path: inset(0 50%); }
  to { clip-path: inset(0); }
}

@keyframes yb-rod-left {
  from { opacity: 1; transform: none; }
  to { opacity: 1; transform: translateX(calc(-50vw - 26px)); }
}

@keyframes yb-rod-right {
  from { opacity: 1; transform: none; }
  to { opacity: 1; transform: translateX(calc(50vw + 26px)); }
}

.yb-strip {
  display: flex;
  height: 100%;
  overflow: auto hidden;
  overscroll-behavior: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
}

.yb-flow .yb-strip {
  display: block;
  overflow: hidden auto;
  scroll-snap-type: none;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
}

/* ---- 封面 ---- */
.yb-cover {
  flex-direction: row;
  align-items: center;
  gap: clamp(32px, 5vw, 96px);
}

.yb-cover .bw {
  align-self: stretch;
}

.yb-year {
  margin: 0;
  font-size: clamp(88px, 11.5vw, 220px);
  font-weight: 400;
  line-height: 0.95;
  letter-spacing: -0.03em;
}

.yb-sum {
  margin: clamp(24px, 6vh, 72px) 0 0;
}

.yb-sum div {
  display: flex;
  align-items: baseline;
  gap: 12px;
  line-height: 1.5;
}

.yb-sum dd {
  margin: 0;
  font-size: clamp(26px, 2.6vw, 44px);
  font-variant-numeric: tabular-nums;
}

.yb-sum dt {
  font-size: 20px;
  color: var(--yb-soft);
}

.yb-flow .yb-cover {
  display: block;
  padding-top: 64px;
}

.yb-flow .yb-sum {
  margin: 20px 0 28px;
}

/* ---- 再访：换地点 ---- */
.yb-tabs {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 0 0 clamp(12px, 2.4vh, 24px) -12px;
}

.yb-tabs button {
  max-width: 16em;
  height: 36px;
  padding: 0 12px;
  overflow: hidden;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--yb-soft);
  font: inherit;
  font-size: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.yb-tabs button:hover {
  background: var(--g-surface);
}

.yb-tabs button[aria-pressed='true'] {
  background: color-mix(in oklab, var(--g-month) 20%, transparent);
  color: var(--g-text);
}

/* ---- 翻页、目录、关闭 ---- */
.yb-turn,
.yb-close {
  position: absolute;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--yb-soft);
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.yb-turn {
  top: calc(50% - 40px);
  height: 80px;
}

.yb-turn.prev {
  left: clamp(8px, 1.2vw, 28px);
}

.yb-turn.next {
  right: clamp(8px, 1.2vw, 28px);
}

.yb-close {
  top: 14px;
  right: clamp(8px, 1.2vw, 28px);
}

.yb-flow .yb-close {
  position: fixed;
  right: 24px;
  background: var(--g-panel-solid);
  box-shadow: var(--g-shadow);
}

.yb-turn:hover,
.yb-close:hover {
  background: var(--g-surface);
  color: var(--g-text);
}

.yb-turn svg,
.yb-close svg {
  width: 26px;
  height: 26px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.yb-nav {
  position: absolute;
  right: 0;
  bottom: 14px;
  left: 0;
  display: flex;
  justify-content: center;
  gap: clamp(0px, 0.6vw, 12px);
}

.yb-nav button {
  height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--yb-soft);
  font: inherit;
  font-size: 16px;
  white-space: nowrap;
  cursor: pointer;
}

.yb-nav button:hover {
  background: var(--g-surface);
}

.yb-nav button[aria-current] {
  color: var(--g-accent);
}

.yb-nav button:focus-visible,
.yb-tabs button:focus-visible,
.yb-turn:focus-visible,
.yb-close:focus-visible,
.yb-retry:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.yb-state {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 20px;
}

.yb-retry {
  height: 36px;
  padding: 0 18px;
  border: 1px solid var(--g-border);
  border-radius: 999px;
  background: var(--g-panel-solid);
  color: inherit;
  font: inherit;
  font-size: 17px;
  cursor: pointer;
}

html[data-motion='low'] .yb-root,
html[data-motion='low'] .yb,
html[data-motion='low'] .yb-rod {
  animation: none;
  transition: none;
}
</style>
