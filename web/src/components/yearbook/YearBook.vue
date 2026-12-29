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
                <button v-for="(r, n) in book.revisits" :key="n" type="button" class="yb-chip" :aria-pressed="n === spot" @click="spot = n">{{ r.name }}</button>
              </div>
              <div v-if="p.key === 'finals' && portfolio" class="yb-portfolio">
                <BookWall :items="portfolio.lead" :list="p.list" middle />
                <BookWall :items="portfolio.rest" :list="p.list" middle />
              </div>
              <BookWall v-else :key="p.key === 'revisits' ? spot : p.key" :items="p.items ?? []" :list="p.list" :row="p.row" />
            </template>
          </section>
        </div>

        <template v-if="book && !flow">
          <button v-if="current > 0" type="button" class="yb-turn prev" :aria-label="ui('上一页')" @click="turn(-1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button v-if="current < pages.length - 1" type="button" class="yb-turn next" :aria-label="ui('下一页')" @click="turn(1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </template>
        <!-- 宽屏在底部，窄屏在顶上自成一栏，都不压照片 -->
        <nav v-if="book && pages.length > 1" ref="nav" class="yb-nav" :aria-label="ui('画册目录')">
          <button v-for="(p, i) in pages" :key="p.key" type="button" class="yb-chip" :aria-current="i === current ? 'page' : undefined" @click="go(i)">{{ p.label }}</button>
        </nav>

        <button type="button" class="yb-close" :aria-label="ui('关闭画册')" @click="close">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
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
import { useTrashStore } from '../../stores/trash'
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
const trash = useTrashStore()
const { isLow } = useMotion()

// ---- 数据 ----
const book = shallowRef<YearBookData | null>(null)
const failed = ref(false)
const revision = computed(() => [props.year, store.version, trash.rev] as const)
async function read() {
  failed.value = false
  const current = revision.value
  try {
    const data = await loadYearBook(...current)
    if (current === revision.value) book.value = data
  } catch {
    // 已经打开着的画册重读失败时，留着原来的内容
    if (current === revision.value) failed.value = !book.value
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
const calendarMonth = shallowRef<{ month: number } | null>(null)
const spot = ref(0) // 再访页选中的地点

const pages = computed<Page[]>(() => {
  const b = book.value
  if (!b) return []
  const out: Page[] = [{ key: 'cover', label: ui('封面') }]
  const dated = (id: string) => {
    const day = photoDayKey(byId.value.get(id) ?? {})
    return day ? [dayText(day)] : []
  }
  if (b.all !== null) {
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
    out.push({
      key: 'finals', label: ui('成片'), title: ui('{0} 张照片里有 {1} 张成片', count(b.photos), count(b.finals)),
      items: b.finalPicks.map((id) => ({ id })),
      list: () => yearPhotos.value.filter((p) => p.isFinal === 1),
    })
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
// 成片候选已按拍摄时间排好。跨全年等距取七张，避免只展示上半年。
const portfolio = computed(() => {
  const ids = book.value?.finalPicks
  if (flow.value || !ids || ids.length < 7) return null
  const [lead, ...rest] = Array.from({ length: 7 }, (_, i) => ({ id: ids[Math.round(i * (ids.length - 1) / 6)] }))
  return { lead: [lead], rest }
})
const onWide = () => {
  flow.value = !wide.matches
  transition?.cancel()
  flowPosition = 0
}
const panel = ref<HTMLElement | null>(null)
const strip = ref<HTMLElement | null>(null)
const nav = ref<HTMLElement | null>(null)
const current = ref(0)
let target = 0
let transition: Animation | undefined

function go(i: number, smooth = !isLow.value) {
  const el = strip.value
  if (!el || !pages.value.length) return
  cancelRestore()
  target = Math.min(pages.value.length - 1, Math.max(0, i))
  if (flow.value) {
    // 中间隔着很多照片，直接到
    el.scrollTo({ top: (el.children[target] as HTMLElement).offsetTop - el.offsetTop, behavior: 'instant' as ScrollBehavior })
    onScroll()
    return
  }
  // 直接定位目标页，避免快速换章时依次加载并滚过中间的照片。
  const distance = target - current.value
  transition?.cancel()
  el.scrollTo({ left: (el.children[target] as HTMLElement).offsetLeft - el.offsetLeft, behavior: 'instant' })
  current.value = target
  if (!smooth || !distance) return
  const adjacent = Math.abs(distance) === 1
  transition = el.animate([
    { opacity: adjacent ? 0.55 : 0.25, transform: `translateX(${Math.sign(distance) * (adjacent ? 44 : 12)}px)` },
    { opacity: 1, transform: 'translateX(0)' },
  ], { duration: adjacent ? 300 : 200, easing: 'cubic-bezier(.2,.7,.2,1)' })
}

// 按要去的那页算，连点几下不会丢
const turn = (step: number) => go(target + step)

function onScroll() {
  const el = strip.value
  if (!el || restoreFrame || el.clientWidth !== stripWidth || el.clientHeight !== stripHeight) return
  if (flow.value) {
    // 翻到哪页看屏幕上三分之一处；到底时算最后一页
    const line = el.scrollTop + el.offsetTop + el.clientHeight / 3
    const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
    const index = end ? pages.value.length - 1 : Math.max(0, [...el.children].filter((c) => (c as HTMLElement).offsetTop <= line).length - 1)
    const page = el.children[index] as HTMLElement
    const offset = el.scrollTop + el.offsetTop - page.offsetTop
    flowPosition = offset <= 1 ? 0 : Math.min(1, (offset + el.clientHeight / 2) / page.offsetHeight)
    current.value = target = index
    return
  }
  // 原生触摸滚动也同步翻页起点。使用小数宽度，避免多页后舍入误差累积。
  const w = el.getBoundingClientRect().width
  if (w) current.value = target = Math.max(0, Math.min(pages.value.length - 1, Math.round(el.scrollLeft / w)))
}

// 滚轮拨一下翻一页。触控板松手后还会送来一串越来越小的惯性滚动，不能算成接着翻
let wheelAt = 0
let wheelSize = 0
let turnedAt = 0
function onWheel(e: WheelEvent) {
  if (flow.value || e.ctrlKey) return
  const table = (e.target as HTMLElement).closest('.bg-tables')
  if (table && table.scrollHeight > table.clientHeight && e.deltaY) {
    if (e.deltaY < 0 ? table.scrollTop > 0 : table.scrollTop + table.clientHeight < table.scrollHeight - 1) return
  }
  e.preventDefault()
  const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  const size = Math.abs(d)
  const fresh = e.timeStamp - wheelAt > 160 || (size >= 40 && size >= wheelSize)
  wheelAt = e.timeStamp
  wheelSize = size
  if (!fresh || size < 4 || e.timeStamp - turnedAt < 450) return
  turnedAt = e.timeStamp
  turn(Math.sign(d))
}

// 窗口大小或排法变了，留在原来那页；按页名找，数据重读后页数可能不同
let pageKey = 'cover'
watch(current, (i) => {
  pageKey = pages.value[i]?.key ?? pageKey
  // 窄屏的目录放不下，跟着滚到当前这一项
  const el = nav.value
  const item = el?.children[i] as HTMLElement | undefined
  if (el && item) el.scrollTo({ left: item.offsetLeft - (el.clientWidth - item.offsetWidth) / 2, behavior: isLow.value ? 'instant' as ScrollBehavior : 'smooth' })
})
let ro: ResizeObserver | null = null
let stripWidth = 0
let stripHeight = 0
let flowPosition = 0
let restoreFrame = 0
function cancelRestore() {
  cancelAnimationFrame(restoreFrame)
  restoreFrame = 0
}

function restore() {
  const el = strip.value
  if (!el) return
  cancelRestore()
  stripWidth = el.clientWidth
  stripHeight = el.clientHeight
  const index = Math.max(0, pages.value.findIndex((p) => p.key === pageKey))
  if (!flow.value) return go(index, false)
  // 转屏时，先等前面各章的照片墙按新宽度排完，再把视野中心移回原章节的相同位置。
  restoreFrame = requestAnimationFrame(() => { restoreFrame = requestAnimationFrame(align) })
  function align() {
    const page = el?.children[index] as HTMLElement | undefined
    restoreFrame = 0
    if (!el || !page || !flow.value) return
    const offset = Math.max(0, flowPosition * page.offsetHeight - el.clientHeight / 2)
    el.scrollTop = page.offsetTop - el.offsetTop + offset
    onScroll()
  }
}
watch(strip, (el) => {
  ro?.disconnect()
  cancelRestore()
  if (!el) return
  ro = new ResizeObserver(restore)
  ro.observe(el)
})
watch([() => pages.value.map((p) => p.key).join(), flow], restore, { flush: 'post' })

// ---- 看单张 ----
const viewing = ref<string | null>(null)
const viewList = shallowRef<Photo[]>([])
const viewFrom = shallowRef<{ x: number; y: number; w: number; h: number } | null>(null)
let viewed: HTMLElement | null = null
let onReturn: ((id: string) => void) | undefined
// 查看器开着时改了成片、地名，跟着用最新的照片数据
watch(byId, (map) => { viewList.value = viewList.value.flatMap((p) => map.get(p.id) ?? []) })

provide(VIEW, {
  flow, byId, yearPhotos, calendarMonth,
  open(id, list, from, onClose) {
    onReturn = onClose
    const r = from.getBoundingClientRect()
    viewFrom.value = { x: r.left, y: r.top, w: r.width, h: r.height }
    viewList.value = list
    viewing.value = id
    viewed = from
  },
})
// 看完回到点开的那张；期间照片数据变过就重读统计
watch([viewing, revision], ([id], [before]) => {
  if (id !== null) return
  if (before) {
    onReturn?.(before)
    onReturn = undefined
    void nextTick(() => viewed?.isConnected && viewed.focus({ preventScroll: true }))
  }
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
  if (el.tagName === 'INPUT' || (el.closest('.bc-grid') && e.key.startsWith('Arrow'))) return
  const to = { ArrowLeft: target - 1, PageUp: target - 1, ArrowRight: target + 1, PageDown: target + 1, Home: 0, End: pages.value.length - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  if (e.repeat) return
  go(to)
  if (nav.value?.contains(el)) (nav.value.children[current.value] as HTMLElement)?.focus({ preventScroll: true })
  else if (el.closest('.yb-page')) panel.value?.focus({ preventScroll: true })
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
  transition?.cancel()
  ro?.disconnect()
  cancelRestore()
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
  /* 盖住设置按钮（500），低于照片查看器（1000） */
  z-index: 900;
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
  animation: yb-in 0.3s ease-out;
}

/* 画廊页的夜间星点和星云层会盖在照片上，画册里不用 */
.yb::before,
.yb::after {
  display: none;
}

@keyframes yb-in {
  from { opacity: 0; transform: translateY(12px); }
}

.yb-strip {
  display: flex;
  height: 100%;
  overflow: auto hidden;
  overscroll-behavior: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
}

.yb-flow {
  display: flex;
  flex-direction: column;
}

.yb-flow .yb-strip {
  flex: 1;
  min-height: 0;
  order: 1;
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
}

.yb-sum dt {
  font-size: 20px;
  color: var(--yb-soft);
}

.yb-flow .yb-cover {
  display: block;
}

.yb-flow .yb-sum {
  margin: 20px 0 28px;
}

.yb-portfolio {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  gap: clamp(20px, 3vw, 56px);
}

.yb-portfolio > :last-child {
  height: 82%;
  align-self: center;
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
  font-size: 17px;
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
  top: 4px;
  right: 8px;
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

/* 关闭按钮在这一栏的右端 */
.yb-flow .yb-nav {
  position: relative;
  bottom: 0;
  flex: none;
  justify-content: flex-start;
  height: 52px;
  margin-right: 56px;
  padding: 8px 0 8px 8px;
  box-sizing: border-box;
  overflow: auto hidden;
  scrollbar-width: none;
}

/* 只有封面时没有目录，仍给关闭按钮留出位置 */
.yb-flow .yb-strip:not(:has(+ .yb-nav)) {
  margin-top: 52px;
}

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
html[data-motion='low'] .yb {
  animation: none;
  transition: none;
}
</style>
