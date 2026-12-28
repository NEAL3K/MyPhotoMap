<template>
  <Teleport to="body">
    <div ref="floatingRef" class="hover-card-wrapper" :class="{ 'ring-preview': card && !card.touch }"
      :data-side="side"
      :style="card ? { left: card.x + 'px', top: card.y + 'px',
        width: card.width + 'px', height: card.height + 'px', transformOrigin: 'top left',
        transform: 'scale(' + card.scale + ')' } : floatingStyles"
      @pointerenter="!card && emit('hold')" @pointerleave="!card && emit('leave')"
      @keydown.esc.stop="emit('dismiss')" @keydown.tab="onTab"
      @click.stop @dblclick.stop @wheel.stop.prevent>
      <!-- 聚合点：显示缩略图网格 -->
      <div v-if="isCluster && clusteredPhotos?.length" class="cluster-preview">
        <div class="thumbnail-grid">
          <button type="button"
            v-for="(photo, index) in displayPhotos"
            :key="photo.id"
            class="thumbnail-item"
            :aria-label="ui('查看第 {0} 张照片', index + 1)"
            @click="emit('open', photo.id, $event)"
            :style="{ animationDelay: `${index * 50}ms` }"
          >
            <img
              :src="photo.thumbnailUrl"
              :alt="photo.title || (isEnglish ? 'Photo' : '照片')"
              class="thumbnail-image"
              loading="lazy"
            />
          </button>
        </div>
        <button type="button" class="view-group" :aria-label="ui('查看这 {0}', photoCountText(clusteredPhotos.length))" @click="emit('open', undefined, $event)">
          <span v-if="remainingCount > 0" class="more-indicator">+{{ photoCountText(remainingCount, '张照片') }}</span>
          <span>{{ ui('查看这 {0}', photoCountText(clusteredPhotos.length)) }}</span>
        </button>
      </div>

      <!-- 单个照片：显示详细预览 -->
      <component v-else-if="marker" :is="!card || card.touch ? 'button' : 'div'" class="single-preview"
        :class="{ 'spot-card': card }" :aria-label="card?.label || marker.title || ui('照片查看')"
        @click="(!card || card.touch) && emit('open', marker.id, $event)">
        <div v-if="card" class="spot-images" :data-count="card.thumbs.length">
          <img v-for="p in card.thumbs" :key="p.id" :src="p.thumbnailUrl" alt="" />
        </div>
        <div v-else class="preview-image-container">
          <img
            :src="marker.thumbnailUrl"
            :alt="marker.title || (isEnglish ? 'Photo' : '照片')"
            class="preview-image"
            loading="lazy"
          />
        </div>
        <div v-if="card" class="spot-label"><span>{{ card.name }}</span><b>{{ card.count }}</b></div>
        <div v-else class="preview-info">
          <h3 v-if="marker.title" class="preview-title">{{ marker.title }}</h3>
          <div class="preview-meta">
            <div v-if="marker.city" class="meta-item">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
                <circle cx="12" cy="10" r="3"/>
              </svg>
              <span>{{ marker.city }}</span>
            </div>
            <div v-if="marker.localDay" class="meta-item">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                <line x1="16" y1="2" x2="16" y2="6"/>
                <line x1="8" y1="2" x2="8" y2="6"/>
                <line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
              <span>{{ formatDate(marker.localDay) }}</span>
            </div>
          </div>
        </div>
      </component>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ui, isEnglish, photoCountText } from '../composables/uiText'
import { ref, computed, nextTick, watchPostEffect } from 'vue'
import { computePosition, flip, shift, offset as floatingOffset, autoUpdate } from '@floating-ui/dom'
import type { PhotoMarker } from '../utils/clustering'

const emit = defineEmits<{
  open: [id?: string, event?: MouseEvent]
  dismiss: []
  hold: []
  leave: []
}>()
interface Props {
  card?: { x: number; y: number; width: number; height: number; scale: number; label: string; name: string; count: string; thumbs: PhotoMarker[]; touch: boolean }
  marker?: PhotoMarker
  isCluster?: boolean
  clusteredPhotos?: PhotoMarker[]
  anchor?: HTMLElement
  maxThumbnails?: number
}

const props = withDefaults(defineProps<Props>(), {
  maxThumbnails: 6,
  isCluster: false,
})

