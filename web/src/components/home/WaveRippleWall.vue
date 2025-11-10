<template>
  <div class="wave-ripple-wall" @click="handleClick">
    <!-- 上部网格区域 -->
    <div class="grid-section top-section" :style="topSectionStyle">
      <div
        v-for="(item, index) in topGridPhotos"
        :key="`top-${item.id}`"
        ref="topPhotoRefs"
        class="photo-card"
        :style="getPhotoStyle(index, 'top')"
      >
        <div
          class="card-inner"
          :class="{ flipped: item.isFlipped }"
          :style="getCardInnerStyle(index, 'top')"
        >
          <div class="card-face card-front">
            <img :src="item.photo.thumbnailUrl" :alt="item.photo.title || '照片'" />
          </div>
          <div class="card-face card-back">
            <img
              v-if="item.backPhoto"
              :src="item.backPhoto.thumbnailUrl"
              :alt="item.backPhoto.title || '照片'"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- 下部网格区域 -->
    <div class="grid-section bottom-section" :style="bottomSectionStyle">
      <div
        v-for="(item, index) in bottomGridPhotos"
        :key="`bottom-${item.id}`"
        ref="bottomPhotoRefs"
        class="photo-card"
        :style="getPhotoStyle(index, 'bottom')"
      >
        <div
          class="card-inner"
          :class="{ flipped: item.isFlipped }"
          :style="getCardInnerStyle(index, 'bottom')"
        >
          <div class="card-face card-front">
            <img :src="item.photo.thumbnailUrl" :alt="item.photo.title || '照片'" />
          </div>
          <div class="card-face card-back">
            <img
              v-if="item.backPhoto"
              :src="item.backPhoto.thumbnailUrl"
              :alt="item.backPhoto.title || '照片'"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import type { Photo } from '@/stores/photos'

interface Props {
  photos: Photo[]
  carouselTop: number
  carouselHeight: number
}

const props = defineProps<Props>()

// ========== 数据结构 ==========
interface PhotoItem {
  id: string
  photo: Photo
  backPhoto: Photo | null
  isFlipped: boolean
}

interface Ripple {
  centerX: number
  centerY: number
  radius: number
  maxRadius: number
  startTime: number
}

// ========== 响应式状态 ==========
const topPhotoRefs = ref<HTMLElement[]>([])
const bottomPhotoRefs = ref<HTMLElement[]>([])
const topGridPhotos = ref<PhotoItem[]>([])
const bottomGridPhotos = ref<PhotoItem[]>([])
const ripples = ref<Ripple[]>([])
const rafId = ref<number>(0)
const flipTimer = ref<NodeJS.Timeout | null>(null)
const rippleTimer = ref<NodeJS.Timeout | null>(null) // 自动波纹定时器
// 网格参数（通过JS计算确保不溢出）
const gridColumns = ref<number>(0)
const cardSize = ref<number>(130)

// ========== 配置常量 ==========
const RIPPLE_SPEED = 300 // px/s
const RIPPLE_WIDTH = 100 // 波纹宽度（px）
// 最大半径改为动态计算（视口对角线），更符合方案5描述
const getMaxRippleRadius = () => Math.hypot(window.innerWidth, window.innerHeight)
// 翻牌间隔（采用随机区间，降低频率）
const FLIP_MIN_INTERVAL = 3000 // 3s
const FLIP_MAX_INTERVAL = 5000 // 5s
const MAX_SIMULTANEOUS_FLIPS = 5 // 最多同时翻转数量
const FADE_DISTANCE = 100 // 边缘渐隐距离（px）
const RIPPLE_INTERVAL_MS = 3000 // 自动波纹触发间隔（ms）

// ========== 计算属性 ==========
// 上部区域样式（从顶部到跑马灯顶部）
const topSectionStyle = computed(() => {
  return {
    top: '0',
    height: `${props.carouselTop}px`,
    '--columns': String(Math.max(1, gridColumns.value || 1)),
    '--card-size': `${cardSize.value}px`,
    '--gap': '10px',
    '--padding-x': '20px',
    '--padding-y': '20px',
  } as Record<string, string>
})

