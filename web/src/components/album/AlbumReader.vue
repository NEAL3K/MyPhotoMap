<template>
  <section class="album-reader" :class="{ 'has-cover': cover, 'over-wall': wall, pano, long, tall, above, more, past, scrolling }" :aria-label="ui('相册说明')">
    <!-- 按住这一行的空白处不夺走正文的焦点，方向键和翻页键继续滚动正文 -->
    <div class="bar" @mousedown.prevent>
      <div class="bar-in">
        <button type="button" class="back" :aria-label="wall ? ui('返回相册墙') : ui('返回照片')" @click="emit('close')">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
          {{ wall ? ui('相册') : ui('照片') }}
        </button>
        <span class="running" aria-hidden="true">{{ title }}</span>
        <RouterLink v-if="wall" :to="`/albums/${album.id}`" class="back to-photos">
          {{ ui('照片') }}
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5" /></svg>
        </RouterLink>
      </div>
    </div>
    <div class="view">
      <div ref="page" class="page" role="region" tabindex="0" :aria-label="title" @scroll="onScroll">
        <article class="spread" :style="pano ? { '--ratio': ratio } : undefined">
          <div class="art">
            <img v-if="cover" :key="photo?.id" class="cover" :src="cover" :style="coverStyle" alt="" decoding="async" draggable="false"
              @load="shown = cover" @error="broken.add(cover)" />
            <header ref="caption" class="caption">
              <h1 ref="heading" class="name" :class="{ lengthy: title.length > 30 }">{{ title }}</h1>
              <p v-if="cover" class="meta">{{ meta }}</p>
            </header>
          </div>
          <div class="copy">
            <div ref="words" class="words"><p v-for="(p, i) in paragraphs" :key="i">{{ p }}</p></div>
            <button type="button" class="end" @click="emit('close')">{{ wall ? ui('返回相册墙') : ui('回到照片') }}</button>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 相册扉页：说明的全文盖住整块画布来读。电脑上封面和标题、日期在左，正文在右，读长文时左边不动；窄屏从封面到正文排成一栏。
 * 宽高比大于 2 的横向封面横跨正上方，下面标题、日期在左，正文在右。
 * 画布留在下面，由 AlbumInterior 停用，开关扉页不改它的位置和倍率。在相册墙上打开时（wall）同样盖在墙上，关上就回到原处。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import { formatRange, type AlbumSummary } from '../../utils/albumsApi'

