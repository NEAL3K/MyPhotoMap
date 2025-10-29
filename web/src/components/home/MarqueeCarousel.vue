<template>
  <div class="marquee-container" @mouseenter="handleHover(true)" @mouseleave="handleHover(false)">
    <!-- 扫描线效果 -->
    <div class="scanline"></div>

    <div class="marquee-wrapper">
      <div class="marquee-track" :style="trackStyle">
        <!-- 第一组照片 -->
        <div v-for="(photo, index) in displayPhotos" :key="`first-${photo.id}`" class="marquee-item">
          <div class="photo-frame" :class="{ glitch: glitchIndex === index }">
            <div class="frame-border"></div>
            <img :src="photo.thumbnailUrl" :alt="photo.title || '照片'" />
            <div class="photo-overlay">
              <div class="photo-title">{{ photo.title || '未命名' }}</div>
              <div class="photo-date">{{ formatDate(photo.dateTaken) }}</div>
            </div>
          </div>
        </div>

        <!-- 第二组照片（无缝循环） -->
        <div
          v-for="(photo, index) in displayPhotos"
          :key="`second-${photo.id}`"
          class="marquee-item"
        >
          <div class="photo-frame" :class="{ glitch: glitchIndex === index + displayPhotos.length }">
            <div class="frame-border"></div>
            <img :src="photo.thumbnailUrl" :alt="photo.title || '照片'" />
            <div class="photo-overlay">
              <div class="photo-title">{{ photo.title || '未命名' }}</div>
              <div class="photo-date">{{ formatDate(photo.dateTaken) }}</div>
            </div>
          </div>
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
  speed?: number // px/s
}

const props = withDefaults(defineProps<Props>(), {
  speed: 50,
})

const isHovered = ref(false)
const glitchIndex = ref(-1)
const glitchInterval = ref<NodeJS.Timeout>()

// 显示的照片（随机选取）
const displayPhotos = computed(() => {
  if (!props.photos || props.photos.length === 0) return []
  const shuffled = [...props.photos].sort(() => Math.random() - 0.5)
  return shuffled.slice(0, Math.min(20, props.photos.length))
})

// 轨道样式
const trackStyle = computed(() => {
  const currentSpeed = isHovered.value ? props.speed * 0.3 : props.speed
  // 计算总宽度和动画时长
  const itemWidth = 330 + 30 // 照片宽度 + 间距
  const totalWidth = displayPhotos.value.length * itemWidth
  const duration = totalWidth / currentSpeed

  return {
    '--marquee-duration': `${duration}s`,
    animationPlayState: isHovered.value ? 'running' : 'running',
  }
})

// 格式化日期
const formatDate = (dateStr?: string) => {
  if (!dateStr) return ''
  try {
    const date = new Date(dateStr)
    return date.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
  } catch {
    return ''
  }
}

// 悬停处理
const handleHover = (hovered: boolean) => {
  isHovered.value = hovered
}

// 随机故障效果
const startGlitchEffect = () => {
  glitchInterval.value = setInterval(() => {
    if (Math.random() > 0.5) {
      // 50%概率触发
      const totalItems = displayPhotos.value.length * 2 // 包括两组
      glitchIndex.value = Math.floor(Math.random() * totalItems)
      setTimeout(() => {
        glitchIndex.value = -1
      }, 300)
    }
  }, 2000)
}

onMounted(() => {
  startGlitchEffect()
})

onUnmounted(() => {
  if (glitchInterval.value) {
    clearInterval(glitchInterval.value)
  }
})
</script>

<style scoped>
.marquee-container {
  position: relative;
  width: 100%;
  height: 500px;
  display: flex;
  align-items: center;
  overflow: hidden;
  z-index: 10;
}

/* 扫描线效果 */
.scanline {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 2px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(22, 194, 213, 0.8) 50%,
    transparent 100%
  );
  animation: scan 3s linear infinite;
  z-index: 20;
  pointer-events: none;
}

@keyframes scan {
  0% {
    transform: translateY(0);
  }
  100% {
    transform: translateY(500px);
  }
}

.marquee-wrapper {
  width: 100%;
  overflow: hidden;
}

.marquee-track {
  display: flex;
  gap: 30px;
  animation: marquee var(--marquee-duration, 60s) linear infinite;
  will-change: transform;
}