// 下部区域样式（从跑马灯底部到窗口底部）
const bottomSectionStyle = computed(() => {
  const bottomTop = props.carouselTop + props.carouselHeight
  return {
    top: `${bottomTop}px`,
    height: `calc(100vh - ${bottomTop}px)`,
    '--columns': String(Math.max(1, gridColumns.value || 1)),
    '--card-size': `${cardSize.value}px`,
    '--gap': '10px',
    '--padding-x': '20px',
    '--padding-y': '20px',
  } as Record<string, string>
})

// ========== 工具函数 ==========
// 随机数生成
const random = (min: number, max: number) => Math.random() * (max - min) + min

// 随机选择照片（避免重复）
const getRandomPhoto = (excludeId?: string): Photo => {
  const available = props.photos.filter((p) => p.id !== excludeId)
  if (available.length === 0) return props.photos[0]
  return available[Math.floor(Math.random() * available.length)]
}

// 洗牌算法
const shuffle = <T>(array: T[]): T[] => {
  const arr = [...array]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

// ========== 网格初始化 ==========
const initializeGrids = () => {
  if (!props.photos || props.photos.length === 0) {
    console.log('[WaveRippleWall] 无照片可初始化')
    return
  }

  // 如果跑马灯尺寸还未计算好，暂不初始化
  if (props.carouselTop === 0 || props.carouselHeight === 0) {
    console.log('[WaveRippleWall] 等待跑马灯尺寸计算...')
    return
  }

  // 随机打乱照片
  const shuffledPhotos = shuffle(props.photos)

  // 根据窗口宽度与CSS参数精确计算列数与卡片大小，避免溢出
  const paddingX = 40 // 与CSS保持一致：左右各20px
  const paddingY = 40 // 与CSS保持一致：上下各20px
  const gap = 10 // 与CSS保持一致
  const base = 130 // 目标最小尺寸
  const windowWidth = window.innerWidth

  const columns = Math.max(1, Math.floor((windowWidth - paddingX + gap) / (base + gap)))
  const exactCardSize = Math.max(
    60,
    Math.floor(((windowWidth - paddingX) - (columns - 1) * gap) / columns)
  )

  gridColumns.value = columns
  cardSize.value = exactCardSize

  // 上部区域：使用 floor 确保不溢出（不强制至少一行，避免空间不足时挤占跑马灯）
  const topHeight = props.carouselTop
  const topAvail = Math.max(0, topHeight - paddingY)
  const topRows = Math.max(0, Math.floor((topAvail + gap) / (exactCardSize + gap)))
  const topPhotoCount = Math.min(columns * topRows, Math.floor(shuffledPhotos.length / 2))

  // 下部区域：同样使用 floor，避免溢出视口底部
  const bottomHeight = window.innerHeight - props.carouselTop - props.carouselHeight
  const bottomAvail = Math.max(0, bottomHeight - paddingY)
  const bottomRows = Math.max(0, Math.floor((bottomAvail + gap) / (exactCardSize + gap)))
  const bottomPhotoCount = Math.min(columns * bottomRows, shuffledPhotos.length - topPhotoCount)

  // 初始化上部网格
  topGridPhotos.value = shuffledPhotos.slice(0, topPhotoCount).map((photo) => ({
    id: photo.id,
    photo,
    backPhoto: null,
    isFlipped: false,
  }))

  // 初始化下部网格
  bottomGridPhotos.value = shuffledPhotos
    .slice(topPhotoCount, topPhotoCount + bottomPhotoCount)
    .map((photo) => ({
      id: photo.id,
      photo,
      backPhoto: null,
      isFlipped: false,
    }))

  console.log(`[WaveRippleWall] 初始化成功：上部${topPhotoCount}张（${topHeight}px），下部${bottomPhotoCount}张（${bottomHeight}px）`)
}

// ========== 翻牌系统 ==========
// 翻转照片
const flipPhoto = (item: PhotoItem) => {
  item.isFlipped = !item.isFlipped

  if (item.isFlipped && !item.backPhoto) {
    // 加载背面随机照片
    item.backPhoto = getRandomPhoto(item.photo.id)
  }
}

// 启动翻牌调度器（使用 setTimeout + 随机间隔，降低频率；每次2-3张）
const scheduleNextFlip = () => {
  const delay = Math.floor(random(FLIP_MIN_INTERVAL, FLIP_MAX_INTERVAL))
  flipTimer.value = setTimeout(() => {
    const allPhotos = [...topGridPhotos.value, ...bottomGridPhotos.value]
    const available = allPhotos.filter((p) => !p.isFlipped)

    if (available.length > 0) {
      const count = Math.floor(random(2, 4)) // 2-3张
      const toFlip = shuffle(available).slice(0, Math.min(count, MAX_SIMULTANEOUS_FLIPS))

      toFlip.forEach((item) => {
        flipPhoto(item)

        // 3秒后翻回
        setTimeout(() => {
          if (item.isFlipped) flipPhoto(item)
        }, 3000)
      })
    }

    // 继续调度下一次
    scheduleNextFlip()
  }, delay)
}

const startFlipScheduler = () => {
  if (flipTimer.value) return
  scheduleNextFlip()
}

// 停止翻牌调度器
const stopFlipScheduler = () => {
  if (flipTimer.value) {
    clearTimeout(flipTimer.value as unknown as number)
    flipTimer.value = null
  }
}

// ========== 波纹系统 ==========
// 点击创建波纹
const handleClick = (event: MouseEvent) => {
  ripples.value.push({
    centerX: event.clientX,
    centerY: event.clientY,
    radius: 0,
    maxRadius: getMaxRippleRadius(),
    startTime: Date.now(),
  })

  // 限制波纹数量
  if (ripples.value.length > 3) {
    ripples.value.shift()
  }
}

// 动画循环
const tick = () => {
  const now = Date.now()

  // 更新波纹
  ripples.value = ripples.value.filter((ripple) => {
    const elapsed = (now - ripple.startTime) / 1000
    ripple.radius = elapsed * RIPPLE_SPEED

    // 移除已完成的波纹
    return ripple.radius < ripple.maxRadius
  })

  rafId.value = requestAnimationFrame(tick)
}

// 创建随机波纹（用于自动触发）
const createRandomRipple = () => {
  const vw = window.innerWidth
  const vh = window.innerHeight

  // 随机生成中心点，覆盖全屏（包含跑马灯区域），视觉上更自然
  const x = Math.random() * vw
  const y = Math.random() * vh

  ripples.value.push({
    centerX: x,
    centerY: y,
    radius: 0,
    maxRadius: getMaxRippleRadius(),
    startTime: Date.now(),
  })

  // 限制波纹数量，避免性能压力
  if (ripples.value.length > 3) {
    ripples.value.shift()
  }
}

// 启动自动波纹调度器
const startRippleScheduler = () => {
  if (rippleTimer.value) return
  rippleTimer.value = setInterval(() => {
    createRandomRipple()
  }, RIPPLE_INTERVAL_MS)
}

// 停止自动波纹调度器
const stopRippleScheduler = () => {
  if (rippleTimer.value) {
    clearInterval(rippleTimer.value)
    rippleTimer.value = null
  }
}

// 计算波纹对照片的影响
// 数学工具
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}
const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t)
const easeInOutQuad = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