const props = defineProps<{ album: AlbumSummary; title: string; text: string; photo?: Photo; wall?: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()
/** 读到的位置（0 到 1），再次打开时回到这里 */
const progress = defineModel<number>('progress', { default: 0 })

// 封面先用高像素预览，没有或读不出来退回缩略图，再不行只排文字；不读原图
const broken = ref(new Set<string>())
const shown = ref('') // 已经显示出来的地址
const usable = (url?: string | null) => (url && !broken.value.has(url) ? url : undefined)
const thumb = computed(() => usable(props.photo?.thumbnailUrl))
const cover = computed(() => usable(props.photo?.previewUrl) ?? thumb.value)
const ratio = computed(() => props.photo?.aspectRatio || 0)
const pano = computed(() => !!cover.value && ratio.value > 2)
// 按需的预览要现场生成，等它的时候先垫着缩略图
const coverStyle = computed(() => ({
  aspectRatio: ratio.value || undefined,
  backgroundImage: thumb.value && shown.value !== cover.value ? `url("${thumb.value}")` : undefined,
}))
const meta = computed(() =>
  [formatRange(props.album.dateFrom, props.album.dateTo), ui('{0} 张', props.album.photoCount)].filter(Boolean).join(' · '))
// 空行分段，段内的换行和行首缩进照原样
const paragraphs = computed(() =>
  props.text.replace(/^(?:[^\S\r\n]*\r?\n)+|\s+$/g, '').split(/(?:\r?\n[^\S\r\n]*)+\r?\n/))

const page = ref<HTMLElement>()
const caption = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const words = ref<HTMLElement>()
const long = ref(false) // 正文一屏放不下，或封面横跨上方：两栏都从顶部排起，否则上下居中
const tall = ref(false) // 标题太长，连同封面一屏放不下：左栏跟着正文一起滚动
const above = ref(false)
const more = ref(false)
const scrolling = ref(false) // 滚动条平时不显示，滚动时和鼠标移上来时才出现
let timer: ReturnType<typeof setTimeout>
const past = ref(false) // 标题已滚出去：返回栏里补上相册名

function updateEdges() {
  const el = page.value
  if (!el || !words.value || !heading.value) return
  const box = el.getBoundingClientRect()
  above.value = el.scrollTop > 1
  more.value = words.value.getBoundingClientRect().bottom > box.bottom + 1
  past.value = heading.value.getBoundingClientRect().bottom <= box.top + 3
}

// 正被读到的地方：第几段、这一段过去了几成；gap 是停在段前空白里时离这一段多远。还没读到正文时为 null
let place: { index: number; part: number; gap: number } | null = null
let placed = -1 // 上次放回到的位置：由它引起的滚动不重新记，来回转屏不会越挪越远
let sized = ''
const sizeNow = () => `${page.value!.clientWidth} ${page.value!.clientHeight} ${words.value!.offsetHeight}`

function markPlace() {
  const list = Array.from(words.value!.children)
  const top = page.value!.getBoundingClientRect().top
  const found = list.findIndex((p) => p.getBoundingClientRect().bottom > top)
  const index = found < 0 ? list.length - 1 : found
  const box = list[index].getBoundingClientRect()
  const passed = top - box.top
  place = index === 0 && passed <= 0 ? null
    : { index, part: Math.max(0, passed) / Math.max(1, box.bottom - box.top), gap: Math.max(0, -passed) }
  placed = -1
}

// 转屏、改宽或换字体后重新折行，滚动距离对不上原来的文字，按记下的地方放回去
function keepPlace() {
  const el = page.value
  if (!el || !words.value) return
  const top = el.getBoundingClientRect().top
  const box = (place ? words.value.children[place.index] : words.value).getBoundingClientRect()
  if (place) el.scrollTop += box.top + (box.bottom - box.top) * place.part - place.gap - top
  else if (box.top < top) el.scrollTop += box.top - top - px('--space')
  placed = el.scrollTop
  sized = sizeNow()
  saveProgress()
  updateEdges()
}

function saveProgress() {
  const el = page.value!
  progress.value = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
}

function onScroll() {
  const el = page.value!
  saveProgress()
  // 尺寸刚变、还没放回去时，浏览器也会因为内容变短而滚动，不能当成读到了那里
  if (sized === sizeNow() && Math.abs(el.scrollTop - placed) >= 1) markPlace()
  updateEdges()
  scrolling.value = true
  clearTimeout(timer)
  timer = setTimeout(() => { scrolling.value = false }, 700)
}

const COVER_MIN = 90 // 封面至少留这么高（含和标题的间距）
const px = (name: string) => parseFloat(getComputedStyle(page.value!).getPropertyValue(name)) || 0
const CAPTION_GAP = 26 // 没有封面时标题和正文的间距，与 .caption 的 margin-bottom 一致
function measure() {
  const el = page.value
  if (!el || !words.value || !caption.value) return
  const room = el.clientHeight - px('--space')
  tall.value = caption.value.offsetHeight + (cover.value && !pano.value ? COVER_MIN : 0) > room - px('--foot')
  const height = words.value.offsetHeight + (cover.value ? 0 : caption.value.offsetHeight + CAPTION_GAP)
  long.value = pano.value || tall.value || height > room - px('--foot')
  nextTick(updateEdges)
}

let observer: ResizeObserver
onMounted(async () => {
  const at = progress.value
  observer = new ResizeObserver(() => {
    measure()
    nextTick(keepPlace)
  })
  for (const el of [page.value!, caption.value!, words.value!]) observer.observe(el)
  measure()
  await nextTick()
  const el = page.value
  if (!el) return
  el.scrollTop = at * (el.scrollHeight - el.clientHeight)
  sized = sizeNow()
  markPlace()
  el.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  observer.disconnect()
  clearTimeout(timer)
})
watch([cover, pano], measure, { flush: 'post' })
watch(() => props.text, () => {
  if (page.value) page.value.scrollTop = 0
  place = null
  measure()
}, { flush: 'post' })
</script>

<style scoped>
.album-reader {
  --sheet: #f7f4ed;
  --copy: #332f28;
  --faint: #756f62;
  --accent-ink: #805128;
  --edge: clamp(32px, 6vw, 130px);
  --width: 636px; /* 没有封面时只有一栏正文 */
  --space: 28px;
  --foot: 28px;
  --tail: 84px; /* 末行下面的留白，渐隐和左下角的设置按钮都压不到它 */
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  flex-direction: column;
  padding-top: var(--album-head-top, 76px);
  background: var(--sheet);
  color: var(--copy);
}

/* 相册墙自己会滚动，扉页固定在窗口上 */
.album-reader.over-wall {
  position: fixed;
}

html.dark .album-reader {
  --sheet: #191918;
  --copy: #dedbd2;
  --faint: #989185;
  --accent-ink: #e2be88;
}

.album-reader.has-cover {
  --width: 1250px;
}

/* 返回栏和下面的正文区用同样的滚动条留位与边距，箭头才能和第一栏左端对齐 */
.bar,
.page {
  scrollbar-gutter: stable both-edges;
}

.bar::-webkit-scrollbar,
.page::-webkit-scrollbar {
  width: 8px;
}

.page::-webkit-scrollbar-button {
  display: none;
}

.page:hover::-webkit-scrollbar-thumb,
.scrolling .page::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 4px;
  background: color-mix(in srgb, var(--faint) 45%, transparent) content-box;
}

