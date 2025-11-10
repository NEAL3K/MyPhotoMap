<template>
  <div class="floating-photos-container">
    <div
      v-for="(photo, index) in displayPhotos"
      :key="`${photo.id}-${index}`"
      class="floating-photo"
      :class="{ flipped: flippedStates[index] }"
      :style="getPhotoStyle(index)"
      @click="flipPhoto(index)"
    >
      <div class="photo-card">
        <!-- 正面 -->
        <div class="card-face card-front">
          <img
            :src="photo.thumbnailUrl"
            :alt="photo.title || '照片'"
            @load="onImageLoad(index)"
            @error="onImageError(index, 'front')"
          />
        </div>
        <!-- 背面 -->
        <div class="card-face card-back">
          <img
            v-if="backPhotos[index]"
            :src="backPhotos[index].thumbnailUrl"
            :alt="backPhotos[index].title || '照片'"
            @error="onImageError(index, 'back')"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import type { Photo } from '@/stores/photos'

interface Props {
  photos: Photo[]
  count?: number
}

const props = withDefaults(defineProps<Props>(), {
  count: 15,
})

interface PhotoPosition {
  left: number
  top: number
  depth: number
  size: number
  rotation: number
  animationDuration: number
  animationDelay: number
}

const positions = ref<PhotoPosition[]>([])
const flippedStates = ref<boolean[]>([])
const backPhotos = ref<(Photo | null)[]>([])
const loadedImages = ref<boolean[]>([])
const autoSwitchIntervals = ref<NodeJS.Timeout[]>([])

// 随机选取指定数量的照片
const displayPhotos = computed(() => {
  if (!props.photos || props.photos.length === 0) return []
  const shuffled = [...props.photos].sort(() => Math.random() - 0.5)
  return shuffled.slice(0, Math.min(props.count, props.photos.length))
})

// 生成随机数的辅助函数
const random = (min: number, max: number) => {
  return Math.random() * (max - min) + min
}

// 分布照片位置的算法
const distributePhotos = (count: number) => {
  const result: PhotoPosition[] = []
  const gridX = Math.ceil(Math.sqrt(count * 1.8))
  const gridY = Math.ceil(count / gridX)

  for (let i = 0; i < count; i++) {
    const baseX = (i % gridX) * (100 / gridX)
    const baseY = Math.floor(i / gridX) * (100 / gridY)

    result.push({
      left: baseX + random(-8, 8),
      top: baseY + random(-8, 8),
      depth: Math.floor(random(1, 6)), // 1-5层深度
      size: random(150, 280),
      rotation: random(-20, 20),
      animationDuration: random(25, 45),
      animationDelay: random(0, 5),
    })
  }

  return result
}

// 获取照片的样式
const getPhotoStyle = (index: number) => {
  if (!positions.value[index]) return {}

  const pos = positions.value[index]
  const zIndex = 10 + pos.depth
  const translateZ = -pos.depth * 80
  const scale = 1 - pos.depth * 0.08
  const opacity = 0.7 - pos.depth * 0.08

  // 根据照片的宽高比计算高度（假设平均宽高比为 3:2）
  const height = pos.size * 0.75

  return {
    left: `${pos.left}%`,
    top: `${pos.top}%`,
    zIndex,
    width: `${pos.size}px`,
    height: `${height}px`,
    opacity: loadedImages.value[index] ? opacity : 0,
    '--rotation': `${pos.rotation}deg`,
    '--animation-duration': `${pos.animationDuration}s`,
    '--animation-delay': `${pos.animationDelay}s`,
    '--translate-z': `${translateZ}px`,
    '--scale': scale,
    filter: `blur(${pos.depth * 0.5}px)`,
  }
}

// 图片加载完成
const onImageLoad = (index: number) => {
  loadedImages.value[index] = true
  console.log(`[FloatingPhotos] Image loaded: index=${index}, url=${displayPhotos.value[index]?.thumbnailUrl}`)
}

// 图片加载失败
const onImageError = (index: number, side: 'front' | 'back') => {
  const photo = side === 'front' ? displayPhotos.value[index] : backPhotos.value[index]
  console.error(`[FloatingPhotos] Image load error: index=${index}, side=${side}, url=${photo?.thumbnailUrl}`)

  // 前面图片加载失败时，仍然显示元素（使用较低的透明度）
  if (side === 'front') {
    loadedImages.value[index] = true
  }
}

