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
      <!-- 夜景光圈和气泡群组共用：代表缩略图、地点和总数 -->
      <component v-if="spot" :is="card?.touch ? 'button' : 'div'" class="single-preview spot-card"
        :class="{ 'bubble-card': !card }" :aria-label="card?.label"
        @click="(!card || card.touch) && emit('open', undefined, $event)">
        <div class="spot-images" :data-count="spot.thumbs.length">
          <template v-for="p in spot.thumbs" :key="p.id">
            <img v-if="card" :src="p.thumbnailUrl" alt="" />
            <button v-else type="button" :aria-label="ui('查看第 {0} 张照片', photos.findIndex(x => x.id === p.id) + 1)"
              @click.stop="emit('open', p.id, $event)">
              <img :src="p.thumbnailUrl" alt="" />
            </button>
          </template>
        </div>
        <component :is="card ? 'div' : 'button'" class="spot-label" :aria-label="card ? undefined : spot.label">
          <span v-tooltip.overflow="card ? '' : spot.name">{{ spot.name }}</span><b>{{ spot.count }}</b>
        </component>
      </component>

      <!-- 单个照片：显示详细预览 -->
      <button v-else-if="marker" type="button" class="single-preview" :aria-label="marker.title || ui('照片查看')"
        @click="emit('open', marker.id, $event)">
        <div class="preview-image-container">
          <img
            :src="marker.thumbnailUrl"
            :alt="marker.title || (isEnglish ? 'Photo' : '照片')"
            class="preview-image"
            loading="lazy"
          />
        </div>
        <div class="preview-info">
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
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../composables/uiText'
import { ref, computed, nextTick, watchPostEffect } from 'vue'
import { computePosition, flip, shift, offset as floatingOffset, autoUpdate } from '@floating-ui/dom'
import type { PhotoMarker } from '../utils/clustering'

/** 拼图卡片的内容。夜景光圈和气泡群组共用 */
export interface SpotCard { label: string; name: string; count: string; thumbs: PhotoMarker[] }

const emit = defineEmits<{
  open: [id?: string, event?: MouseEvent]
  dismiss: []
  hold: []
  leave: []
}>()
interface Props {
  card?: SpotCard & { x: number; y: number; width: number; height: number; scale: number; touch: boolean } // 夜景光圈
  group?: SpotCard // 气泡群组，整卡可点，小图各自可点
  photos?: PhotoMarker[] // 群组的全部照片，按查看器里的顺序
  marker?: PhotoMarker // 单张
  anchor?: HTMLElement
}

const props = withDefaults(defineProps<Props>(), { photos: () => [] })
const spot = computed(() => props.card ?? props.group)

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
html.dark .single-preview:not(.spot-card),
html.dark .single-preview.bubble-card {
  background: rgba(30, 30, 30, 0.98);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3),
              0 2px 8px rgba(0, 0, 0, 0.2),
              inset 0 0 0 1px rgba(255, 255, 255, 0.1);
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

@media (max-height: 700px) and (max-width: 550px) {
  .preview-image-container { height: 134px; }
}
/* 横屏时给标记上下留出能放下整张预览的空间，避免翻到侧边挡住同排气泡。 */
@media (max-height: 500px) and (min-width: 550px) {
  .single-preview:not(.spot-card) { display: flex; align-items: center; }
  .preview-info { min-width: 0; padding: 6px 10px; }
  .preview-image-container { flex: none; width: 112px; height: 84px; }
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
.spot-images[data-count="3"] > :first-child { grid-row: span 2; }
.spot-images[data-count="4"] > :first-child { grid-row: span 3; }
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

/* 标准和卫星的群组：排版与夜景相同，颜色跟随日夜，与单张预览一致。 */
.single-preview.bubble-card {
  width: min(292px, calc(100vw - 16px));
  height: auto;
  background: rgba(255, 255, 255, 0.98);
  color: #1a1a1a;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08);
}
.bubble-card .spot-images button { min-width: 0; min-height: 0; padding: 0; overflow: hidden; background: #f5f5f5; }
.bubble-card .spot-images button:focus-visible { outline-offset: -2px; }
.bubble-card .spot-images img { transition: transform 0.2s ease; }
.bubble-card .spot-images button:hover img { transform: scale(1.06); }
.bubble-card .spot-label { width: 100%; background: none; border-radius: 10px; }
.bubble-card .spot-label:focus-visible { outline-offset: -2px; }
.bubble-card .spot-label b { color: #666; }
html.dark .bubble-card { color: #f5f5f5; }
html.dark .bubble-card .spot-images button { background: #2a2a2a; }
html.dark .bubble-card .spot-label b { color: #aaa; }
html[data-motion="low"] .bubble-card .spot-images img { transition: none; }
/* 横屏高度不够叠放三张小图，改排成一行。 */
@media (max-height: 500px) and (min-width: 550px) {
  .bubble-card .spot-images { height: 84px; grid-template: minmax(0, 1fr) / 2.35fr; grid-auto-columns: 1fr; grid-auto-flow: column; }
  .bubble-card .spot-images > :first-child { grid-row: auto; }
  .bubble-card .spot-label { padding: 6px 8px; }
}
</style>
