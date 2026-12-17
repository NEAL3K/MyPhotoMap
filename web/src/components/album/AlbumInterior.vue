<template>
  <div class="album">
    <!-- 相册抬头：顶栏下方独立一行，两种视图共用。最左是返回箭头（全貌画布回相册墙，单幅页回全貌），「只看成片」开关在右侧 -->
    <header class="album-head">
      <button v-if="mode === 'single'" key="to-canvas" type="button" class="back-btn" aria-label="返回全貌"
        title="返回全貌（Esc）" @click="backToCanvas">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
      </button>
      <RouterLink v-else key="to-wall" to="/albums" class="back-btn" aria-label="返回相册" title="返回相册">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
      </RouterLink>
      <div class="head-main">
        <h1 class="album-title">{{ title }}</h1>
        <p class="album-sub">{{ summary }}</p>
      </div>
      <button type="button" class="only-toggle" role="switch" :aria-checked="onlyEdited"
        @click="onlyEdited = !onlyEdited">
        <span class="track" aria-hidden="true"><span class="knob"></span></span>
        <span class="only-text">只看成片</span>
      </button>
    </header>

    <!-- 全貌画布：单幅时只隐藏不卸载，回来时位置和缩放不变 -->
    <Transition name="view">
      <AlbumCanvas v-show="mode === 'canvas' && days.length" class="canvas-layer" :days="days"
        :only-edited="onlyEdited" :active="mode === 'canvas'" @open="openPhoto" />
    </Transition>

    <!-- 画布顶部渐隐：照片平移到抬头和导航下面时不和文字叠在一起 -->
    <div v-show="mode === 'canvas'" class="top-fade" aria-hidden="true"></div>

    <!-- 当前筛选下没有照片 -->
    <div v-if="mode === 'canvas' && !days.length" class="empty">
      <template v-if="photos.length">
        <p class="empty-title">这本相册还没有成片</p>
        <button type="button" class="text-btn" @click="onlyEdited = false">显示全部照片</button>
      </template>
      <p v-else class="empty-title">这本相册还是空的</p>
    </div>

    <!-- 单幅页 -->
    <Transition name="view">
      <div v-if="mode === 'single' && works.length" class="single">
        <main class="hero">
          <WorkStage :works="works" :index="index" @next="go(1)">
            <template #foot>
              <div class="label-foot">
                <div class="nav-row">
                  <span class="counter">{{ pad(index + 1, 2) }} / {{ pad(works.length, 2) }}</span>
                  <button class="text-btn" :disabled="works.length < 2" @click="go(-1)">← 上一幅</button>
                  <button class="text-btn" :disabled="works.length < 2" @click="go(1)">下一幅 →</button>
                </div>
                <p class="readout">{{ readout }}</p>
              </div>
            </template>
          </WorkStage>
        </main>
        <FilmReel :items="reelItems" :index="index" @select="index = $event" />
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册内页（方案 D）：先看全貌画布，点照片放大进入单幅页，Esc 回到画布原来的位置。
 * 只接收一组照片，不关心它们从哪来（相册接口、预览页按日期取的一段都可以）。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Photo } from '../../stores/photos'
import AlbumCanvas from './AlbumCanvas.vue'
import WorkStage from '../portfolio/WorkStage.vue'
import FilmReel from '../portfolio/FilmReel.vue'
import { groupAlbumDays } from '../../utils/albumDays'
import { describe, pad, type Work } from '../../utils/workLabel'
import { inPortfolio } from '../../utils/portfolio'
import { exifOffset, parseOffsetMinutes } from '../../utils/localDay'

const props = defineProps<{
  photos: Photo[]
  title: string
}>()

// ---- 只看成片：画布和单幅共用，选择记在本机，所有相册通用 ----
const ONLY_KEY = 'album-only-edited'
const onlyEdited = ref(false)
try { onlyEdited.value = localStorage.getItem(ONLY_KEY) === '1' } catch { /* 读不到就默认显示全部 */ }
watch(onlyEdited, (v) => {
  try { localStorage.setItem(ONLY_KEY, v ? '1' : '0') } catch { /* 忽略 */ }
})

const allDays = computed(() => groupAlbumDays(props.photos, false))
const days = computed(() => groupAlbumDays(props.photos, onlyEdited.value))
const editedTotal = computed(() => props.photos.filter(inPortfolio).length)

