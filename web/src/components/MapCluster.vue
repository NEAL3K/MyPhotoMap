<template>
  <button type="button" class="map-cluster" aria-expanded="false"
    :aria-label="isCluster ? ui('照片群组，{0}', photoCountText(count)) : title"
    @dblclick.stop @keydown.enter.stop @keydown.space.stop
    :class="{ 'is-cluster': isCluster, 'is-single': !isCluster }"
  >
    <!-- 内容预览卡片 -->
    <span
      class="content-preview-card"
      :style="{
        width: cardSize + 'px',
        height: cardSize + 'px',
        borderRadius: (props.isCluster ? 16 : 12) + 'px'
      }"
    >
      <img
        v-if="previewImage"
        :key="previewImage"
        :src="previewImage"
        :alt="title"
        class="preview-image" draggable="false"
        @error="handleImageError"
      />
      <span v-else class="preview-placeholder">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
        </svg>
      </span>
    </span>

    <!-- 计数徽章 -->
    <span
      v-if="showBadge"
      class="counter-badge"
      :style="{
        fontSize: fontSize + 'px',
        top: '-' + badgeOffset + 'px',
        right: '-' + badgeOffset + 'px',
        height: badgeHeight + 'px',
        lineHeight: badgeHeight + 'px',
        padding: '0 ' + Math.round(badgeHeight / 2) + 'px',
        borderRadius: Math.round(badgeHeight / 2) + 'px',
        minWidth: badgeHeight + 'px'
      }"
    >
      {{ displayCount }}
    </span>
  </button>
</template>

<script setup lang="ts">
import { ui, isEnglish, photoCountText } from '../composables/uiText'
import { computed, ref, watch } from 'vue'
import type { PhotoMarker } from '../utils/clustering'

interface Props {
  marker?: PhotoMarker
  isCluster?: boolean
  count?: number
  clusteredPhotos?: PhotoMarker[]
  title?: string
  zoom?: number
}

const props = withDefaults(defineProps<Props>(), {
  isCluster: false,
  count: 1,
  zoom: 10
})

const cover = computed(() => props.isCluster ? props.clusteredPhotos?.[0] : props.marker)
const failed = ref<string>()
// 池内气泡会换照片，迷你图或普通图更新后重新尝试。
watch([() => cover.value?.miniThumbnailUrl, () => cover.value?.thumbnailUrl], () => { failed.value = undefined })
const previewImage = computed(() => {
  const { miniThumbnailUrl, thumbnailUrl } = cover.value ?? {}
  if (failed.value && failed.value === thumbnailUrl) return null
  return miniThumbnailUrl && failed.value !== miniThumbnailUrl ? miniThumbnailUrl : thumbnailUrl
})

// 显示的标题
const title = computed(() => {
  if (props.isCluster && props.clusteredPhotos?.length) {
    return props.clusteredPhotos[0]?.title || ui('照片群组')
  }

  return props.marker?.title || (isEnglish.value ? 'Photo' : '照片')
})

// 显示的数量
const displayCount = computed(() => {
  if (props.count <= 99) return props.count
  if (props.count <= 999) return '99+'
  return '1k+'
})

const handleImageError = () => {
  failed.value = previewImage.value ?? undefined
}

// 基于缩放等级的动态样式
const cardSize = computed(() => {
  const baseSize = props.isCluster ? 56 : 48
  const scaleFactor = Math.max(0.8, Math.min(1.2, props.zoom / 10))
  return Math.round(baseSize * scaleFactor)
})

const fontSize = computed(() => {
  const baseSize = props.isCluster ? 12 : 10
  const scaleFactor = Math.max(0.9, Math.min(1.1, props.zoom / 10))
  return Math.round(baseSize * scaleFactor)
})

const showBadge = computed(() => {
  // 始终在聚合且数量>1时显示计数徽章（去掉缩放门槛）
  return props.isCluster && props.count > 1
})

// 根据缩放等级调整偏移量
const badgeOffset = computed(() => {
  const baseOffset = 8
  const scaleFactor = Math.max(0.6, Math.min(1.2, props.zoom / 10))
  return Math.round(baseOffset * scaleFactor)
})

// 固定高度胶囊徽章（随缩放轻微响应）
const badgeHeight = computed(() => {
  const baseHeight = 24
  const scaleFactor = Math.max(0.8, Math.min(1.2, props.zoom / 10))
  return Math.round(baseHeight * scaleFactor)
})

</script>

<style scoped>
.map-cluster:focus-visible { outline: 2px solid #007aff; outline-offset: 3px; }
.map-cluster {
  display: block;
  border: 0;
  padding: 0;
  background: transparent;
  position: relative;
  cursor: pointer;
  transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              box-shadow 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  transform-origin: center;
  animation: fadeIn .3s cubic-bezier(.42,.76,.61,.91);
}

@keyframes fadeIn {
  from {
    opacity: 0.7;
    transform: scale(0.8);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.map-cluster:hover {
  transform: scale(1.08);
  z-index: 10;
}

/* 悬停时增强投影与内边框亮度 */
.map-cluster:hover .content-preview-card {
  box-shadow: inset 0 0 0 2px #f8f8f8, 0 8px 20px rgba(0, 0, 0, 0.25);
}

.map-cluster:active {
  transform: scale(0.96);
  transition-duration: 0.1s;
}

/* 内容预览卡片 */
.content-preview-card {
  display: block;
  /* 尺寸与圆角由内联样式控制 */
  /* 使用 inset 阴影实现 2px 纯白内边框 + 投影 */
  box-shadow: inset 0 0 0 2px #FFFFFF, 0 4px 8px rgba(0, 0, 0, 0.15);
  overflow: hidden;
  background: #f5f5f5;
  position: relative;
  /* 为计数徽章提供定位上下文 */
  z-index: 1;
}

.preview-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}

.preview-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #999;
  background: #f0f0f0;
}

.preview-placeholder svg {
  width: 24px;
  height: 24px;
}

/* 计数徽章 */
.counter-badge {
  position: absolute;
  /* 以内容预览卡片右上角为锚点，应用动态负向偏移实现重叠 */
  /* top/right 由内联样式控制 */
  background: #007AFF;
  color: #FFFFFF;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro', 'Helvetica Neue', 'PingFang SC', sans-serif;
  font-weight: 600;
  /* 胶囊尺寸由内联样式控制 */
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 增强阴影效果以突出重叠感 */
  box-shadow: 0 3px 8px rgba(0, 122, 255, 0.4);
  z-index: 2;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  /* 确保徽章定位相对于内容卡片 */
  transform-origin: center;
  /* 增强破格效果 - 合并动画 */
  /* animation: badgeBounceWithRotate 0.6s ease-out; */
}

@keyframes badgeBounceWithRotate {
  0% {
    transform: rotate(-2deg) scale(0);
  }
  30% {
    transform: rotate(1deg) scale(1.15);
  }
  100% {
    transform: rotate(0deg) scale(1);
  }
}

.map-cluster:hover .counter-badge {
  transform: scale(1.08) rotate(-1deg);
  box-shadow: 0 4px 12px rgba(0, 122, 255, 0.5);
}

/* 以上悬停态已合并处理 */

/* 单个点的样式 */
.is-single .preview-placeholder svg {
  width: 20px;
  height: 20px;
}

/* 清理：不再使用 border 宽度降级（已改为 inset 内边框） */

/* 深色模式适配 */
html.dark .preview-placeholder {
  background: #2a2a2a;
  color: #666;
}
html[data-motion="low"] .map-cluster,
html[data-motion="low"] .map-cluster * { animation: none; transition: none; }
</style>
