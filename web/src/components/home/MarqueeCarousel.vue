<template>
  <div class="marquee-container" ref="containerRef" :style="containerStyle" @mouseenter="isPaused = true" @mouseleave="isPaused = false">
    <!-- 扫描线效果 -->
    <div class="scanline"></div>

    <div class="marquee-stack">
      <div class="marquee-track row row-1" :style="trackStyle1">
      <!-- 单组列表，使用 rAF 平滑滚动并循环复用项 -->
      <div
        v-for="(item, index) in itemsRow1"
        :key="item.uid"
        class="marquee-item"
      >
        <div class="photo-frame" :class="{ glitch: glitchIndexRow1 === index }">
          <div class="frame-border"></div>
          <img :src="item.photo.thumbnailUrl" :alt="item.photo.title || '照片'" />
          <div class="photo-overlay">
            <div class="photo-title">{{ item.photo.title || '未命名' }}</div>
            <div class="photo-date">{{ formatDate(item.photo.dateTaken) }}</div>
          </div>
        </div>
      </div>
    </div>
    <div class="marquee-track row row-2" :style="trackStyle2">
      <div v-for="(item, index) in itemsRow2" :key="item.uid" class="marquee-item">
        <div class="photo-frame" :class="{ glitch: glitchIndexRow2 === index }">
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import type { Photo } from '@/stores/photos'

// ========== 配置常量 ==========
// 说明：以下为默认视觉与动画配置，尽量保持与 CSS 一致
const PHOTO_WIDTH = 250 // 照片宽度 (px)
const PHOTO_HEIGHT = 325 // 照片高度 (px)
const PHOTO_GAP = 20 // 照片间距 (px)
const CONTAINER_HEIGHT = 250 // 容器高度 (px)
const BORDER_RADIUS = 16 // 圆角大小 (px)
const SCROLL_SPEED = 250 // 滚动速度 (px/s)
const GLITCH_PROBABILITY = 1 // 故障效果触发概率 (0-1)
const GLITCH_INTERVAL = 500 // 故障效果触发间隔 (ms)
const GLITCH_DURATION = 300 // 故障效果持续时间 (ms)
// 双行配置：第二行更快且间距更大，以及两行整体纵向间距
const ROW2_SPEED_MULT = 1.2 // 第二行速度倍数（相对 SCROLL_SPEED）
const ROW2_GAP_FACTOR = 1.2 // 第二行间距系数（相对 PHOTO_GAP）
const ROW_STACK_GAP = 30 // 两行垂直间距（px）
// 第二行卡片尺寸（与第一行解耦）
const ROW2_PHOTO_WIDTH = 325 // 第二行照片宽度 (px)
const ROW2_PHOTO_HEIGHT = 250 // 第二行照片高度 (px)
const ROW2_BORDER_RADIUS = 16 // 第二行圆角大小 (px)
// 容器总高度按两行卡片高度累加，保证垂直居中与扫描线长度准确。1.2倍率保证hover缩放空间
const TOTAL_CONTAINER_HEIGHT = (PHOTO_HEIGHT + ROW2_PHOTO_HEIGHT + ROW_STACK_GAP) * 1.05
// 行滚动方向：-1 表示向左，1 表示向右
const ROW1_DIRECTION = -1 // 第一行向左滚动
const ROW2_DIRECTION = 1 // 第二行向右滚动（反向）
// ==============================

interface Props {
  photos: Photo[]
}

const props = defineProps<Props>()

const containerRef = ref<HTMLElement>()
// 两行像素干扰索引（独立控制每一行）
const glitchIndexRow1 = ref(-1)
const glitchIndexRow2 = ref(-1)
const glitchIndex = ref(-1) // 兼容旧变量，后续过渡移除
const glitchInterval = ref<ReturnType<typeof setInterval>>()
// 使用单列表 + rAF 平滑滚动与循环复用，避免关键帧重置带来的闪跳
const itemsRow1 = ref<Array<{ photo: Photo; uid: number }>>([])
const itemsRow2 = ref<Array<{ photo: Photo; uid: number }>>([])
const uidCounter = ref(0)
const requiredCountRow1 = ref<number>(8)
const requiredCountRow2 = ref<number>(8)
const offsetX = ref(0) // 当前轨道偏移量（px）
const offsetX2 = ref(0) // 第二行当前偏移（px）
const isPaused = ref(false)
const rafId = ref<number | null>(null)
let lastTs = 0