.bar {
  flex: none;
  overflow: hidden;
  user-select: none;
}

.bar-in {
  height: 46px;
  display: flex;
  align-items: center;
  gap: 20px;
}

.bar-in,
.spread {
  width: calc(100% - 2 * var(--edge));
  max-width: var(--width);
  margin-inline: auto;
}

.back,
.end {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 44px;
  margin: 0 0 0 -6px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: none;
  color: inherit;
  font-size: 16px;
  letter-spacing: 0.06em;
  cursor: pointer;
}

.back svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.back:hover,
.end:hover {
  color: var(--accent-ink);
}

.back:focus-visible,
.end:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -4px;
}

.to-photos {
  margin: 0 -6px 0 0;
  text-decoration: none;
}

.running {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  color: var(--faint);
  visibility: hidden;
}

.past .running {
  visibility: visible;
}

.view {
  position: relative;
  flex: 1;
  min-height: 0;
  margin-top: 16px;
}

/* 上下边缘的渐隐：那一侧还有文字时才出现 */
.view::before,
.view::after {
  content: '';
  position: absolute;
  z-index: 1;
  inset-inline: 0;
  height: 21px;
  pointer-events: none;
  opacity: 0;
}

.view::before {
  top: 0;
  background: linear-gradient(var(--sheet), transparent);
}

.view::after {
  bottom: 0;
  background: linear-gradient(transparent, var(--sheet));
}

.above .view::before,
.more .view::after {
  opacity: 1;
}

.page {
  container-type: size; /* 封面按正文区的高度收放 */
  height: 100%;
  overflow: hidden auto;
  overscroll-behavior: contain;
  overflow-anchor: none; /* 重新折行后的位置由 keepPlace 放回，不让浏览器再挪一次 */
  touch-action: pan-y pinch-zoom;
}

.page:focus {
  outline: none;
}

.page:focus-visible {
  outline: 1px solid color-mix(in srgb, var(--faint) 45%, transparent);
  outline-offset: -2px;
}

.spread {
  box-sizing: border-box;
  min-height: 100%;
  display: grid;
  align-content: center;
  align-items: center;
  padding-block: var(--space) var(--foot);
}

.long .spread {
  align-content: start;
  align-items: start;
  padding-bottom: var(--tail);
}

.has-cover .spread {
  grid-template-columns: minmax(0, 2fr) minmax(0, 2.65fr);
  column-gap: clamp(40px, 6vw, 96px);
}

.caption {
  flex: none;
  margin-bottom: 26px;
}

.name {
  margin: 0;
  font-size: 31px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.065em;
  text-wrap: balance;
  overflow-wrap: anywhere;
  color: var(--p-text);
}

.meta {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.65;
  letter-spacing: 0.06em;
  font-variant-numeric: tabular-nums;
  color: var(--faint);
}

/* 左栏占满一屏并停住，封面和标题在里面成组；标题越长，封面让得越多 */
.has-cover .art {
  position: sticky;
  top: var(--space);
  align-self: start;
  height: calc(100cqh - var(--space) - var(--foot));
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 22px;
  user-select: none;
}

.has-cover.long .art {
  justify-content: flex-start;
  padding-top: 5px;
}

.has-cover.tall .art {
  position: static;
  height: auto;
}

.has-cover .caption {
  margin-bottom: 0;
}

.cover {
  display: block;
  flex: 0 1 auto;
  width: 100%;
  height: auto;
  min-height: 0;
  max-height: 70cqh;
  object-fit: contain;
  object-position: left top;
  background: no-repeat left top / contain;
}

.copy {
  width: 100%;
  max-width: 636px;
  justify-self: center;
}

.words {
  font-size: 18.5px;
  line-height: 1.91;
  letter-spacing: 0.012em;
  line-break: strict;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: text;
}

.words p {
  margin: 0 0 1.12em;
}

.words p:last-child {
  margin-bottom: 0;
}

.words ::selection {
  background: #d4a86961;
  color: var(--p-text);
}

/* 读到文末再滚回顶部太远，窄屏在末行下面也放一个返回 */
.end {
  display: none;
  margin-top: 20px;
  font-size: 14px;
  color: var(--accent-ink);
}