@keyframes marquee {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

.marquee-item {
  flex-shrink: 0;
}

.photo-frame {
  position: relative;
  width: 330px;
  height: 380px;
  border-radius: 16px;
  overflow: hidden;
  background: rgba(10, 10, 31, 0.6);
  backdrop-filter: blur(10px);
  transition: transform 0.3s ease;
  /* GPU加速优化 */
  will-change: transform;
  transform: translateZ(0);
}

.photo-frame:hover {
  transform: scale(1.05);
}

/* 霓虹边框 */
.frame-border {
  position: absolute;
  inset: -2px;
  border-radius: 16px;
  padding: 2px;
  background: linear-gradient(
    135deg,
    #e94560 0%,
    #b900ff 25%,
    #16c2d5 50%,
    #e94560 75%,
    #b900ff 100%
  );
  background-size: 200% 200%;
  animation: gradient-shift 3s ease infinite;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}

@keyframes gradient-shift {
  0%,
  100% {
    background-position: 0% 50%;
  }
  50% {
    background-position: 100% 50%;
  }
}

.photo-frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 照片信息叠加层 */
.photo-overlay {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 20px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.9) 0%, transparent 100%);
  color: white;
  transform: translateY(100%);
  transition: transform 0.3s ease;
}

.photo-frame:hover .photo-overlay {
  transform: translateY(0);
}

.photo-title {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 4px;
  color: #16c2d5;
  text-shadow: 0 0 10px rgba(22, 194, 213, 0.5);
}

.photo-date {
  font-size: 14px;
  opacity: 0.8;
  color: #e94560;
}

/* 故障效果 - 增强版 */
.photo-frame.glitch {
  animation: glitch 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94);
}

@keyframes glitch {
  0% {
    transform: translate(0) scale(1);
    filter: none;
    opacity: 1;
  }
  10% {
    transform: translate(-5px, 5px) scale(1.02);
    filter: hue-rotate(90deg) saturate(2);
    opacity: 0.8;
  }
  20% {
    transform: translate(5px, -5px) scale(0.98);
    filter: hue-rotate(-90deg) saturate(2);
    opacity: 0.9;
  }
  30% {
    transform: translate(-3px, -3px) scale(1.01);
    filter: hue-rotate(180deg) contrast(1.5);
    opacity: 0.7;
  }
  40% {
    transform: translate(4px, 4px) scale(0.99);
    filter: hue-rotate(-45deg) saturate(2);
    opacity: 0.85;
  }
  50% {
    transform: translate(-4px, 2px) scale(1.02);
    filter: hue-rotate(270deg) contrast(1.3);
    opacity: 0.9;
  }
  60% {
    transform: translate(3px, -4px) scale(0.98);
    filter: hue-rotate(-180deg) saturate(1.5);
    opacity: 0.8;
  }
  70% {
    transform: translate(-2px, 3px) scale(1.01);
    filter: hue-rotate(45deg) contrast(1.2);
    opacity: 0.95;
  }
  80% {
    transform: translate(2px, -2px) scale(0.99);
    filter: hue-rotate(-90deg) saturate(1.8);
    opacity: 0.85;
  }
  90% {
    transform: translate(-1px, 1px) scale(1);
    filter: hue-rotate(30deg);
    opacity: 0.95;
  }
  100% {
    transform: translate(0) scale(1);
    filter: none;
    opacity: 1;
  }
}

/* 添加故障时的边框闪烁效果 */
.photo-frame.glitch .frame-border {
  animation: glitch-border 0.3s;
}

@keyframes glitch-border {
  0%, 100% {
    opacity: 1;
  }
  25%, 75% {
    opacity: 0.3;
  }
  50% {
    opacity: 0.8;
  }
}

/* 发光效果 */
.photo-frame::before {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(
    circle at 50% 50%,
    rgba(233, 69, 96, 0.1) 0%,
    transparent 70%
  );
  opacity: 0;
  transition: opacity 0.3s ease;
  pointer-events: none;
}

.photo-frame:hover::before {
  opacity: 1;
}

/* 响应式 */
@media (max-width: 1024px) {
  .marquee-container {
    height: 360px;
  }

  .photo-frame {
    width: 280px;
    height: 320px;
  }

  .scanline {
    animation-duration: 2.5s;
  }
}

@media (max-width: 768px) {
  .marquee-container {
    height: 300px;
  }

  .photo-frame {
    width: 240px;
    height: 280px;
  }

  .photo-title {
    font-size: 16px;
  }

  .photo-date {
    font-size: 12px;
  }
}
</style>