// 计算波纹对照片的影响（统一在此计算缩放、亮度、灰度；旋转交由 card-inner 处理）
const getRippleEffect = (photoRect: DOMRect) => {
  let scale = 1
  let brightness = 1
  let grayscale = 60 // 默认灰度
  let maxPhase = 0 // 用于旋转的阶段（交给 card-inner）

  const cx = photoRect.left + photoRect.width / 2
  const cy = photoRect.top + photoRect.height / 2

  ripples.value.forEach((ripple) => {
    const dx = cx - ripple.centerX
    const dy = cy - ripple.centerY
    const distance = Math.hypot(dx, dy)

    // 1) 旋转/缩放的阶段值：在波纹带宽内由0到1
    const phase = clamp((ripple.radius - (distance - RIPPLE_WIDTH)) / (2 * RIPPLE_WIDTH), 0, 1)
    maxPhase = Math.max(maxPhase, phase)

    // 2) 亮度与灰度：中心最强，向边缘衰减，随半径扩散
    const eps = 1
    let discIntensity = 0
    if (ripple.radius > eps) {
      if (distance <= ripple.radius) {
        // 圆盘区域内：中心最强，线性递减到半径处
        discIntensity = clamp(1 - distance / ripple.radius, 0, 1)
      } else if (distance <= ripple.radius + RIPPLE_WIDTH) {
        // 半径外的过渡带：平滑衰减
        discIntensity = clamp(1 - (distance - ripple.radius) / RIPPLE_WIDTH, 0, 1) * 0.5
      }
    }

    // 合并亮度与灰度（取多个波纹的最大影响）
    brightness = Math.max(brightness, 1 + 0.6 * discIntensity)
    grayscale = Math.min(grayscale, 60 * (1 - discIntensity))

    // 3) 缩放时间轴（与phase绑定）：0→缩0.95→放1.05→缩0.95→回1
    if (phase > 0) {
      let s = 1
      if (phase <= 0.25) {
        s = 1 - 0.05 * easeOutQuad(phase / 0.25)
      } else if (phase <= 0.5) {
        s = 0.95 + 0.10 * easeInOutQuad((phase - 0.25) / 0.25)
      } else if (phase <= 0.75) {
        s = 1.05 - 0.10 * easeInOutQuad((phase - 0.5) / 0.25)
      } else {
        s = 0.95 + 0.05 * easeOutQuad((phase - 0.75) / 0.25)
      }
      scale = Math.max(scale, s)
    }
  })

  return { scale, brightness, grayscale, maxPhase }
}

