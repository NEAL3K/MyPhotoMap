<template>
  <div class="gray-page gallery-theme">
    <main ref="page" class="annual" @scroll.passive="onScroll">
      <div v-if="!store.items.length && store.loadFailed" class="failed" role="alert">
        {{ ui('读取照片失败') }}
        <button type="button" @click="store.fetchAll()">{{ ui('重试') }}</button>
      </div>
      <GalleryEmptyState v-else-if="!store.loading && !store.items.length" />
      <div v-else class="lines">
        <article v-for="(y, i) in years" :key="y.year" class="line" :class="entrance.get(y.year)?.phase"
          :style="entrance.get(y.year)?.style">
          <button type="button" class="vol" :aria-label="ui('打开 {0} 年度画册', y.year)" @click="bookYear = y.year">
            <span class="cover" @load.capture="ready(y.year)" @error.capture="ready(y.year)">
              <BookImage thumbnail-only v-if="coverOf(y.year)" :photo="coverOf(y.year)!" />
            </span>
          </button>
          <div class="facts"><strong>{{ y.year }}</strong><YearStats :year="y"><HelpTip v-if="!i" :label="ui('颜色说明')"><HeatLegend /></HelpTip></YearStats></div>
          <PhotoHeatmap class="heat" :entering="entrance.has(y.year)" :deferred="!drawn.has(y.year)" :year="y" :covered="!!bookYear" @pick="openDay" />
        </article>
      </div>
    </main>
    <YearBook v-if="bookYear" :year="bookYear" @close="bookYear = null" />
  </div>
</template>