// 翻转照片
const flipPhoto = (index: number) => {
  flippedStates.value[index] = !flippedStates.value[index]

  // 如果翻转到背面，选择一张新的随机照片
  if (flippedStates.value[index] && !backPhotos.value[index]) {
    const availablePhotos = props.photos.filter(
      (p) => p.id !== displayPhotos.value[index]?.id
    )
    if (availablePhotos.length > 0) {
      const randomIndex = Math.floor(Math.random() * availablePhotos.length)
      backPhotos.value[index] = availablePhotos[randomIndex]
    }
  }
}

// 自动切换照片
const startAutoSwitch = () => {
  displayPhotos.value.forEach((_, index) => {
    const interval = setInterval(
      () => {
        // 自动翻转
        flipPhoto(index)
        // 延迟翻回
        setTimeout(() => {
          if (flippedStates.value[index]) {
            flipPhoto(index)
          }
        }, 3000)
      },
      random(6000, 10000)
    )
    autoSwitchIntervals.value.push(interval)
  })
}

// 停止自动切换
const stopAutoSwitch = () => {
  autoSwitchIntervals.value.forEach((interval) => clearInterval(interval))
  autoSwitchIntervals.value = []
}

// 初始化
onMounted(() => {
  const photoCount = displayPhotos.value.length
  console.log(`[FloatingPhotos] Mounted with ${photoCount} photos`)
  console.log(`[FloatingPhotos] Total available photos: ${props.photos.length}`)

  if (photoCount > 0) {
    console.log(`[FloatingPhotos] Sample photo URL: ${displayPhotos.value[0]?.thumbnailUrl}`)
  } else {
    console.warn('[FloatingPhotos] No photos to display!')
  }

  positions.value = distributePhotos(photoCount)
  flippedStates.value = new Array(photoCount).fill(false)
  backPhotos.value = new Array(photoCount).fill(null)
  loadedImages.value = new Array(photoCount).fill(false)

  // 启动自动切换
  startAutoSwitch()
})

onUnmounted(() => {
  stopAutoSwitch()
})
</script>

<style scoped>
.floating-photos-container {
  position: absolute;
  inset: 0;
  overflow: hidden;
  perspective: 1500px;
  pointer-events: none;
  z-index: 3; /* 在背景层（z-index: 0）之上，跑马灯（z-index: 10）之下 */
  /* GPU加速优化 */
  will-change: transform;
  transform: translateZ(0);
}

.floating-photo {
  position: absolute;
  pointer-events: auto;
  cursor: pointer;
  transform-style: preserve-3d;
  transition: opacity 0.6s ease-out;
  animation: float var(--animation-duration) ease-in-out infinite;
  animation-delay: var(--animation-delay);
  /* GPU加速优化 */
  will-change: transform, opacity;
}

@keyframes float {
  0%,
  100% {
    transform: translate(0, 0) rotate(var(--rotation)) translateZ(var(--translate-z))
      scale(var(--scale));
  }
  25% {
    transform: translate(15px, -20px) rotate(calc(var(--rotation) + 5deg))
      translateZ(var(--translate-z)) scale(var(--scale));
  }
  50% {
    transform: translate(0, -30px) rotate(var(--rotation)) translateZ(var(--translate-z))
      scale(var(--scale));
  }
  75% {
    transform: translate(-15px, -20px) rotate(calc(var(--rotation) - 5deg))
      translateZ(var(--translate-z)) scale(var(--scale));
  }
}

.photo-card {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 0.8s cubic-bezier(0.4, 0, 0.2, 1);
}

.floating-photo.flipped .photo-card {
  transform: rotateY(180deg);
}

.card-face {
  position: absolute;
  width: 100%;
  height: 100%;
  backface-visibility: hidden;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.card-face img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.card-front {
  transform: rotateY(0deg);
}

.card-back {
  transform: rotateY(180deg);
}

/* 悬停效果 */
.floating-photo:hover {
  animation-play-state: paused;
}

.floating-photo:hover .photo-card {
  filter: brightness(1.2);
}

/* 响应式 */
@media (max-width: 1024px) {
  .floating-photo {
    max-width: 200px !important;
  }
}

@media (max-width: 768px) {
  .floating-photo {
    max-width: 150px !important;
  }

  /* 隐藏部分照片以提升性能 */
  .floating-photo:nth-child(n + 10) {
    display: none;
  }
}
</style>
