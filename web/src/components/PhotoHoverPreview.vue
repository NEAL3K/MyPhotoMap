<template>
  <div class="hover-preview-container">
    <div
      ref="triggerRef"
      class="hover-trigger"
      @mouseenter="handleMouseEnter"
      @mouseleave="handleMouseLeave"
    >
      <slot />
    </div>

    <!-- 悬浮框：Teleport 到 body，确保在所有标记之上 -->
    <Teleport to="body">
      <Transition
        name="hover-card"
        @before-enter="onBeforeEnter"
        @enter="onEnter"
        @leave="onLeave"
      >
        <div
          v-if="isVisible || card"
          ref="floatingRef"
          class="hover-card-wrapper" :class="{ 'ring-preview': card && !card.touch }"
          :style="card ? { position: 'fixed', left: card.x + 'px', top: card.y + 'px',
            width: card.width + 'px', height: card.height + 'px', transformOrigin: 'top left',
            transform: 'scale(' + card.scale + ')' } : floatingStyles"
          @mouseenter="!card && handleCardMouseEnter()"
          @mouseleave="!card && handleCardMouseLeave()"
        >
        <!-- 聚合点：显示缩略图网格 -->
        <div v-if="isCluster && clusteredPhotos?.length" class="cluster-preview">
          <div class="thumbnail-grid">
            <div
              v-for="(photo, index) in displayPhotos"
              :key="photo.id"
              class="thumbnail-item"
              :style="{ animationDelay: `${index * 50}ms` }"
            >
              <img
                :src="photo.thumbnailUrl"
                :alt="photo.title || (isEnglish ? 'Photo' : '照片')"
                class="thumbnail-image"
                loading="lazy"
              />
            </div>
          </div>
          <div v-if="remainingCount > 0" class="more-indicator">
            +{{ photoCountText(remainingCount, '张照片') }}
          </div>
        </div>

        <!-- 单个照片：显示详细预览 -->
        <component v-else-if="marker" :is="card?.touch ? 'button' : 'div'" class="single-preview"
          :class="{ 'spot-card': card }" :aria-label="card?.label" @click="card?.touch && emit('open')"
          @keydown.esc="card && emit('dismiss')">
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
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { isEnglish, photoCountText } from '../composables/uiText'
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { computePosition, flip, shift, offset as floatingOffset, autoUpdate } from '@floating-ui/dom'
import type { PhotoMarker } from '../utils/clustering'

const emit = defineEmits(['dismiss', 'open'])
interface Props {
  card?: { x: number; y: number; width: number; height: number; scale: number; label: string; name: string; count: string; thumbs: PhotoMarker[]; touch: boolean }
  marker?: PhotoMarker
  isCluster?: boolean
  clusteredPhotos?: PhotoMarker[]
  openDelay?: number
  closeDelay?: number
  maxThumbnails?: number
}

const props = withDefaults(defineProps<Props>(), {
  openDelay: 300,
  closeDelay: 100,
  maxThumbnails: 6,
  isCluster: false,
})

const triggerRef = ref<HTMLElement>()
const floatingRef = ref<HTMLElement>()
const isVisible = ref(false)
const floatingStyles = ref<Record<string, string>>({})

let openTimer: number | undefined
let closeTimer: number | undefined
let cleanupAutoUpdate: (() => void) | undefined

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

// 更新悬浮框位置
const updatePosition = async () => {
  if (!triggerRef.value || !floatingRef.value) return

  try {
    const result = await computePosition(triggerRef.value, floatingRef.value, {
      placement: 'top', // 默认在上方
      middleware: [
        floatingOffset(12),
        flip({
          fallbackPlacements: ['bottom', 'top', 'right', 'left'], // 边界翻转顺序
          // padding: 8,
          padding: {
            top: 60,    // 顶部边界为 60px
            bottom: 8,  // 底部边界为 8px
            left: 8,    // 左侧边界为 8px
            right: 8,   // 右侧边界为 8px
          },
        }),
        shift({
          padding: 8, // 边缘留白
        }),
      ],
    })

    const { x, y, placement } = result

    // 应用位置样式（使用 fixed 定位，相对于视口）
    floatingStyles.value = {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      // 根据实际位置设置 transform-origin，优化动画效果
      transformOrigin: placement.includes('bottom') ? 'top center' : 'bottom center',
    }
  } catch (error) {
    console.error('Failed to compute position:', error)
  }
}