<script setup lang="ts">
import { useFirstPage } from '../composables/firstPage'
/** 年度画册：每年一行，封面、统计和拍摄热力图。统计图库里全部有拍摄时间的照片，不受画廊的筛选影响 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import '../components/gallery/galleryTheme.css'
import GalleryEmptyState from '../components/gallery/GalleryEmptyState.vue'
import HeatLegend from '../components/gallery/HeatLegend.vue'
import PhotoHeatmap from '../components/gallery/PhotoHeatmap.vue'
import YearStats from '../components/gallery/YearStats.vue'
import HelpTip from '../components/settings/HelpTip.vue'
import BookImage from '../components/yearbook/BookImage.vue'
import { ui } from '../composables/uiText'
import { usePhotosStore } from '../stores/photos'
import { useTrashStore } from '../stores/trash'
import { UNKNOWN_YEAR } from '../utils/groupPhotosByDate'
import { loadYearBookCovers } from '../utils/yearBook'

const YearBook = defineAsyncComponent(() => import('../components/yearbook/YearBook.vue'))

const router = useRouter()
const store = usePhotosStore()
const trash = useTrashStore()
const years = computed(() => store.timeline.years.filter((y) => y.year !== UNKNOWN_YEAR))

// 统计和热力图复用已有日期分组，列表额外只取封面编号。
let coversLoaded = false
const covers = shallowRef<Record<string, string | null>>({})
const coverOf = (year: string) => store.timeline.byId.get(covers.value[year] ?? '')
watch([() => years.value.map((y) => y.year).join(), () => store.version, () => trash.rev], async ([list, version, trashRev], _, onCleanup) => {
  coversLoaded = false
  const request = new AbortController()
  onCleanup(() => request.abort())
  if (!list) {
    covers.value = {}
    return
  }
  try {
    const result = await loadYearBookCovers(list, version, trashRev, request.signal)
    if (!request.signal.aborted) covers.value = result
  } catch {
    if (!request.signal.aborted) covers.value = {}
  } finally {
    if (!request.signal.aborted) {
      coversLoaded = true
      checkBatches()
    }
  }
}, { immediate: true })

const bookYear = ref<string | null>(null)

function openDay(day: string) {
  savePlace()
  void router.push({ path: '/gallery', state: { day } })
}

// ---- 滚动位置记在这条浏览历史里，刷新和后退时回到原处 ----
const page = ref<HTMLElement | null>(null)
let timer = 0
function savePlace() {
  clearTimeout(timer)
  history.replaceState({ ...history.state, yearbookTop: page.value?.scrollTop ?? 0 }, '')
}
// 空 SVG 按原 viewBox 占位。先批量读取行位置，再画可见年份，滚动时优先补齐新视口。
const drawn = ref(new Set<string>())
let frame = 0
// 只登记首次拿到的年份。等待封面、打开内页或数据刷新都不重新登记。
type Entrance = { phase: 'waiting' | 'playing'; style?: Record<string, string> }
const entrance = ref(new Map<string, Entrance>())
const pending = new Set<string>()
const loaded = new Set<string>()
const batches = new Set<() => void>()
const timers = new Set<number>()
let first = true
const lowMotion = () => document.documentElement.dataset.motion === 'low'

function later(fn: () => void, ms: number) {
  const id = window.setTimeout(() => {
    timers.delete(id)
    fn()
  }, ms)
  timers.add(id)
  return id
}
function checkBatches() {
  batches.forEach(check => check())
}
function ready(year: string) {
  loaded.add(year)
  checkBatches()
}

// 同一屏共用起点，避免封面返回顺序打乱从上往下的节奏。
function play(rows: string[], speed: number) {
  function start() {
    batches.delete(check)
    clearTimeout(timeout)
    timers.delete(timeout)
    rows.forEach((year, i) => {
      const delay = Math.min(i * 70, 280) * speed
      entrance.value.set(year, { phase: 'playing', style: { '--delay': delay + 'ms', '--speed': String(speed) } })
      // 最后一格约 806ms 落定，随后恢复静态格子和书。
      later(() => entrance.value.delete(year), delay + 850 * speed)
    })
  }
  function check() {
    if (coversLoaded && rows.every(year => !coverOf(year)?.thumbnailUrl || loaded.has(year))) start()
  }
  const timeout = later(start, 350)
  batches.add(check)
  check()
}

function drawVisible() {
  if (!page.value || (!pending.size && drawn.value.size === years.value.length)) return
  const visible: string[] = []
  page.value.querySelectorAll('.line').forEach((row, i) => {
    const year = years.value[i].year
    if (!pending.has(year) && drawn.value.has(year)) return
    const box = row.getBoundingClientRect()
    if (box.bottom <= 0 || box.top >= window.innerHeight) return
    drawn.value.add(year)
    if (pending.delete(year)) visible.push(year)
  })
  if (visible.length) {
    if (lowMotion()) visible.forEach(year => entrance.value.delete(year))
    else {
      for (const year of visible) entrance.value.set(year, { phase: 'waiting' })
      play(visible, first ? 1 : 0.65)
    }
  }
}
function drawNext() {
  const next = years.value.find(y => !drawn.value.has(y.year))
  if (!next) return
  drawn.value.add(next.year)
  frame = requestAnimationFrame(drawNext)
}
let place = Number(history.state?.yearbookTop) || 0
watch([page, () => years.value.map(y => y.year).join()], ([el, list], _, cleanup) => {
  if (!el || !list) return
  if (place) {
    el.scrollTo({ top: place, behavior: 'instant' })
    place = 0
  }
  drawn.value = new Set(years.value.filter(y => drawn.value.has(y.year)).map(y => y.year))
  if (first && !lowMotion()) {
    for (const { year } of years.value) pending.add(year)
  }
  drawVisible()
  first = false
  // 窗口变高、行高改变时也可能露出下一年。
  const resize = new ResizeObserver(drawVisible)
  resize.observe(el)
  const lines = el.querySelector('.lines')
  if (lines) resize.observe(lines)
  const resume = () => { frame = requestAnimationFrame(drawNext) }
  const idle = later(resume, entrance.value.size && !lowMotion() ? 1500 : 0)
  cleanup(() => {
    resize.disconnect()
    clearTimeout(idle)
    timers.delete(idle)
    cancelAnimationFrame(frame)
  })
}, { flush: 'post' })

function onScroll() {
  drawVisible()
  clearTimeout(timer)
  timer = window.setTimeout(savePlace, 150)
}
onBeforeUnmount(() => {
  clearTimeout(timer)
  timers.forEach(id => clearTimeout(id))
})
onMounted(() => { if (!store.items.length && !store.loading) void store.fetchAll() })

useFirstPage(() => !store.loading)
</script>

<style scoped src="../components/gallery/galleryBackground.css"></style>
<style scoped>
.annual {
  position: fixed;
  inset: 0 0 0 var(--nav-w);
  overflow: auto;
  background: var(--g-bg);
  padding: 36px clamp(16px, 3vw, 64px) 90px;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--g-text) 25%, transparent) transparent;
}

.lines {
  display: flex;
  flex-direction: column;
  gap: clamp(26px, 2.2vw, 52px);
  max-width: 2180px;
  margin: 0 auto;
}

.line {
  display: grid;
  grid-template-columns: clamp(120px, 9.4vw, 214px) clamp(164px, 10.4vw, 236px) minmax(0, 1fr);
  align-items: center;
  gap: clamp(20px, 2vw, 46px);
}

/* 书的样子：左边书脊，右下两层书页 */
.vol {
  --page-1: #dcdcdc;
  --page-2: #cfcfcf;

  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  overflow: visible;
  aspect-ratio: 3 / 4;
  border: 0;
  border-radius: 4px 9px 9px 4px;
  background: #f7f3ea;
  box-shadow: 3px 3px 0 var(--page-1), 6px 6px 0 var(--page-2), 0 18px 34px rgb(0 0 0 / 28%);
  cursor: pointer;
  transition: transform 0.16s;
}