// 入场动画相关：使用相同缓入曲线统一透明度与滚动速度的进入节奏
const ENTRY_DURATION = 1000 // 入场渐显与速度缓启动画时长 (ms)
const entryOpacity = ref(0) // 容器透明度（0→1）
let entryStartTs = 0 // 入场动画起始时间戳（rAF 首帧赋值）

// 工具函数：限制到 [0,1]
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
// 缓动函数：缓入（由慢到快），符合“速度由慢到设定的速度”
const easeInCubic = (t: number) => {
  const x = clamp01(t)
  return x * x * x
}

// 暂停减速/恢复加速的基准时长（从 0 到 1 或从 1 到 0 的完整过渡时长）
const PAUSE_EASE_DURATION = ENTRY_DURATION
// 速度因子：控制跑马灯播放速度的系数，范围 0~1（0=完全暂停，1=全速播放）
const pauseFactor = ref(1)
// 标记是否正在执行暂停的减速过渡动画
let isDecelerating = false
// 暂停减速动画开始的时间戳（requestAnimationFrame 提供的时间）
let pauseEaseStartTs = 0
// 暂停开始时的初始速度因子，用于从当前速度平滑过渡到目标速度
let pauseEaseFromFactor = 1
// 减速动画的实际持续时长（根据速度变化量自适应调整）
let pauseEaseActualDuration = ENTRY_DURATION
// 标记是否正在执行恢复播放的加速过渡动画
let isAccelerating = false
// 恢复播放时加速动画开始的时间戳
let resumeEaseStartTs = 0
// 恢复播放开始时的初始速度因子（通常为 0）
let resumeEaseFromFactor = 0
// 加速动画的实际持续时长（根据速度变化量自适应调整）
let resumeEaseActualDuration = ENTRY_DURATION 
const easeOutCubic = (t: number) => {
  const x = clamp01(t)
  const inv = 1 - x
  return 1 - inv * inv * inv
}
// 实际布局测量相关：为了解决 CSS 响应式与 JS 常量不一致导致的错位问题
const measuredItemWidth = ref<number>(PHOTO_WIDTH + PHOTO_GAP)
const measuredItemWidth2 = ref<number>(PHOTO_WIDTH + Math.round(PHOTO_GAP * ROW2_GAP_FACTOR)) // 单项真实宽度（包含 gap）

