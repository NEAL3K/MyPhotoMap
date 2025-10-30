<template>
  <div class="marquee-container" ref="containerRef" :style="containerStyle" @mouseenter="isPaused = true" @mouseleave="isPaused = false">
    <!-- 扫描线效果 -->
    <div class="scanline"></div>

    <div class="marquee-track" :style="trackStyle">
      <!-- 单组列表，使用 rAF 平滑滚动并循环复用项 -->
      <div
        v-for="(item, index) in items"
        :key="item.uid"
        class="marquee-item"
      >
        <div class="photo-frame" :class="{ glitch: glitchIndex === index }">
          <div class="frame-border"></div>
          <img :src="item.photo.thumbnailUrl" :alt="item.photo.title || '照片'" />
          <div class="photo-overlay">
            <div class="photo-title">{{ item.photo.title || '未命名' }}</div>
            <div class="photo-date">{{ formatDate(item.photo.dateTaken) }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import type { Photo } from '@/stores/photos'

// ========== 配置常量 ==========
// 说明：以下为默认视觉与动画配置，尽量保持与 CSS 一致
const PHOTO_WIDTH = 150 // 照片宽度 (px)
const PHOTO_HEIGHT = 200 // 照片高度 (px)
const PHOTO_GAP = 30 // 照片间距 (px)
const CONTAINER_HEIGHT = 250 // 容器高度 (px)
const BORDER_RADIUS = 16 // 圆角大小 (px)
const SCROLL_SPEED = 250 // 滚动速度 (px/s)
const GLITCH_PROBABILITY = 0.5 // 故障效果触发概率 (0-1)
const GLITCH_INTERVAL = 2000 // 故障效果触发间隔 (ms)
const GLITCH_DURATION = 300 // 故障效果持续时间 (ms)
// ==============================

interface Props {
  photos: Photo[]
}

const props = defineProps<Props>()

const containerRef = ref<HTMLElement>()
const glitchIndex = ref(-1)
const glitchInterval = ref<ReturnType<typeof setInterval>>()
// 使用单列表 + rAF 平滑滚动与循环复用，避免关键帧重置带来的闪跳
const items = ref<Array<{ photo: Photo; uid: number }>>([])
const uidCounter = ref(0)
const requiredCountRef = ref<number>(8)
const offsetX = ref(0) // 当前轨道偏移量（px）
const isPaused = ref(false)
const rafId = ref<number | null>(null)
let lastTs = 0

// 入场动画相关：使用相同缓入曲线统一透明度与滚动速度的进入节奏
const ENTRY_DURATION = 1200 // 入场渐显与速度缓启动画时长 (ms)
const entryOpacity = ref(0) // 容器透明度（0→1）
let entryStartTs = 0 // 入场动画起始时间戳（rAF 首帧赋值）

// 工具函数：限制到 [0,1]
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
// 缓动函数：缓入（由慢到快），符合“速度由慢到设定的速度”
const easeInCubic = (t: number) => {
  const x = clamp01(t)
  return x * x * x
}
// 实际布局测量相关：为了解决 CSS 响应式与 JS 常量不一致导致的错位问题
const measuredItemWidth = ref<number>(PHOTO_WIDTH + PHOTO_GAP) // 单项真实宽度（包含 gap）

// 从 DOM 测量首个 item 的宽度与 track 的 gap，确保与 CSS 一致
const measureLayout = () => {
  // 未挂载或还未渲染出 item 时使用默认值兜底
  const container = containerRef.value
  if (!container) return
  const track = container.querySelector('.marquee-track') as HTMLElement | null
  const firstItem = container.querySelector('.marquee-item') as HTMLElement | null
  let gapPx = PHOTO_GAP
  try {
    if (track) {
      const cs = window.getComputedStyle(track)
      const gapStr = (cs.getPropertyValue('gap') || cs.getPropertyValue('column-gap') || '').trim()
      const parsed = parseFloat(gapStr || '')
      if (!Number.isNaN(parsed)) gapPx = parsed
    }
  } catch {
    // 忽略计算样式失败，保留默认 gap
  }
  let itemWidthPx = PHOTO_WIDTH
  if (firstItem) {
    // 使用边界盒宽度作为实际宽度
    const rect = firstItem.getBoundingClientRect()
    if (rect && rect.width > 0) itemWidthPx = rect.width
  }
  measuredItemWidth.value = itemWidthPx + gapPx
}

// 计算需要多少张照片才能填满并形成无缝循环
const calculateRequiredPhotos = () => {
  // 根据容器可视宽度与实际 item 宽度计算所需数量（避免响应式错位）
  if (!containerRef.value) return 10

  const containerWidth = containerRef.value.getBoundingClientRect().width || containerRef.value.offsetWidth
  const itemWidth = measuredItemWidth.value || (PHOTO_WIDTH + PHOTO_GAP)

  // 需要足够的照片填满屏幕宽度 + 一个额外宽度（用于无缝过渡）
  const minRequired = Math.ceil((containerWidth * 1.5) / itemWidth)

  return Math.max(minRequired, 8) // 至少8张
}

// 维护一个随机队列，保证长时间播放下相对均匀随机且减少立即重复
let randomQueue: Photo[] = []
const refillRandomQueue = () => {
  if (!props.photos || props.photos.length === 0) {
    randomQueue = []
    return
  }
  const arr = [...props.photos]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  randomQueue = arr
}
const nextRandomPhoto = (avoidId?: string | number): Photo => {
  if (randomQueue.length === 0) refillRandomQueue()
  // 避免与上一张完全相同（如果可能）
  if (randomQueue.length > 1 && avoidId != null && String(randomQueue[0].id) === String(avoidId)) {
    // 将相同元素移到队尾
    const same = randomQueue.shift()!
    randomQueue.push(same)
  }
  return randomQueue.shift() as Photo
}

// 初始化或重建列表
const initializePhotos = async () => {
  // 初始化或重建列表，分两步：先按默认/旧测量值渲染，再精确测量后若有差异则二次重建，避免闪烁
  if (!props.photos || props.photos.length === 0) return

  await nextTick() // 确保容器可测量
  measureLayout() // 先尝试测量（此时可能还没有 item，后续会再测量一次）
  refillRandomQueue()

  const firstRequired = calculateRequiredPhotos()
  requiredCountRef.value = firstRequired
  const buildList = (count: number) => {
    const arr: Array<{ photo: Photo; uid: number }> = []
    let lastId: string | number | undefined
    for (let i = 0; i < count; i++) {
      const p = nextRandomPhoto(lastId)
      lastId = p.id as any
      arr.push({ photo: p, uid: uidCounter.value++ })
    }
    return arr
  }
  items.value = buildList(firstRequired)
  offsetX.value = 0

  // 下一帧等待 DOM 确认渲染后精确测量一次，如果需要则重建数量
  await nextTick()
  measureLayout()
  const accurateRequired = calculateRequiredPhotos()
  if (accurateRequired !== requiredCountRef.value) {
    requiredCountRef.value = accurateRequired
    items.value = buildList(accurateRequired)
    offsetX.value = 0
  }
}

// 监听数据变化并初始化
watch(() => props.photos, initializePhotos, { immediate: true })

// 滚动循环：按速度推进，移出首项并追加新随机项，保证无缝
const tick = (ts: number) => {
  // 入场动画进度：以 rAF 的时间戳为基准，避免系统时钟误差
  if (entryStartTs === 0) entryStartTs = ts
  const rawProgress = (ts - entryStartTs) / ENTRY_DURATION
  const easedProgress = easeInCubic(rawProgress)
  entryOpacity.value = easedProgress
  if (isPaused.value) {
    lastTs = ts
  } else {
    const dt = lastTs ? (ts - lastTs) / 1000 : 0
    const speedFactor = easedProgress // 速度因子按缓入曲线从 0→1
    const delta = SCROLL_SPEED * speedFactor * dt
    offsetX.value -= delta
    const itemWidth = measuredItemWidth.value || (PHOTO_WIDTH + PHOTO_GAP)
    // 循环复用：每当越过一个 item 宽度，将首项移到末尾并补新图
    while (offsetX.value <= -itemWidth && items.value.length > 0) {
      offsetX.value += itemWidth
      // 将首项移出（无需保留引用）
      items.value.shift()!
      const last = items.value[items.value.length - 1]
      const next = nextRandomPhoto(last?.photo?.id)
      items.value.push({ photo: next, uid: uidCounter.value++ })
    }
    lastTs = ts
  }
  rafId.value = requestAnimationFrame(tick)
}

// 动画样式
const trackStyle = computed(() => {
  return {
    transform: `translateX(${offsetX.value}px)`
  } as Record<string, string>
})

// 容器样式：控制入场渐显的透明度
const containerStyle = computed(() => {
  return {
    opacity: String(entryOpacity.value)
  } as Record<string, string>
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

// 随机故障效果
const startGlitchEffect = () => {
  glitchInterval.value = setInterval(() => {
    // 使用更直观的阈值判断
    if (Math.random() < GLITCH_PROBABILITY) {
      const len = items.value.length
      if (len > 0) {
        glitchIndex.value = Math.floor(Math.random() * len)
        setTimeout(() => {
          glitchIndex.value = -1
        }, GLITCH_DURATION)
      }
    }
  }, GLITCH_INTERVAL)
}

// 统一的窗口尺寸响应处理：尽量只在必要时重建，避免频繁抖动
const handleResize = () => {
  // 尺寸变化后先重新测量 item 宽度，再判断是否需要重建
  measureLayout()
  const newCount = calculateRequiredPhotos()
  if (newCount !== requiredCountRef.value) {
    initializePhotos()
  }
}

onMounted(() => {
  startGlitchEffect()
  window.addEventListener('resize', handleResize)
  // 启动 rAF 循环
  rafId.value = requestAnimationFrame(tick)
})

onUnmounted(() => {
  // 清理定时器、事件与动画帧，避免内存泄漏
  if (glitchInterval.value) clearInterval(glitchInterval.value)
  window.removeEventListener('resize', handleResize)
  if (rafId.value != null) cancelAnimationFrame(rafId.value)
})
</script>

<style scoped>
.marquee-container {
  position: relative;
  width: 100%;
  height: v-bind('CONTAINER_HEIGHT + "px"');
  display: flex;
  align-items: center;
  overflow: hidden;
  z-index: 10;
  /* 添加渐变遮罩，让两端淡出 */
  mask-image: linear-gradient(
    to right,
    rgba(0, 0, 0, 0) 0%,
    rgba(0, 0, 0, 1) 10%,
    rgba(0, 0, 0, 1) 90%,
    rgba(0, 0, 0, 0) 100%
  );
  -webkit-mask-image: linear-gradient(
    to right,
    rgba(0, 0, 0, 0) 0%,
    rgba(0, 0, 0, 1) 10%,
    rgba(0, 0, 0, 1) 90%,
    rgba(0, 0, 0, 0) 100%
  );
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
    transform: translateY(v-bind('CONTAINER_HEIGHT + "px"'));
  }
}

.marquee-track {
  position: relative;
  display: flex;
  gap: v-bind('PHOTO_GAP + "px"');
  will-change: transform;
}

/* hover 时暂停动画交由 JS 控制（mouseenter/mouseleave） */

.marquee-item {
  flex-shrink: 0;
  width: v-bind('PHOTO_WIDTH + "px"');
}

.photo-frame {
  position: relative;
  width: 100%;
  height: v-bind('PHOTO_HEIGHT + "px"');
  border-radius: v-bind('BORDER_RADIUS + "px"');
  overflow: hidden;
  background: rgba(10, 10, 31, 0.6);
  backdrop-filter: blur(10px);
  transition: transform 0.3s ease;
  will-change: transform;
  transform: translateZ(0);
}

.photo-frame:hover {
  transform: scale(1.05) translateZ(0);
}

/* 霓虹边框 */
.frame-border {
  position: absolute;
  inset: -2px;
  border-radius: v-bind('BORDER_RADIUS + "px"');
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

/* 故障效果 */
.photo-frame.glitch {
  animation: glitch v-bind('GLITCH_DURATION + "ms"') cubic-bezier(0.25, 0.46, 0.45, 0.94);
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

/* 故障时的边框闪烁效果 */
.photo-frame.glitch .frame-border {
  animation: glitch-border v-bind('GLITCH_DURATION + "ms"');
}

@keyframes glitch-border {
  0%,
  100% {
    opacity: 1;
  }
  25%,
  75% {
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

  @keyframes scan {
    100% {
      transform: translateY(360px);
    }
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

  @keyframes scan {
    100% {
      transform: translateY(300px);
    }
  }
}
</style>