// 计算边缘渐隐
const getEdgeFade = (photoRect: DOMRect, section: 'top' | 'bottom') => {
  const windowHeight = window.innerHeight
  const windowWidth = window.innerWidth

  // 计算到边缘的距离
  const distanceToTop = photoRect.top
  const distanceToBottom = windowHeight - photoRect.bottom
  const distanceToLeft = photoRect.left
  const distanceToRight = windowWidth - photoRect.right

  // 计算透明度
  let opacity = 1

  // 上下边缘渐隐
  if (section === 'top' && distanceToTop < FADE_DISTANCE) {
    opacity *= Math.max(0.1, distanceToTop / FADE_DISTANCE)
  }
  if (section === 'bottom' && distanceToBottom < FADE_DISTANCE) {
    opacity *= Math.max(0.1, distanceToBottom / FADE_DISTANCE)
  }

  // 左右边缘渐隐
  if (distanceToLeft < FADE_DISTANCE) {
    opacity *= Math.max(0.1, distanceToLeft / FADE_DISTANCE)
  }
  if (distanceToRight < FADE_DISTANCE) {
    opacity *= Math.max(0.1, distanceToRight / FADE_DISTANCE)
  }

  return opacity
}

// 获取照片样式（外层：缩放、透明度、亮度/灰度）
const getPhotoStyle = (index: number, section: 'top' | 'bottom') => {
  const photoRefs = section === 'top' ? topPhotoRefs.value : bottomPhotoRefs.value
  const photoElement = photoRefs[index]

  // 默认样式
  let baseOpacity = 1.0  // 改为1.0，让照片完全可见
  let scale = 1
  let brightness = 1
  let grayscale = 60

  // 如果元素存在，计算边缘渐隐
  if (photoElement) {
    const rect = photoElement.getBoundingClientRect()
    const edgeFade = getEdgeFade(rect, section)
    baseOpacity = edgeFade

    // 如果有波纹，计算波纹效果
    if (ripples.value.length > 0) {
      const rippleEffect = getRippleEffect(rect)
      scale = rippleEffect.scale
      brightness = rippleEffect.brightness
      grayscale = rippleEffect.grayscale
    }
  }

  const finalOpacity = Math.max(0.15, 0.5 * baseOpacity)  // 最小透明度从0.1提高到0.15

  return {
    opacity: finalOpacity,
    transform: `scale(${scale})`,
    filter: `brightness(${brightness}) grayscale(${grayscale}%)`,
  }
}

// 获取卡片内层样式（内层：翻页旋转，叠加随机翻页与波纹阶段）
const getCardInnerStyle = (index: number, section: 'top' | 'bottom') => {
  const list = section === 'top' ? topGridPhotos.value : bottomGridPhotos.value
  const photoRefs = section === 'top' ? topPhotoRefs.value : bottomPhotoRefs.value
  const item = list[index]
  const el = photoRefs[index]

  let baseRotate = item && item.isFlipped ? 180 : 0
  let rippleRotate = 0

  if (el && ripples.value.length > 0) {
    const rect = el.getBoundingClientRect()
    const { maxPhase } = getRippleEffect(rect)

    if (maxPhase > 0) {
      // 在phase中段快速翻页：0.4→0.6 旋转到180；0.6→1.0 回到360（等同0）
      if (maxPhase <= 0.4) {
        rippleRotate = 0
      } else if (maxPhase <= 0.6) {
        const t = smoothstep(0.4, 0.6, maxPhase)
        rippleRotate = 180 * t
      } else {
        const t = smoothstep(0.6, 1.0, maxPhase)
        rippleRotate = 180 + 180 * t // 至360度
      }
    }
  }

  const total = baseRotate + rippleRotate
  return {
    transform: `rotateY(${total}deg)`,
  }
}