const floatingRef = ref<HTMLElement>()
const floatingStyles = ref<Record<string, string>>({ visibility: 'hidden' })
const side = ref('')
let waitingForFocus = false
function focusFirst() {
  waitingForFocus = !!floatingStyles.value.visibility
  if (!waitingForFocus) floatingRef.value?.querySelector('button')?.focus({ preventScroll: true })
}
defineExpose({ focusFirst })

// Teleport 到 body，Tab 离开时先回到气泡，再按原地图顺序移动焦点。
function onTab(e: KeyboardEvent) {
  const buttons = floatingRef.value?.querySelectorAll('button')
  if (!props.anchor || !buttons || e.target !== buttons[e.shiftKey ? 0 : buttons.length - 1]) return
  if (e.shiftKey) e.preventDefault()
  emit('dismiss')
}

// 显示的照片列表（最多 maxThumbnails 张）
const displayPhotos = computed(() => {
  if (!props.clusteredPhotos?.length) return []
  return props.clusteredPhotos.slice(0, props.maxThumbnails)
})

// 剩余照片数量
const remainingCount = computed(() => {
  if (!props.clusteredPhotos?.length) return 0
  return Math.max(0, props.clusteredPhotos.length - props.maxThumbnails)
})

// 格式化拍摄日（YYYY-MM-DD，已按拍摄地时间算好）
const formatDate = (day?: string) => {
  if (!day) return ''
  const date = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  return date.toLocaleDateString(isEnglish.value ? 'en-US' : 'zh-CN', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
}

// 只有标准和卫星需要跟随气泡。夜景仍由光圈给出位置和比例。
watchPostEffect(cleanup => {
  const anchor = props.anchor, el = floatingRef.value
  if (!anchor || !el) return
  const padding = { top: 76, bottom: 8, left: 8, right: 8 }
  let active = true
  const stop = autoUpdate(anchor, el, async () => {
    const { x, y, placement } = await computePosition(anchor, el, {
      strategy: 'fixed',
      placement: 'top',
      middleware: [
        floatingOffset(12),
        flip({ fallbackPlacements: ['bottom', 'right', 'left'], crossAxis: false, padding }),
        shift({ padding, crossAxis: true }),
      ],
    })
    if (!active) return
    side.value = placement
    floatingStyles.value = { left: x + 'px', top: y + 'px' }
    if (waitingForFocus) void nextTick(focusFirst)
  })
  cleanup(() => { active = false; stop() })
})
</script>

<style scoped>
/* 把 12px 间隙也纳入指针停留区，慢慢移入不依赖计时器。 */
.hover-card-wrapper::before { content: ''; position: absolute; }
[data-side="top"]::before { inset: 100% 0 -12px; }
[data-side="bottom"]::before { inset: -12px 0 100%; }
[data-side="left"]::before { inset: 0 -12px 0 100%; }
[data-side="right"]::before { inset: 0 100% 0 -12px; }
.hover-card-wrapper button { cursor: pointer; border: none; text-align: left; }
.hover-card-wrapper button:focus-visible { outline: 2px solid #007aff; outline-offset: 2px; }
.view-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  min-height: 32px;
  background: transparent;
  font-size: 14px;
  color: #171717;
  padding: 0;
}
.view-group span:last-child { margin-left: auto; }
.view-group:hover span:last-child { text-decoration: underline; }
.thumbnail-item { min-width: 0; padding: 0; }
.single-preview:not(.spot-card) { display: block; padding: 0; }
.preview-title, .meta-item span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

/* 悬浮框使用 fixed 定位（Teleport 到 body），由 JS 动态计算位置 */
.hover-card-wrapper {
  position: fixed;
  z-index: 30; /* 高于地图，低于查看器和对话框 */
  pointer-events: auto;
  will-change: transform, opacity;
  /* 位置完全由 JS 动态计算 */
  top: 0;
  left: 0;
}

/* 聚合点预览 */
.cluster-preview {
  background: rgba(255, 255, 255, 0.98);
  backdrop-filter: blur(20px);
  border-radius: 16px;
  padding: 12px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12),
              0 2px 8px rgba(0, 0, 0, 0.08),
              inset 0 0 0 1px rgba(255, 255, 255, 0.9);
  width: min(264px, calc(100vw - 16px));
  max-width: 280px;
}

