<template>
  <div class="album" :class="{ leaving }">
    <!-- 相册抬头：顶栏下方独立一行。最左是「← 相册」回相册墙，「只看成片」开关在右侧 -->
    <header class="album-head">
      <RouterLink to="/albums" class="back-link" aria-label="返回相册墙" v-tooltip.bottom="'返回相册墙'">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
        <span>相册</span>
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

    <!-- 全貌画布：看图时也不卸载，查看器盖在上面，退出后画布还在原处 -->
    <AlbumCanvas v-if="days.length" ref="canvasRef" class="canvas-layer" :days="days" :only-edited="onlyEdited"
      @open="openPhoto" />

    <!-- 画布顶部渐隐：照片平移到抬头和导航下面时不和文字叠在一起 -->
    <div class="top-fade" aria-hidden="true"></div>

    <!-- 当前筛选下没有照片 -->
    <div v-if="!days.length" class="empty">
      <template v-if="photos.length">
        <p class="empty-title">这本相册还没有成片</p>
        <button type="button" class="text-btn" @click="onlyEdited = false">显示全部照片</button>
      </template>
      <p v-else class="empty-title">这本相册还是空的</p>
    </div>

    <!-- 看大图：通用查看器，底部换成带齿孔和换天分隔的胶片条 -->
    <PhotoViewer v-model:photo-id="viewerId" :photos="viewerPhotos" :open-from="openFrom" @exit="onViewerExit">
      <template #filmstrip="{ index, select }">
        <FilmReel :items="reelItems" :index="index" @select="select" />
      </template>
    </PhotoViewer>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册内页：全貌画布按天排开全部照片，点照片在通用查看器里看大图（胶片条换成相册的齿孔胶片）。
 * 只接收一组照片，不关心它们从哪来（相册接口、预览页按日期取的一段都可以）。
 */
import { computed, ref, watch } from 'vue'
import { RouterLink, onBeforeRouteLeave } from 'vue-router'
import type { Photo } from '../../stores/photos'
import AlbumCanvas from './AlbumCanvas.vue'
import FilmReel from '../portfolio/FilmReel.vue'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import { groupAlbumDays } from '../../utils/albumDays'
import { inPortfolio } from '../../utils/portfolio'
import { useViewerExit } from '../../composables/viewerExit'
import { useMotion } from '../../composables/motion'

const props = defineProps<{
  photos: Photo[]
  title: string
}>()

// ---- 只看成片：选择记在本机，所有相册通用 ----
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

// ---- 看大图 ----
// 打开时把当前筛选下的顺序（按天）记下来，看图期间列表固定：在查看器里取消成片、移出相册，
// 这一张也不会从胶片条里消失，退出后画布再按最新数据排
interface ReelEntry { photo: Photo; dateLabel: string; divider?: string }
const viewerId = ref<string | null>(null)
const entries = ref<ReelEntry[]>([])
const openFrom = ref<{ x: number; y: number; w: number; h: number } | null>(null)

function snapshot(): ReelEntry[] {
  const out: ReelEntry[] = []
  days.value.forEach((d, di) => d.photos.forEach((p, i) => {
    out.push({ photo: p, dateLabel: d.dateLabel, divider: di > 0 && i === 0 ? d.dateLabel.slice(5) : undefined })
  }))
  return out
}

// 照片对象以最新数据为准（如修改了地点），已不在本相册的沿用打开时的那份
const byId = computed(() => new Map(props.photos.map((p) => [p.id, p])))
const viewerPhotos = computed(() => entries.value.map((e) => byId.value.get(e.photo.id) ?? e.photo))

// 胶片栏：每天第一张前加竖排的月.日分隔（第一天不加）
const reelItems = computed(() => entries.value.map((e, i) => {
  const p = viewerPhotos.value[i]
  return {
    id: p.id,
    thumb: p.thumbnailUrl,
    label: `${e.dateLabel} ${p.locationName || p.city || ''}`.trim(),
    divider: e.divider,
  }
}))

function openPhoto(id: string, rect: { x: number; y: number; w: number; h: number } | null) {
  entries.value = snapshot()
  openFrom.value = rect
  viewerId.value = id
}

// ---- 退出看图：按设置定位到最后看的那张，或留在原处 ----
const canvasRef = ref<InstanceType<typeof AlbumCanvas> | null>(null)
const { albumExitBehavior } = useViewerExit()

function onViewerExit(lastId: string) {
  if (albumExitBehavior.value !== 'follow') return
  // 等查看器开始淡出再移动画布，动画在它下面进行
  requestAnimationFrame(() => canvasRef.value?.focusPhoto(lastId))
}

watch(viewerId, (id) => {
  if (id) return
  entries.value = []
  openFrom.value = null
})

// ---- 进出相册页的景深过渡：进入时由虚到实（CSS 动画），离开时先轻轻退焦再跳转；低动效时直接切换 ----
const { isLow } = useMotion()
const leaving = ref(false)
const LEAVE_MS = 220
onBeforeRouteLeave(() => {
  if (isLow.value || leaving.value) return true
  leaving.value = true
  return new Promise<boolean>((resolve) => setTimeout(() => resolve(true), LEAVE_MS))
})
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
  animation: album-focus-in 0.5s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}

/* 景深：进入时从略放大、失焦对到清晰；离开时略缩小并退焦 */
@keyframes album-focus-in {
  from { opacity: 0; transform: scale(1.025); filter: blur(4px); }
  to { opacity: 1; transform: none; filter: none; }
}

.album.leaving {
  animation: album-focus-out 0.22s ease-in both;
  pointer-events: none;
}

@keyframes album-focus-out {
  from { opacity: 1; transform: none; filter: none; }
  to { opacity: 0; transform: scale(0.985); filter: blur(5px); }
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

/* 最左的「← 相册」：箭头 + 文字的返回链接，可点区域高 32px；左移 6px 让箭头和下面的分隔线左端对齐 */
.back-link {
  flex: none;
  height: 32px;
  margin: 0 -8px 0 -6px; /* 和标题的距离收到 16px */
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 6px;
  color: var(--p-muted);
  font-size: 14px;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.2s ease;
}

.back-link svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.2s ease;
}

.back-link:hover {
  color: var(--p-text);
}

.back-link:hover svg {
  transform: translateX(-2px);
}

.back-link:focus-visible {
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

  /* 窄屏：摘要换到标题下面一行 */
  .head-main {
    flex-wrap: wrap;
    row-gap: 4px;
    column-gap: 16px;
  }

  .album-sub {
    flex-basis: 100%;
  }
}

html[data-motion='low'] .album {
  animation: none;
}

html[data-motion='low'] .back-link,
html[data-motion='low'] .back-link svg,
html[data-motion='low'] .only-toggle .track,
html[data-motion='low'] .only-toggle .knob {
  transition: none;
}
</style>