// 从 DOM 测量首个 item 的宽度与 track 的 gap，确保与 CSS 一致
const measureLayout = () => {
  const container = containerRef.value
  if (!container) return

  // 第一行
  const track1 = container.querySelector('.row-1.marquee-track') as HTMLElement | null
  const item1 = container.querySelector('.row-1 .marquee-item') as HTMLElement | null
  let gap1 = PHOTO_GAP
  try {
    if (track1) {
      const cs1 = window.getComputedStyle(track1)
      const g1 = (cs1.getPropertyValue('gap') || cs1.getPropertyValue('column-gap') || '').trim()
      const p1 = parseFloat(g1 || '')
      if (!Number.isNaN(p1)) gap1 = p1
    }
  } catch {}
  let w1 = PHOTO_WIDTH
  if (item1) {
    const r1 = item1.getBoundingClientRect()
    if (r1 && r1.width > 0) w1 = r1.width
  }
  measuredItemWidth.value = w1 + gap1

  // 第二行
  const track2 = container.querySelector('.row-2.marquee-track') as HTMLElement | null
  const item2 = container.querySelector('.row-2 .marquee-item') as HTMLElement | null
  let gap2 = Math.round(PHOTO_GAP * ROW2_GAP_FACTOR)
  try {
    if (track2) {
      const cs2 = window.getComputedStyle(track2)
      const g2 = (cs2.getPropertyValue('gap') || cs2.getPropertyValue('column-gap') || '').trim()
      const p2 = parseFloat(g2 || '')
      if (!Number.isNaN(p2)) gap2 = p2
    }
  } catch {}
  let w2 = ROW2_PHOTO_WIDTH
  if (item2) {
    const r2 = item2.getBoundingClientRect()
    if (r2 && r2.width > 0) w2 = r2.width
  }
  measuredItemWidth2.value = w2 + gap2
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

// 基于给定的“单张+间距”宽度，计算这一行至少需要的卡片数量
const calculateRequiredPhotosFor = (itemWidth: number) => {
  if (!containerRef.value) return 10
  const containerWidth = containerRef.value.getBoundingClientRect().width || containerRef.value.offsetWidth
  const width = itemWidth || (PHOTO_WIDTH + PHOTO_GAP)
  const minRequired = Math.ceil((containerWidth * 1.5) / width)
  return Math.max(minRequired, 8)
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

  const required1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const required2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  requiredCountRow1.value = required1
  requiredCountRow2.value = required2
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
  itemsRow1.value = buildList(required1)
  itemsRow2.value = buildList(required2)
  offsetX.value = 0
  offsetX2.value = 0

  // 下一帧等待 DOM 确认渲染后精确测量一次，如果需要则重建数量
  await nextTick()
  measureLayout()
  const accurateRequired1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const accurateRequired2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  if (accurateRequired1 !== requiredCountRow1.value) {
    requiredCountRow1.value = accurateRequired1
    itemsRow1.value = buildList(accurateRequired1)
    offsetX.value = 0
  }
  if (accurateRequired2 !== requiredCountRow2.value) {
    requiredCountRow2.value = accurateRequired2
    itemsRow2.value = buildList(accurateRequired2)
    offsetX2.value = 0
  }
}

// 监听数据变化并初始化
watch(() => props.photos, initializePhotos, { immediate: true })

watch(isPaused, (paused) => {
  // 当 `isPaused` 变为 true 时（例如，鼠标进入容器）
  if (paused) {
    // 停止加速动画（如果正在进行中）
    isAccelerating = false
    // 启动减速动画
    isDecelerating = true
    pauseEaseStartTs = performance.now()
    // 捕获当前的 `pauseFactor` 值，作为减速动画的初始速度因子
    pauseEaseFromFactor = pauseFactor.value
    // 计算实际动画时长：根据速度变化量（从当前速度到 0）按比例缩放
    // 例如：从 1 到 0 需要 1200ms，从 0.5 到 0 只需要 600ms
    pauseEaseActualDuration = PAUSE_EASE_DURATION * pauseEaseFromFactor
  } else {
    // 当 `isPaused` 变为 false 时（例如，鼠标离开容器）
    // 停止减速动画
    isDecelerating = false
    // 启动加速动画，使速度平滑恢复到全速
    isAccelerating = true
    resumeEaseStartTs = performance.now()
    // 捕获当前的 `pauseFactor` 值（通常为 0 或接近 0）
    resumeEaseFromFactor = pauseFactor.value
    // 计算实际动画时长：根据速度变化量（从当前速度到 1）按比例缩放
    // 例如：从 0 到 1 需要 1200ms，从 0.5 到 1 只需要 600ms
    resumeEaseActualDuration = PAUSE_EASE_DURATION * (1 - resumeEaseFromFactor)
  }
})

// 滚动循环：按速度推进，移出首项并追加新随机项，保证无缝
const tick = (ts: number) => {
  // 入场动画进度：以 rAF 的时间戳为基准，避免系统时钟误差
  if (entryStartTs === 0) entryStartTs = ts
  const rawProgress = (ts - entryStartTs) / ENTRY_DURATION
  const easedProgress = easeInCubic(rawProgress)
  entryOpacity.value = easedProgress
  // 使用 pauseFactor 统一控制，禁用直接暂停
  if (false) {
    lastTs = ts
  } else {
  if (isDecelerating) {
    // 执行暂停时的减速动画：从当前速度平滑过渡到 0
    // 使用自适应时长，避免极短时长导致除以 0 的问题
    const duration = Math.max(pauseEaseActualDuration, 16) // 至少 1 帧（约 16ms）
    const t = (ts - pauseEaseStartTs) / duration
    if (t >= 1) {
      pauseFactor.value = 0
      isDecelerating = false
    } else {
      const e = easeOutCubic(t)
      pauseFactor.value = pauseEaseFromFactor * (1 - e)
    }
  } else if (isAccelerating) {
    // 执行恢复播放时的加速动画：从当前速度平滑过渡到 1
    // 使用自适应时长，避免极短时长导致除以 0 的问题
    const duration = Math.max(resumeEaseActualDuration, 16) // 至少 1 帧（约 16ms）
    const t = (ts - resumeEaseStartTs) / duration
    if (t >= 1) {
      pauseFactor.value = 1
      isAccelerating = false
    } else {
      const e = easeInCubic(t)
      pauseFactor.value = resumeEaseFromFactor + (1 - resumeEaseFromFactor) * e
    }
  } else {
    // 只有在既不减速也不加速时，才应用瞬时速度
    pauseFactor.value = isPaused.value ? 0 : 1
  }
  const dt = lastTs ? (ts - lastTs) / 1000 : 0
    const speedFactor = easedProgress * pauseFactor.value
    // 基于方向的位移（>0 向右，<0 向左）
    const delta1 = SCROLL_SPEED * speedFactor * dt * ROW1_DIRECTION
    offsetX.value += delta1
    const delta2 = SCROLL_SPEED * ROW2_SPEED_MULT * speedFactor * dt * ROW2_DIRECTION
    offsetX2.value += delta2

    const itemWidth1 = measuredItemWidth.value || (PHOTO_WIDTH + PHOTO_GAP)
    const itemWidth2 = measuredItemWidth2.value || (PHOTO_WIDTH + Math.round(PHOTO_GAP * ROW2_GAP_FACTOR))

    // 第一行循环无缝拼接（按方向判断）
    if (ROW1_DIRECTION < 0) {
      while (offsetX.value <= -itemWidth1 && itemsRow1.value.length > 0) {
        offsetX.value += itemWidth1
        itemsRow1.value.shift()!
        const last1 = itemsRow1.value[itemsRow1.value.length - 1]
        const next1 = nextRandomPhoto(last1?.photo?.id)
        itemsRow1.value.push({ photo: next1, uid: uidCounter.value++ })
      }
    } else {
      while (offsetX.value >= itemWidth1 && itemsRow1.value.length > 0) {
        offsetX.value -= itemWidth1
        const first1 = itemsRow1.value[0]
        const next1 = nextRandomPhoto(first1?.photo?.id)
        itemsRow1.value.pop()
        itemsRow1.value.unshift({ photo: next1, uid: uidCounter.value++ })
      }
    }

    // 第二行循环无缝拼接（按方向判断）
    if (ROW2_DIRECTION < 0) {
      while (offsetX2.value <= -itemWidth2 && itemsRow2.value.length > 0) {
        offsetX2.value += itemWidth2
        itemsRow2.value.shift()!
        const last2 = itemsRow2.value[itemsRow2.value.length - 1]
        const next2 = nextRandomPhoto(last2?.photo?.id)
        itemsRow2.value.push({ photo: next2, uid: uidCounter.value++ })
      }
    } else {
      while (offsetX2.value >= itemWidth2 && itemsRow2.value.length > 0) {
        offsetX2.value -= itemWidth2
        const first2 = itemsRow2.value[0]
        const next2 = nextRandomPhoto(first2?.photo?.id)
        itemsRow2.value.pop()
        itemsRow2.value.unshift({ photo: next2, uid: uidCounter.value++ })
      }
    }
    lastTs = ts
  }
  rafId.value = requestAnimationFrame(tick)
}

// 动画样式
const trackStyle1 = computed(() => {
  return {
    transform: `translateX(${offsetX.value}px)`,
    gap: `${PHOTO_GAP}px`,
    columnGap: `${PHOTO_GAP}px`
  } as Record<string, string>
})
const trackStyle2 = computed(() => {
  const gap2 = Math.round(PHOTO_GAP * ROW2_GAP_FACTOR)
  return {
    transform: `translateX(${offsetX2.value}px)`,
    gap: `${gap2}px`,
    columnGap: `${gap2}px`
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
    // 随机触发像素干扰效果
    if (Math.random() < GLITCH_PROBABILITY) {
      const chooseRow2 = Math.random() < 1
      if (chooseRow2) {
        const len2 = itemsRow2.value.length
        if (len2 > 0) {
          glitchIndexRow2.value = Math.floor(Math.random() * len2)
          setTimeout(() => {
            glitchIndexRow2.value = -1
          }, GLITCH_DURATION)
        }
      } else {
        const len1 = itemsRow1.value.length
        if (len1 > 0) {
          glitchIndexRow1.value = Math.floor(Math.random() * len1)
          setTimeout(() => {
            glitchIndexRow1.value = -1
          }, GLITCH_DURATION)
        }
      }
    }
  }, GLITCH_INTERVAL)
}

// 统一的窗口尺寸响应处理：尽量只在必要时重建，避免频繁抖动
const handleResize = () => {
  // 尺寸变化后先重新测量 item 宽度，再判断是否需要重建
  measureLayout()
    const newCount1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const newCount2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  if (newCount1 !== requiredCountRow1.value || newCount2 !== requiredCountRow2.value) {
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
  height: v-bind('TOTAL_CONTAINER_HEIGHT + "px"');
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

/* 扫描线效果：由上至下并上下往返（ping-pong） */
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
  /* 使用 alternate 使扫描线在上下之间往返运动 */
  animation: scan 3s linear infinite alternate;
  z-index: 20;
  pointer-events: none;
}

@keyframes scan {
  0% {
    transform: translateY(0);
  }
  100% {
    transform: translateY(v-bind('TOTAL_CONTAINER_HEIGHT + "px"'));
  }
}

/* 双行容器：垂直堆叠两条跑马灯轨道，并整体居中 */
.marquee-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: v-bind('ROW_STACK_GAP + "px"');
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
}
.row-1 .marquee-item {
  width: v-bind('PHOTO_WIDTH + "px"');
}
.row-2 .marquee-item {
  width: v-bind('ROW2_PHOTO_WIDTH + "px"');
}

.photo-frame {
  position: relative;
  width: 100%;
  /* 高度与圆角在不同行上单独指定，见下方 .row-1/.row-2 */
  overflow: hidden;
  background: rgba(10, 10, 31, 0.6);
  backdrop-filter: blur(10px);
  transition: transform 0.3s ease;
  will-change: transform;
  transform: translateZ(0);
}

.row-1 .photo-frame {
  height: v-bind('PHOTO_HEIGHT + "px"');
  border-radius: v-bind('BORDER_RADIUS + "px"');
}

.row-2 .photo-frame {
  height: v-bind('ROW2_PHOTO_HEIGHT + "px"');
  border-radius: v-bind('ROW2_BORDER_RADIUS + "px"');
}

.photo-frame:hover {
  transform: scale(1.05) translateZ(0);
}

/* 霓虹边框 */
.frame-border {
  position: absolute;
  /* 镂空边框厚度，即彩色边框厚度 */
  inset: -1px;
  /* 默认圆角在不同行上单独指定，见下方 .row-1/.row-2 */
  padding: 3px;
  background: linear-gradient(
    135deg,
    #e9e645 0%,
    #73f079 25%,
    #16c2d5 50%,
    #e36ef5 75%,
    #61b8f3 100%
  );
  background-size: 200% 200%;
  animation: gradient-shift 3s ease infinite;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}

.row-1 .frame-border {
  border-radius: v-bind('BORDER_RADIUS + "px"');
}

.row-2 .frame-border {
  border-radius: v-bind('ROW2_BORDER_RADIUS + "px"');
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


/* 响应式 */
@media (max-width: 1024px) {
  .marquee-container {
    height: v-bind('TOTAL_CONTAINER_HEIGHT + "px"');
  }

  /* 移除固定卡片尺寸，沿用变量驱动的行内尺寸 */

  @keyframes scan {
    100% {
      transform: translateY(v-bind('TOTAL_CONTAINER_HEIGHT + "px"'));
    }
  }
}

@media (max-width: 768px) {
  .marquee-container {
    height: v-bind('TOTAL_CONTAINER_HEIGHT + "px"');
  }

  /* 移除固定卡片尺寸，沿用变量驱动的行内尺寸 */

  .photo-title {
    font-size: 16px;
  }

  .photo-date {
    font-size: 12px;
  }

  @keyframes scan {
    100% {
      transform: translateY(v-bind('TOTAL_CONTAINER_HEIGHT + "px"'));
    }
  }
}
</style>