const summary = computed(() => {
  const n = props.photos.length
  const d = allDays.value
  const range = d.length ? (d.length > 1 ? `${d[0].dateLabel} – ${d[d.length - 1].dateLabel}` : d[0].dateLabel) : ''
  return [range, `${d.length} 天`, `${n} 张`, `成片 ${editedTotal.value}`].filter(Boolean).join(' · ')
})

// 展签底部读数：栏宽有限，不写日期范围
const readout = computed(() => `${props.photos.length} 张 · 成片 ${editedTotal.value} · ${allDays.value.length} 天`)

// ---- 单幅页的作品列表：按天展开，展签编号写成「第几天 · 当地时刻」 ----
function localTime(p: Photo): string {
  if (!p.dateTaken) return ''
  const date = new Date(p.dateTaken)
  if (isNaN(date.getTime())) return ''
  const min = parseOffsetMinutes(exifOffset(p.exif))
  if (min != null) {
    const t = new Date(date.getTime() + min * 60_000)
    return `${pad(t.getUTCHours(), 2)}:${pad(t.getUTCMinutes(), 2)}`
  }
  return `${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}`
}

// 天序号按整本相册算，筛选成片后「第几天」不变
const dayNo = computed(() => new Map(allDays.value.map((d, i) => [d.key, i + 1])))

const works = computed<Work[]>(() => days.value.flatMap((d) =>
  d.photos.map((p) => {
    const t = localTime(p)
    return describe(p, `第 ${dayNo.value.get(d.key)} 天${t ? ` · ${t}` : ''}`)
  })))

// 胶片栏：每天第一张前加日期分隔（第一天不加）
const reelItems = computed(() => {
  const out: { id: string; thumb?: string; label: string; divider?: string }[] = []
  days.value.forEach((d, di) => d.photos.forEach((p, i) => {
    out.push({
      id: p.id,
      thumb: p.thumbnailUrl,
      label: `${d.dateLabel} ${p.locationName || p.city || ''}`.trim(),
      divider: di > 0 && i === 0 ? d.dateLabel.slice(5) : undefined,
    })
  }))
  return out
})

// ---- 视图与当前位置 ----
// 当前这张记 id 而不是序号，切换「只看成片」后还能找回位置
const mode = ref<'canvas' | 'single'>('canvas')
const currentId = ref<string | null>(null)

const index = computed<number>({
  get: () => Math.max(0, works.value.findIndex((w) => w.photo.id === currentId.value)),
  set: (i) => { currentId.value = works.value[i]?.photo.id ?? null },
})

function openPhoto(id: string) {
  currentId.value = id
  mode.value = 'single'
}

function backToCanvas() {
  mode.value = 'canvas'
}

function go(delta: number) {
  const n = works.value.length
  if (n < 2) return
  index.value = (index.value + delta + n) % n
}

// 开关切换后当前这张不在列表里（打开「只看成片」时它是直出）：定位到拍摄时间最近的一张；一张都没有就回到画布
watch(works, (list) => {
  if (mode.value !== 'single') return
  if (!list.length) {
    mode.value = 'canvas'
    return
  }
  if (list.some((w) => w.photo.id === currentId.value)) return
  const cur = props.photos.find((p) => p.id === currentId.value)
  const t0 = cur?.dateTaken ? new Date(cur.dateTaken).getTime() : NaN
  let best = list[0]
  if (!isNaN(t0)) {
    let bestD = Infinity
    for (const w of list) {
      const t = w.photo.dateTaken ? new Date(w.photo.dateTaken).getTime() : NaN
      const dist = isNaN(t) ? Infinity : Math.abs(t - t0)
      if (dist < bestD) { bestD = dist; best = w }
    }
  }
  currentId.value = best.photo.id
})