// ========== 生命周期 ==========
onMounted(() => {
  console.log('[WaveRippleWall] 组件挂载')

  // 等待 DOM 更新后初始化
  nextTick(() => {
    initializeGrids()
    startFlipScheduler()
    tick() // 启动动画循环
    startRippleScheduler() // 启动自动波纹

    // 调试：检查照片数量
    setTimeout(() => {
      console.log('[WaveRippleWall] DOM检查：', {
        上部照片数: topGridPhotos.value.length,
        下部照片数: bottomGridPhotos.value.length,
        上部refs数: topPhotoRefs.value.length,
        下部refs数: bottomPhotoRefs.value.length,
      })
    }, 1000)
  })

  // 监听窗口大小变化
  window.addEventListener('resize', handleResize)
})

onUnmounted(() => {
  console.log('[WaveRippleWall] 组件卸载')
  stopFlipScheduler()
  stopRippleScheduler()
  if (rafId.value) {
    cancelAnimationFrame(rafId.value)
  }
  window.removeEventListener('resize', handleResize)
})

// 窗口大小变化处理
const handleResize = () => {
  initializeGrids()
}

// 监听 props 变化
watch(() => [props.carouselTop, props.carouselHeight], () => {
  nextTick(() => {
    initializeGrids()
  })
})

watch(() => props.photos, () => {
  if (props.photos && props.photos.length > 0) {
    initializeGrids()
  }
}, { immediate: true })
</script>

<style scoped lang="scss">
.wave-ripple-wall {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  /* 分层调整：将背景网格置于粒子背景之上、跑马灯之下，确保可见且不遮挡主要内容 */
  z-index: 3;
  pointer-events: auto;
  overflow: hidden;
}

.grid-section {
  position: absolute;
  width: 100%;
  display: grid;
  /* 使用JS计算的列数与卡片尺寸，确保不溢出 */
  grid-template-columns: repeat(var(--columns, 6), var(--card-size, 130px));
  grid-auto-rows: var(--card-size, 130px);
  gap: var(--gap, 10px);
  padding: var(--padding-y, 20px) var(--padding-x, 20px);
  box-sizing: border-box;
  overflow: hidden; /* 裁剪溢出，防止跨越跑马灯与视口边界 */
  justify-content: center; /* 避免列数因舍入导致的左右空隙不均 */
  align-content: center; /* 垂直方向居中放置网格轨道 */
}

.top-section {
  /* 动态设置 */
}

.bottom-section {
  /* 动态设置 */
}

.photo-card {
  aspect-ratio: 1;
  perspective: 1000px;
  transition: opacity 0.3s ease, transform 0.3s ease, filter 0.3s ease;
  transform: translateZ(0); /* GPU 加速 */
  will-change: transform, opacity, filter;
  cursor: pointer;

  &:hover {
    .card-inner {
      box-shadow: 0 0 20px rgba(22, 194, 213, 0.3);
    }
  }
}

.card-inner {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 0.6s ease, box-shadow 0.3s ease;
  border-radius: 8px;
}

/* 随机翻页由行内样式控制旋转角度，保留类名仅用于潜在样式钩子 */
.card-inner.flipped {}

.card-face {
  position: absolute;
  width: 100%;
  height: 100%;
  backface-visibility: hidden;
  border-radius: 8px;
  overflow: hidden;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.card-front {
  /* 正面 */
}

.card-back {
  transform: rotateY(180deg);
}

/* 响应式调整 */
@media (max-width: 768px) {
  .grid-section {
    /* 移动端通过变量降级尺寸，保持JS计算布局一致 */
    --card-size: 100px;
    --gap: 8px;
    --padding-x: 10px;
  }
}
</style>
