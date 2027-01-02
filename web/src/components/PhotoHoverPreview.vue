<template>
  <Teleport to="body">
    <div ref="floatingRef" class="hover-card-wrapper" :class="{ 'ring-preview': card && !card.touch }"
      :data-side="side"
      :style="card ? { left: card.x + 'px', top: card.y + 'px',
        width: card.width + 'px', height: card.height + 'px', transformOrigin: 'top left',
        transform: 'scale(' + card.scale + ')' } : floatingStyles"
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

      <!-- 单张：大图和地名，查不到地名时只有大图 -->
      <button v-else-if="marker" type="button" class="single-preview" :aria-label="place || ui('照片查看')"
        @click="emit('open', marker.id, $event)">
        <div class="preview-image-container">
          <!-- 单张气泡已加载迷你图，普通图就绪前继续显示它。 -->
          <img v-if="backdrop" :src="backdrop" alt="" class="preview-image preview-backdrop" />
          <img :src="marker.thumbnailUrl" alt="" class="preview-image" />
        </div>
        <div v-if="place" v-tooltip.overflow="place" class="preview-place">{{ place }}</div>
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ui } from '../composables/uiText'
import { ref, computed, nextTick, watchPostEffect } from 'vue'
import { computePosition, flip, shift, offset as floatingOffset, autoUpdate } from '@floating-ui/dom'
import type { PhotoMarker } from '../utils/clustering'

/** 拼图卡片的内容。夜景光圈和气泡群组共用 */
export interface SpotCard { label: string; name: string; count: string; thumbs: PhotoMarker[] }

const emit = defineEmits<{
  open: [id?: string, event?: MouseEvent]
  dismiss: []
}>()
interface Props {
  card?: SpotCard & { x: number; y: number; width: number; height: number; scale: number; touch: boolean } // 夜景光圈
  group?: SpotCard // 气泡群组，整卡可点，小图各自可点
  photos?: PhotoMarker[] // 群组的全部照片，按查看器里的顺序
  marker?: PhotoMarker // 单张
  place?: string // 单张的地名
  anchor?: HTMLElement
}

const props = withDefaults(defineProps<Props>(), { photos: () => [] })
const backdrop = computed(() => {
  const mini = props.marker?.miniThumbnailUrl
  const icon = props.anchor?.querySelector('img')
  return mini && icon?.naturalWidth && icon.getAttribute('src') === mini ? mini : undefined
})
const spot = computed(() => props.card ?? props.group)

const floatingRef = ref<HTMLElement>()
const floatingStyles = ref<Record<string, string>>({ visibility: 'hidden' })
const side = ref('')
let waitingForFocus = false
function focusFirst() {
  waitingForFocus = !!floatingStyles.value.visibility
  if (!waitingForFocus) floatingRef.value?.querySelector('button')?.focus({ preventScroll: true })
}
const positioned = () => floatingStyles.value.visibility ? undefined : floatingRef.value
defineExpose({ focusFirst, element: positioned })

// Teleport 到 body，Tab 离开时先回到气泡，再按原地图顺序移动焦点。
function onTab(e: KeyboardEvent) {
  const buttons = floatingRef.value?.querySelectorAll('button')
  if (!props.anchor || !buttons || e.target !== buttons[e.shiftKey ? 0 : buttons.length - 1]) return
  if (e.shiftKey) e.preventDefault()
  emit('dismiss')
}

// 只有标准和卫星需要跟随气泡。夜景仍由光圈给出位置和比例。
watchPostEffect(cleanup => {
  const anchor = props.anchor, el = floatingRef.value
  if (!anchor || !el) return
  // 不出地图，也就不会盖住左侧导航
  const bounds = { boundary: anchor.closest('.mapboxgl-map') ?? undefined, padding: 8 }
  let active = true
  // 气泡出现和悬停时会缩放，按中心和原本尺寸定位，浮框不跟着挪
  const reference = {
    contextElement: anchor,
    getBoundingClientRect() {
      const r = anchor.getBoundingClientRect(), width = anchor.offsetWidth, height = anchor.offsetHeight
      return new DOMRect(r.x + (r.width - width) / 2, r.y + (r.height - height) / 2, width, height)
    },
  }
  const stop = autoUpdate(anchor, el, async () => {
    const { x, y, placement } = await computePosition(reference, el, {
      strategy: 'fixed',
      placement: 'top',
      middleware: [
        floatingOffset(12),
        flip({ fallbackPlacements: ['bottom', 'right', 'left'], crossAxis: false, ...bounds }),
        shift({ ...bounds, crossAxis: true }),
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
/* 定位完成才有 data-side，淡入从正确位置的第一帧开始。夜景没有方向，不参与。
   只动里层卡片，外框的位置不变，判断鼠标在不在里面时不受影响。 */
[data-side="top"] { --from: 0 4px; }
[data-side="bottom"] { --from: 0 -4px; }
[data-side="left"] { --from: 4px 0; }
[data-side="right"] { --from: -4px 0; }
.hover-card-wrapper:not([data-side=""]) > .single-preview { animation: preview-in 140ms ease-out; }
@keyframes preview-in { from { opacity: 0; translate: var(--from); } }
html[data-motion="low"] .hover-card-wrapper > .single-preview { animation: none; }
.hover-card-wrapper button { cursor: pointer; border: none; text-align: left; }
.hover-card-wrapper button:focus-visible { outline: 2px solid #007aff; outline-offset: 2px; }
.single-preview:not(.spot-card) { display: block; padding: 0; }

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

.preview-backdrop { position: absolute; inset: 0; }
.preview-backdrop + img { position: relative; }

.preview-place {
  padding: 10px 14px;
  font-size: 16px;
  line-height: 20px;
  color: #1a1a1a;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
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

html.dark .preview-place { color: #f5f5f5; }

@media (max-height: 700px) and (max-width: 550px) {
  .preview-image-container { height: 134px; }
}
/* 横屏时给标记上下留出能放下整张预览的空间，避免翻到侧边挡住同排气泡。 */
@media (max-height: 500px) and (min-width: 550px) {
  .single-preview:not(.spot-card) { display: flex; align-items: center; }
  .preview-place { min-width: 0; padding: 6px 10px; }
  .preview-image-container { flex: none; width: 112px; height: 84px; }
  .preview-image-container:only-child { width: 100%; }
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