function onKeydown(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  if (mode.value !== 'single') return
  if (e.key === 'Escape') backToCanvas()
  else if (e.key === 'ArrowLeft') go(-1)
  else if (e.key === 'ArrowRight') go(1)
  else return
  e.preventDefault()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.album {
  /* 抬头的上下沿：顶栏高 76px，抬头紧贴在它下方。画布渐隐、小地图、单幅页留白、适应视图都以下沿为准 */
  --album-head-top: 76px;
  --album-head-bottom: 124px; /* AlbumCanvas 也读它，算适应视图的顶部留白；只写纯 px 值 */
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.canvas-layer {
  position: absolute;
  inset: 0;
}

.top-fade {
  position: absolute;
  z-index: 4;
  top: 0;
  left: 0;
  right: 0;
  height: calc(var(--album-head-bottom) + 28px);
  background: linear-gradient(var(--p-bg) var(--album-head-bottom), transparent);
  pointer-events: none;
}

/* ---- 抬头 ---- */
.album-head {
  position: absolute;
  z-index: 5;
  top: var(--album-head-top);
  /* 和相册墙内容区同宽同对齐（styles.css 的 --page-inset），分隔线也随之收短 */
  left: var(--page-inset);
  right: calc(var(--page-inset) + var(--scrollbar-w));
  box-sizing: border-box;
  height: calc(var(--album-head-bottom) - var(--album-head-top));
  display: flex;
  align-items: center;
  gap: 24px;
  border-bottom: 1px solid var(--p-line);
}

/* 最左的返回箭头：纯图标，点击区域 32px，左移 6px 让箭头本身和下面的分隔线左端对齐 */
.back-btn {
  flex: none;
  width: 32px;
  height: 32px;
  margin: 0 -12px 0 -6px; /* 和标题的距离收到 12px */
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--p-text);
  text-decoration: none;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.back-btn svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.back-btn:hover {
  opacity: 0.6;
}

.back-btn:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

/* 中间：标题、摘要按基线排成一行；撑满剩余宽度，把开关推到右侧 */
.head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 20px;
}

.album-title {
  margin: 0;
  min-width: 0;
  flex: 0 1 auto;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.album-sub {
  margin: 0;
  min-width: 0;
  flex: 0 1000 auto; /* 空间不够时先截摘要，再截标题 */
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--p-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.text-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.2s ease;
}

.text-btn:hover {
  opacity: 0.6;
}

.text-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* 展签底部 */
.label-foot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 14px;
}

.nav-row {
  display: flex;
  align-items: baseline;
  gap: 18px;
  flex-wrap: wrap;
}

.counter {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--p-muted);
}

.readout {
  margin: 10px 0 0;
  padding-top: 14px;
  align-self: stretch;
  border-top: 1px solid var(--p-line);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--p-muted);
}

/* 「只看成片」开关 */
.only-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  cursor: pointer;
}

.only-toggle .track {
  position: relative;
  width: 26px;
  height: 14px;
  border-radius: 7px;
  border: 1px solid var(--p-line);
  background: transparent;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.only-toggle .knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--p-muted);
  transition: transform 0.2s ease, background-color 0.2s ease;
}

.only-toggle[aria-checked='true'] .track {
  background: var(--p-text);
  border-color: var(--p-text);
}

.only-toggle[aria-checked='true'] .knob {
  transform: translateX(12px);
  background: var(--p-bg);
}

.only-text {
  font-size: 13px;
  white-space: nowrap;
}

.only-toggle:hover .only-text {
  opacity: 0.6;
}

/* ---- 单幅页：大图 + 展签的网格与胶片栏 ---- */
.single {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  background: var(--p-bg);
}

.hero {
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  padding: calc(var(--album-head-bottom) + 28px) 5vw 32px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 56px;
}

/* 视图切换：新视图淡入，旧视图立即撤下 */
.view-enter-active {
  transition: opacity 0.35s ease;
}

.view-enter-from {
  opacity: 0;
}

.view-leave-active {
  display: none;
}

/* ---- 空状态 ---- */
.empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.empty-title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
}

@media (max-width: 900px) {
  .album {
    --album-head-bottom: 148px;
  }

  .album-head {
    gap: 16px;
  }

  .back-btn {
    margin-right: -4px;
  }

  /* 窄屏：摘要换到标题下面一行 */
  .head-main {
    flex-wrap: wrap;
    row-gap: 4px;
    column-gap: 16px;
  }

  .album-sub {
    flex-basis: 100%;
  }

  .hero {
    padding: calc(var(--album-head-bottom) + 20px) 20px 32px;
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
    overflow-y: auto;
  }
}

:global(html[data-motion='low']) .view-enter-active,
:global(html[data-motion='low']) .only-toggle .track,
:global(html[data-motion='low']) .only-toggle .knob {
  transition: none;
}
</style>