.thumbnail-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}

.thumbnail-item {
  position: relative;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  background: #f5f5f5;
  animation: thumbnailFadeIn 0.3s ease-out both;
}

@keyframes thumbnailFadeIn {
  from {
    opacity: 0;
    transform: scale(0.8);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.thumbnail-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
  transition: transform 0.2s ease;
}

.thumbnail-item:hover .thumbnail-image {
  transform: scale(1.1);
}

.more-indicator {
  text-align: center;
  font-size: 12px;
  color: #666;
  font-weight: 500;
  padding: 4px 0;
}

/* 单个照片预览 */
.single-preview {
  background: rgba(255, 255, 255, 0.98);
  backdrop-filter: blur(20px);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12),
              0 2px 8px rgba(0, 0, 0, 0.08),
              inset 0 0 0 1px rgba(255, 255, 255, 0.9);
  width: min(280px, calc(100vw - 16px));
  max-width: 320px;
}

.preview-image-container {
  position: relative;
  height: 180px;
  overflow: hidden;
  background: #f5f5f5;
}

.preview-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}

.preview-info {
  padding: 12px 16px;
}

.preview-title {
  font-size: 16px;
  font-weight: 600;
  color: #1a1a1a;
  margin: 0 0 8px 0;
  line-height: 1.4;
}

.preview-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.meta-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #666;
}

.meta-item svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  opacity: 0.7;
}

/* 深色模式 */
html.dark .cluster-preview,
html.dark .single-preview:not(.spot-card) {
  background: rgba(30, 30, 30, 0.98);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3),
              0 2px 8px rgba(0, 0, 0, 0.2),
              inset 0 0 0 1px rgba(255, 255, 255, 0.1);
}

html.dark .thumbnail-item {
  background: #2a2a2a;
}

html.dark .view-group { color: #f5f5f5; }
html.dark .more-indicator {
  color: #aaa;
}

html.dark .preview-image-container {
  background: #2a2a2a;
}

html.dark .preview-title {
  color: #f5f5f5;
}

html.dark .meta-item {
  color: #aaa;
}

html[data-motion="low"] .thumbnail-item { animation: none; }
html[data-motion="low"] .thumbnail-image { transition: none; }
@media (max-height: 700px) and (max-width: 550px) {
  .preview-image-container { height: 134px; }
}
/* 横屏时给标记上下留出能放下整张预览的空间，避免翻到侧边挡住同排气泡。 */
@media (max-height: 500px) and (min-width: 550px) {
  .single-preview:not(.spot-card) { display: flex; align-items: center; }
  .preview-info { min-width: 0; padding: 6px 10px; }
  .preview-image-container { flex: none; width: 112px; height: 84px; }
  .cluster-preview { width: 300px; max-width: none; padding: 6px 8px 4px; }
  .thumbnail-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 4px; margin-bottom: 2px; }
  .view-group { padding: 0 2px; }
}

.single-preview.spot-card {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 6px;
  border: 0;
  background: #111a2c;
  backdrop-filter: none;
  color: #fff4da;
  cursor: pointer;
  box-shadow: 0 14px 40px #000b, 0 0 0 1px #ffffff1a;
}
.spot-card:focus-visible { outline: 2px solid white; }
.hover-card-wrapper.ring-preview { pointer-events: none; }
.spot-images {
  display: grid;
  gap: 4px;
  height: 168px;
  grid-template-columns: 2.35fr 1fr;
  grid-auto-rows: minmax(0, 1fr);
  border-radius: 11px;
  overflow: hidden;
}
.spot-images[data-count="1"] { grid-template-columns: 1fr; }
.spot-images[data-count="2"] { grid-template-columns: 1.5fr 1fr; }
.spot-images[data-count="3"] img:first-child { grid-row: span 2; }
.spot-images[data-count="4"] img:first-child { grid-row: span 3; }
.spot-images img { width: 100%; height: 100%; min-height: 0; min-width: 0; object-fit: cover; }
.spot-label {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 8px 8px;
  font-size: 16px;
  line-height: 20px;
  white-space: nowrap;
}
.spot-label span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.spot-label b { flex: none; color: #ffce85; font-variant-numeric: tabular-nums; font-weight: 500; }
</style>
