<template>
  <div
    class="map-cluster"
    :class="{ 'is-cluster': isCluster, 'is-single': !isCluster }"
  >
    <!-- 高层级聚合：纯数字圆形徽章（无图片） -->
    <div
      v-if="isHighLevelCluster"
      class="cluster-circle"
      :style="{
        width: clusterCircleSize + 'px',
        height: clusterCircleSize + 'px',
        lineHeight: clusterCircleSize + 'px',
        fontSize: circleFontSize + 'px'
      }"
    >
      {{ displayCount }}
    </div>

    <!-- 低层级：内容卡片 + 角标徽章 -->
    <template v-else>
      <div
        class="content-preview-card"
        :style="{
          width: cardSize + 'px',
          height: cardSize + 'px',
          borderRadius: (isCluster ? 16 : 12) + 'px'
        }"
      >
        <img
          v-if="previewImage"
          :src="previewImage"
          :alt="title"
          class="preview-image"
          @error="handleImageError"
        />
        <div v-else class="preview-placeholder">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
          </svg>
        </div>
      </div>

      <!-- 计数徽章 -->
      <div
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
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PhotoMarker } from '../utils/clustering'

interface Props {
  marker?: PhotoMarker
  isCluster?: boolean
  count?: number
  clusteredPhotos?: PhotoMarker[]
  title?: string
  zoom?: number
  level?: number
}

const props = withDefaults(defineProps<Props>(), {
  isCluster: false,
  count: 1,
  zoom: 10,
  level: 0
})

const imageError = ref(false)

// Preview image: first in cluster or single marker
const previewImage = computed(() => {
  if (imageError.value) return null

  if (props.isCluster && props.clusteredPhotos?.length) {
    return props.clusteredPhotos[0]?.thumbnailUrl
  }

  return props.marker?.thumbnailUrl
})

// Display title
const title = computed(() => {
  if (props.isCluster && props.clusteredPhotos?.length) {
    return props.clusteredPhotos[0]?.title || '照片群组'
  }
  return props.marker?.title || '照片'
})

// Display count text
const displayCount = computed(() => {
  if (props.count <= 99) return props.count
  if (props.count <= 999) return '99+'
  return '1k+'
})

const handleImageError = () => {
  imageError.value = true
}

// Dynamic size based on zoom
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

// Always show counter for clusters (> 1)
const showBadge = computed(() => props.isCluster && props.count > 1)

// Offset (top/right) based on zoom
const badgeOffset = computed(() => {
  const baseOffset = 8
  const scaleFactor = Math.max(0.6, Math.min(1.2, props.zoom / 10))
  return Math.round(baseOffset * scaleFactor)
})

// Fixed-height pill badge (slightly responsive)
const badgeHeight = computed(() => {
  const baseHeight = 24
  const scaleFactor = Math.max(0.8, Math.min(1.2, props.zoom / 10))
  return Math.round(baseHeight * scaleFactor)
})

// 高层级聚合：级别 > 0 视为高层，或数量较大时统一使用纯数字样式
const isHighLevelCluster = computed(() => props.isCluster && (props.level > 0 || (props.count ?? 0) >= 4))

// 数字圆形徽章尺寸与字号（随缩放和数量轻微响应）
const clusterCircleSize = computed(() => {
  const base = 28
  const countBoost = Math.min(20, Math.floor(Math.log10((props.count || 1)) * 8))
  const scale = Math.max(0.9, Math.min(1.3, (props.zoom || 10) / 10))
  return Math.round((base + countBoost) * scale)
})

const circleFontSize = computed(() => {
  const base = 12
  const scale = Math.max(0.9, Math.min(1.2, (props.zoom || 10) / 10))
  return Math.round(base * scale)
})
</script>

<style scoped>
.map-cluster {
  position: relative;
  cursor: pointer;
  transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              box-shadow 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              opacity 0.3s ease;
  transform-origin: center;
  animation: fadeIn 0.3s ease-out;
}

@keyframes fadeIn {
  from {
    opacity: 0;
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

/* 高层级聚合：纯数字圆形徽章样式 */
.cluster-circle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  color: #fff;
  background: #007AFF;
  box-shadow: inset 0 0 0 2px #FFFFFF, 0 4px 10px rgba(0, 0, 0, 0.2);
  font-weight: 700;
  user-select: none;
}

/* Hover: stronger shadow + inner border */
.map-cluster:hover .content-preview-card {
  box-shadow: inset 0 0 0 2px #f8f8f8, 0 8px 20px rgba(0, 0, 0, 0.25);
}

.map-cluster:active {
  transform: scale(0.96);
  transition-duration: 0.1s;
}

/* Content preview card */
.content-preview-card {
  /* 尺寸与圆角由内联样式控制 */
  /* Inner white border (2px) + drop shadow */
  box-shadow: inset 0 0 0 2px #FFFFFF, 0 4px 8px rgba(0, 0, 0, 0.15);
  overflow: hidden;
  background: #f5f5f5;
  position: relative;
  /* Positioning context for counter badge */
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

/* Counter badge */
.counter-badge {
  position: absolute;
  /* Anchor top-right; negative offset via inline style */
  background: #007AFF;
  color: #FFFFFF;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro', 'Helvetica Neue', 'PingFang SC', sans-serif;
  font-weight: 600;
  /* Pill sizing via inline style */
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* Emphasized shadow for overlapping feel */
  box-shadow: 0 3px 8px rgba(0, 122, 255, 0.4);
  z-index: 2;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  /* Ensure badge anchors to the card */
  transform-origin: center;
  /* Entry animation */
  animation: badgeBounceWithRotate 0.6s ease-out;
}

@keyframes badgeBounceWithRotate {
  0% {
    transform: rotate(-2deg) scale(0);
    opacity: 0;
  }
  30% {
    transform: rotate(1deg) scale(1.15);
    opacity: 0.8;
  }
  100% {
    transform: rotate(0deg) scale(1);
    opacity: 1;
  }
}

.map-cluster:hover .counter-badge {
  transform: scale(1.08) rotate(-1deg);
  box-shadow: 0 4px 12px rgba(0, 122, 255, 0.5);
}

/* Hover state handled above */

/* Single-point style */
.is-single .preview-placeholder svg {
  width: 20px;
  height: 20px;
}

/* Cleanup: remove border-width fallback (using inset border) */

/* Dark mode */
@media (prefers-color-scheme: dark) {
  .preview-placeholder {
    background: #2a2a2a;
    color: #666;
  }
}
</style>