// 鼠标进入触发区域
const handleMouseEnter = () => {
  clearTimeout(closeTimer)
  openTimer = window.setTimeout(() => {
    isVisible.value = true
  }, props.openDelay)
}

// 鼠标离开触发区域
const handleMouseLeave = () => {
  clearTimeout(openTimer)
  closeTimer = window.setTimeout(() => {
    isVisible.value = false
  }, props.closeDelay)
}

// 鼠标进入悬浮卡片
const handleCardMouseEnter = () => {
  clearTimeout(closeTimer)
}

// 鼠标离开悬浮卡片
const handleCardMouseLeave = () => {
  closeTimer = window.setTimeout(() => {
    isVisible.value = false
  }, props.closeDelay)
}

// 动画钩子
const onBeforeEnter = (el: Element) => {
  const element = el as HTMLElement
  element.style.opacity = '0'
  element.style.transform = 'scale(0.95) translateY(4px)'
}

const onEnter = (el: Element, done: () => void) => {
  const element = el as HTMLElement
  element.offsetHeight // 触发重排
  element.style.transition = 'opacity 0.2s ease, transform 0.2s ease'
  element.style.opacity = '1'
  element.style.transform = 'scale(1) translateY(0)'
  setTimeout(done, 200)
}

const onLeave = (el: Element, done: () => void) => {
  const element = el as HTMLElement
  element.style.transition = 'opacity 0.15s ease, transform 0.15s ease'
  element.style.opacity = '0'
  element.style.transform = 'scale(0.95) translateY(4px)'
  setTimeout(done, 150)
}

// 监听可见性变化
watch(isVisible, async (visible) => {
  if (visible) {
    // 显示时开始更新位置
    await nextTick()
    await nextTick() // 确保 DOM 完全渲染

    if (triggerRef.value && floatingRef.value) {
      // 立即计算一次位置
      await updatePosition()

      // 使用 autoUpdate 持续监听位置变化（地图缩放、滚动等）
      // 因为使用了 Teleport，需要持续跟踪标记位置
      cleanupAutoUpdate = autoUpdate(
        triggerRef.value,
        floatingRef.value,
        updatePosition,
        {
          animationFrame: true, // 使用 requestAnimationFrame，性能更好
        }
      )
    }
  } else {
    // 隐藏时清理
    if (cleanupAutoUpdate) {
      cleanupAutoUpdate()
      cleanupAutoUpdate = undefined
    }
  }
})

// 组件卸载时清理
onUnmounted(() => {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
  if (cleanupAutoUpdate) {
    cleanupAutoUpdate()
  }
})
</script>

<style scoped>
/* 容器使用相对定位，作为悬浮框的定位上下文 */
.hover-preview-container {
  position: relative;
  display: inline-block;
}

.hover-trigger {
  display: inline-block;
}

/* 悬浮框使用 fixed 定位（Teleport 到 body），由 JS 动态计算位置 */
.hover-card-wrapper {
  position: fixed;
  z-index: 99999; /* 提升到最高层级，覆盖所有地图标记 */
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
  min-width: 240px;
  max-width: 280px;
}

.thumbnail-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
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
  min-width: 280px;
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

/* 过渡动画类 */
.hover-card-enter-active,
.hover-card-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.hover-card-enter-from,
.hover-card-leave-to {
  opacity: 0;
  transform: scale(0.95) translateY(4px);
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