html.dark .vol {
  --page-1: #3a3a3a;
  --page-2: #2c2c2c;
  background: #d8d2c4;
  box-shadow: 3px 3px 0 var(--page-1), 6px 6px 0 var(--page-2), 0 18px 34px #00000080;
}

.cover {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  transform-origin: left center;
  background: var(--g-surface);
}

html.dark .cover {
  background: #2a2a2a;
}

@keyframes land {
  from { opacity: 0; transform: translateY(clamp(-18px, -1.32vw, -12px)) scale(.97); }
}

@keyframes shut {
  from { transform: perspective(900px) rotateY(-58deg); }
}

@keyframes shade {
  from { opacity: 1; }
}

@keyframes rise {
  from { opacity: 0; transform: translateY(6px); }
}

html:not([data-motion='low']) .waiting :is(.vol, .facts) {
  opacity: 0;
}

html:not([data-motion='low']) .playing {
  --book-time: calc(620ms * var(--speed));
  --ease: cubic-bezier(.16, 1, .3, 1);
  --close: cubic-bezier(.3, .7, .2, 1);
}

html:not([data-motion='low']) .playing .vol {
  animation: land var(--book-time) var(--ease) var(--delay) backwards;
}

html:not([data-motion='low']) .playing .facts {
  animation: rise calc(380ms * var(--speed)) var(--ease) calc(var(--delay) + 60ms * var(--speed)) backwards;
}

html:not([data-motion='low']) .playing .cover {
  animation: shut var(--book-time) var(--close) var(--delay) backwards;
}

html:not([data-motion='low']) .playing .vol::before,
html:not([data-motion='low']) .playing .cover::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, #0008, #0002 45%, transparent);
  opacity: 0;
  animation: shade var(--book-time) var(--close) var(--delay) backwards;
}

html:not([data-motion='low']) .playing .cover::after {
  z-index: 2;
  background: linear-gradient(90deg, transparent, #0005);
}

.cover::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(90deg, #0000008c 0, #ffffff24 9px, #00000040 11px, transparent 22px), linear-gradient(transparent 52%, #000000c7);
}

.vol:hover {
  transform: translateY(-4px);
}

.vol:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 8px;
}

.facts {
  line-height: 1.4;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--g-text-muted);
  font-size: 15px;
}

.facts strong {
  margin-bottom: 5px;
  color: var(--g-text);
  font-size: clamp(34px, 2.7vw, 60px);
  font-weight: 400;
  line-height: 1.1;
}

.failed {
  padding: 20vh 0;
  color: var(--g-text-muted);
  text-align: center;
}

.failed button {
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--gold);
  font: inherit;
  cursor: pointer;
}

html[data-motion='low'] .vol {
  transition: none;
}

/* 格子放得很大时，字不跟着放大 */
@media (min-width: 1700px) {
  .heat {
    --heat-font: 8px;
  }
}

@media (max-width: 1180px) {
  .line {
    grid-template-columns: 120px minmax(0, 1fr);
    gap: 16px 22px;
  }

  .heat {
    grid-column: 1 / -1;
  }
}
</style>