@media (max-width: 1170px) {
  .album-reader {
    --edge: 5vw;
    --space: 24px;
    --foot: 60px; /* 左栏贴近窗口左边，底下让开设置按钮 */
  }

  .words {
    font-size: 17.5px;
  }
}

@media (max-width: 960px) {
  .album-reader {
    --edge: 4vw;
    --space: 22px;
  }

  .has-cover .spread {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    column-gap: 4vw;
  }

  .name {
    font-size: 27px;
  }

  .words {
    font-size: 17px;
  }
}

/* 矮窗口：把高度留给正文 */
@media (max-height: 580px) {
  .album-reader {
    --space: 12px;
    --tail: 74px;
  }

  .bar-in {
    height: 44px;
  }

  .view {
    margin-top: 0;
  }

  .name {
    font-size: 24px;
  }

  .has-cover .art {
    gap: 12px;
  }

  .meta {
    margin-top: 3px;
  }

  .words {
    font-size: 16px;
  }
}

/* 窄屏：封面、标题、日期、正文排成一栏，一起滚动 */
@media (max-width: 680px) {
  .album-reader,
  .album-reader.has-cover {
    --edge: clamp(16px, 5.1vw, 28px);
    --width: 510px;
    --space: 4px;
  }

  .view {
    margin-top: 0;
  }

  .album-reader .spread {
    display: block;
    padding-bottom: var(--tail);
  }

  .has-cover .art,
  .has-cover.long .art {
    position: static;
    display: block;
    height: auto;
    padding-top: 0;
  }

  .cover {
    max-height: min(240px, 50cqh);
    margin-bottom: 16px;
    object-position: center;
    background-position: center;
  }

  .album-reader .caption {
    margin-bottom: 20px;
  }

  .name {
    font-size: 29px;
  }

  .meta {
    margin-top: 5px;
    font-size: 12px;
  }

  .words {
    line-height: 1.85;
  }

  .back {
    font-size: 15px;
    gap: 4px;
  }

  .end {
    display: inline-flex;
  }
}

/* 正文贴近左边时让开左下角的设置按钮：高窗口在底部留一条，矮窗口改留左边 */
@media (max-width: 760px) and (min-height: 481px) {
  .album-reader:not(.has-cover) {
    --foot: 28px;
    --tail: 28px;
  }

  .album-reader:not(.has-cover) .view {
    margin-bottom: 58px;
  }
}

@media (max-width: 680px) and (min-height: 481px) {
  .album-reader {
    --tail: 28px;
  }

  .view {
    margin-bottom: 58px;
  }
}

@media (max-width: 680px) and (max-height: 480px) {
  .album-reader .bar-in,
  .album-reader .spread {
    width: auto;
    max-width: none;
    margin-inline: 64px var(--edge);
  }
}

/* 名称最长 100 字：长名称用小一档的字，把高度留给封面 */
.name.lengthy {
  font-size: 21px;
  letter-spacing: 0.03em;
}

/* ---- 横幅封面 ----
   完整显示不裁切。没有那么扁的（2:1 上下）整组按高度收窄，第一屏总能看到标题和正文开头 */
@media (min-width: 681px) {
  .album-reader.pano .spread {
    max-width: min(var(--width), max(570px, calc(63cqh * var(--ratio))));
    grid-template-columns: minmax(0, 1fr) minmax(0, min(57%, 636px));
    row-gap: 36px;
  }

  .album-reader.pano .art {
    display: contents;
  }

  .album-reader.pano .cover {
    grid-column: 1 / -1;
    width: min(100%, calc(63cqh * var(--ratio))); /* 矮窗口里整组不再收窄，只收封面 */
    max-height: none;
  }

  /* 标题停在正文旁边，太长时跟着正文滚动 */
  .album-reader.pano .caption {
    position: sticky;
    top: var(--space);
    align-self: start;
  }

  .album-reader.pano.tall .caption {
    position: static;
  }
}

@media (min-width: 681px) and (max-width: 960px) {
  .album-reader.pano .spread {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    row-gap: 28px;
  }
}

/* 窄屏横幅贴着屏幕两边 */
@media (max-width: 680px) and (min-height: 481px) {
  .album-reader.pano .cover {
    width: calc(100% + 2 * var(--edge));
    max-width: none;
    margin-inline: calc(-1 * var(--edge));
  }
}

/* 只淡入纸面上的内容；纸面本身一开始就不透明，不会透出下面的照片 */
@media (prefers-reduced-motion: no-preference) {
  html:not([data-motion='low']) .spread {
    animation: reveal 0.16s ease-out;
  }
}

@keyframes reveal {
  from { opacity: 0.35; }
}
</style>
