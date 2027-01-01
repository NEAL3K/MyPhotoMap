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
        <div class="photo-frame" :style="{ '--bg-url': `url(${item.photo.thumbnailUrl})` }">
          <div class="photo-glow"></div>
          <div class="photo-content">
            <GlitchImage :src="item.photo.thumbnailUrl" :alt="item.photo.title || (isEnglish ? 'Photo' : '照片')" />
            <div class="photo-overlay">
              <div class="photo-title">{{ item.photo.title || ui('未命名') }}</div>
              <div class="photo-date">{{ formatDate(item.photo) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="marquee-track row row-2" :style="trackStyle2">
      <div v-for="(item, index) in itemsRow2" :key="item.uid" class="marquee-item">
        <div class="photo-frame" :style="{ '--bg-url': `url(${item.photo.thumbnailUrl})` }">
          <div class="photo-glow"></div>
          <div class="photo-content">
            <GlitchImage :src="item.photo.thumbnailUrl" :alt="item.photo.title || (isEnglish ? 'Photo' : '照片')" />
            <div class="photo-overlay">
              <div class="photo-title">{{ item.photo.title || ui('未命名') }}</div>
              <div class="photo-date">{{ formatDate(item.photo) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  </div>
</template>

<script setup lang="ts">
import { useFilterFields } from '../../composables/photoFields'
import { ui, isEnglish } from '../../composables/uiText'
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import type { Photo } from '@/stores/photos'
import { localWallTime } from '@/utils/localDay'
import GlitchImage from './GlitchImage.vue'

// ========== 配置常量 ==========
// 说明：以下为默认视觉与动画配置，尽量保持与 CSS 一致
// 响应式尺寸配置：支持视口宽度百分比3:2
const PHOTO_HIGHT_PERCENTAGE = 0.325 // 只需要改这个值，其他值会自动计算（从0.375调整为0.31，减小约17%）
const PHOTO_WIDTH = computed(() => PHOTO_HEIGHT.value * 0.67) // 照片宽度 (px)，初始值 230
const PHOTO_HEIGHT = ref(370) // 照片高度 (px)
const PHOTO_GAP_PERCENTAGE = 0.07
const PHOTO_GAP = ref(20) // 照片横向间距 (px)
const CONTAINER_HEIGHT = ref(250) // 容器高度 (px)
const BORDER_RADIUS = 16 // 圆角大小 (px)
const SCROLL_SPEED = 250 // 滚动速度 (px/s)
// 双行配置：第二行更快且间距更大，以及两行整体纵向间距
const ROW2_SPEED_MULT = 1.2 // 第二行速度倍数（相对 SCROLL_SPEED）
const ROW2_GAP_FACTOR = 1.2 // 第二行间距系数（相对 PHOTO_GAP）
const ROW_STACK_GAP_PERCENTAGE = 0.07 // 两行垂直间距（px），增加以容纳光晕
const ROW_STACK_GAP = ref(60) // 两行垂直间距（px），增加以容纳光晕
// 第二行卡片尺寸（与第一行解耦）
const ROW2_PHOTO_WIDTH = computed(() => PHOTO_HEIGHT.value) // 第二行照片宽度 (px)
const ROW2_PHOTO_HEIGHT = computed(() => PHOTO_WIDTH.value) // 第二行照片高度 (px)
const ROW2_BORDER_RADIUS = 16 // 第二行圆角大小 (px)
// 容器总高度按两行卡片高度累加，保证垂直居中与扫描线长度准确。放大倍率保证hover缩放与光晕空间
const CONTAINER_HEIGHT_FACTOR = 1.05
const TOTAL_CONTAINER_HEIGHT = computed(() => CONTAINER_HEIGHT_FACTOR * (PHOTO_HEIGHT.value + ROW2_PHOTO_HEIGHT.value + ROW_STACK_GAP.value))
// 行滚动方向：-1 表示向左，1 表示向右
const ROW1_DIRECTION = -1 // 第一行向左滚动
const ROW2_DIRECTION = 1 // 第二行向右滚动（反向）
// ==============================

// ========== 响应式尺寸计算 ==========
// 根据视口宽度动态调整照片尺寸
const calculateResponsiveSizes = () => {
  const vh = window.innerHeight

  PHOTO_HEIGHT.value = vh * PHOTO_HIGHT_PERCENTAGE

  // 间距也可响应式调整
  PHOTO_GAP.value = PHOTO_WIDTH.value * PHOTO_GAP_PERCENTAGE
  ROW_STACK_GAP.value = PHOTO_HEIGHT.value * ROW_STACK_GAP_PERCENTAGE

  // 计算标题位置并通知父组件Home.vue
  calculateAndEmitTitlePosition()
}

// 计算标题应该放置的位置（居中于顶栏和跑马灯之间）以及跑马灯的尺寸信息
const calculateAndEmitTitlePosition = () => {
  const screenHeight = window.innerHeight
  // 消除Container放大倍率的影响
  const marqueeHeight = TOTAL_CONTAINER_HEIGHT.value / CONTAINER_HEIGHT_FACTOR
  const marqueeTop = (screenHeight - marqueeHeight) / 2 // 跑马灯垂直居中的 top 值

  // 标题位置：顶栏底部和跑马灯顶部的中点
  const titleTop =  marqueeTop / 2

  emit('titlePosition', titleTop)
  // 传递跑马灯的位置和高度信息，供 WaveRippleWall 组件计算避让区域
  emit('carouselDimension', marqueeTop, marqueeHeight)
}
// ======================================

interface Props {
  photos: Photo[]
}

const props = defineProps<Props>()

// 定义 emits，用于向Home.vue传递计算好的标题位置和跑马灯尺寸
const emit = defineEmits<{
  titlePosition: [topPx: number]
  carouselDimension: [top: number, height: number]
  // 向父组件通知当前跑马灯速度因子（0~1）
  speedFactor: [factor: number]
}>()

// ========== 照片方向分类 ==========
// 将照片按竖版/横版分类，用于不同行的展示
const portraitPhotos = computed(() => {
  // 竖版：宽高比 < 1（高度 > 宽度）
  return props.photos.filter(p => p.aspectRatio && p.aspectRatio < 1)
})

const landscapePhotos = computed(() => {
  // 横版：宽高比 >= 1（宽度 >= 高度）
  return props.photos.filter(p => p.aspectRatio && p.aspectRatio >= 1)
})
// ==================================

const containerRef = ref<HTMLElement>()
// 仅在 hover 时触发故障效果，因此不再需要行内索引与定时器
// 使用单列表 + rAF 平滑滚动与循环复用，避免关键帧重置带来的闪跳
const itemsRow1 = ref<Array<{ photo: Photo; uid: number }>>([])
const itemsRow2 = ref<Array<{ photo: Photo; uid: number }>>([])
useFilterFields(() => [...itemsRow1.value, ...itemsRow2.value].map(item => item.photo), 'card')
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
// 记录上一次向外发送的速度因子与时间，用于节流事件
const lastEmitSpeedFactor = ref(0)
let lastEmitSpeedTs = 0
// 实际布局测量相关：为了解决 CSS 响应式与 JS 常量不一致导致的错位问题
const measuredItemWidth = ref<number>(PHOTO_WIDTH.value + PHOTO_GAP.value)
const measuredItemWidth2 = ref<number>(PHOTO_WIDTH.value + Math.round(PHOTO_GAP.value * ROW2_GAP_FACTOR)) // 单项真实宽度（包含 gap）

// 从 DOM 测量首个 item 的宽度与 track 的 gap，确保与 CSS 一致
const measureLayout = () => {
  const container = containerRef.value
  if (!container) return

  // 第一行
  const track1 = container.querySelector('.row-1.marquee-track') as HTMLElement | null
  const item1 = container.querySelector('.row-1 .marquee-item') as HTMLElement | null
  let gap1 = PHOTO_GAP.value
  try {
    if (track1) {
      const cs1 = window.getComputedStyle(track1)
      const g1 = (cs1.getPropertyValue('gap') || cs1.getPropertyValue('column-gap') || '').trim()
      const p1 = parseFloat(g1 || '')
      if (!Number.isNaN(p1)) gap1 = p1
    }
  } catch {}
  let w1 = PHOTO_WIDTH.value
  if (item1) {
    const r1 = item1.getBoundingClientRect()
    if (r1 && r1.width > 0) w1 = r1.width
  }
  measuredItemWidth.value = w1 + gap1

  // 第二行
  const track2 = container.querySelector('.row-2.marquee-track') as HTMLElement | null
  const item2 = container.querySelector('.row-2 .marquee-item') as HTMLElement | null
  let gap2 = Math.round(PHOTO_GAP.value * ROW2_GAP_FACTOR)
  try {
    if (track2) {
      const cs2 = window.getComputedStyle(track2)
      const g2 = (cs2.getPropertyValue('gap') || cs2.getPropertyValue('column-gap') || '').trim()
      const p2 = parseFloat(g2 || '')
      if (!Number.isNaN(p2)) gap2 = p2
    }
  } catch {}
  let w2 = ROW2_PHOTO_WIDTH.value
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
  const itemWidth = measuredItemWidth.value || (PHOTO_WIDTH.value + PHOTO_GAP.value)

  // 需要足够的照片填满屏幕宽度 + 一个额外宽度（用于无缝过渡）
  const minRequired = Math.ceil((containerWidth * 1.5) / itemWidth)

  return Math.max(minRequired, 8) // 至少8张
}

// 基于给定的“单张+间距”宽度，计算这一行至少需要的卡片数量
const calculateRequiredPhotosFor = (itemWidth: number) => {
  if (!containerRef.value) return 10
  const containerWidth = containerRef.value.getBoundingClientRect().width || containerRef.value.offsetWidth
  const width = itemWidth || (PHOTO_WIDTH.value + PHOTO_GAP.value)
  const minRequired = Math.ceil((containerWidth * 1.5) / width)
  return Math.max(minRequired, 8)
}

// ========== 方向感知的随机队列 ==========
// 为竖版和横版分别维护随机队列，保证长时间播放下相对均匀随机且减少立即重复
let randomQueuePortrait: Photo[] = []
let randomQueueLandscape: Photo[] = []

const refillRandomQueue = (pool: Photo[], queue: Photo[]) => {
  if (!pool || pool.length === 0) {
    queue.length = 0
    return
  }
  const arr = [...pool]
  // Fisher-Yates 洗牌算法
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  queue.push(...arr)
}

const nextRandomPhoto = (orientation: 'portrait' | 'landscape', avoidId?: string | number): Photo => {
  const queue = orientation === 'portrait' ? randomQueuePortrait : randomQueueLandscape
  const pool = orientation === 'portrait' ? portraitPhotos.value : landscapePhotos.value

  // 如果队列为空，重新填充
  if (queue.length === 0) {
    refillRandomQueue(pool, queue)
  }

  // 如果指定方向的照片池为空，回退到使用全部照片
  if (queue.length === 0 && props.photos.length > 0) {
    return props.photos[Math.floor(Math.random() * props.photos.length)]
  }

  // 避免与上一张完全相同（如果可能）
  if (queue.length > 1 && avoidId != null && String(queue[0].id) === String(avoidId)) {
    // 将相同元素移到队尾
    const same = queue.shift()!
    queue.push(same)
  }

  return queue.shift() as Photo
}
// =========================================

// 初始化或重建列表
const initializePhotos = async () => {
  // 初始化或重建列表，分两步：先按默认/旧测量值渲染，再精确测量后若有差异则二次重建，避免闪烁
  if (!props.photos || props.photos.length === 0) return

  await nextTick() // 确保容器可测量
  measureLayout() // 先尝试测量（此时可能还没有 item，后续会再测量一次）

  // 重新填充两个方向的随机队列
  randomQueuePortrait.length = 0
  randomQueueLandscape.length = 0
  refillRandomQueue(portraitPhotos.value, randomQueuePortrait)
  refillRandomQueue(landscapePhotos.value, randomQueueLandscape)

  const required1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const required2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  requiredCountRow1.value = required1
  requiredCountRow2.value = required2

  // 构建第一行列表（竖版照片）
  const buildListRow1 = (count: number) => {
    const arr: Array<{ photo: Photo; uid: number }> = []
    let lastId: string | number | undefined
    for (let i = 0; i < count; i++) {
      const p = nextRandomPhoto('portrait', lastId)
      lastId = p.id as any
      arr.push({ photo: p, uid: uidCounter.value++ })
    }
    return arr
  }

  // 构建第二行列表（横版照片）
  const buildListRow2 = (count: number) => {
    const arr: Array<{ photo: Photo; uid: number }> = []
    let lastId: string | number | undefined
    for (let i = 0; i < count; i++) {
      const p = nextRandomPhoto('landscape', lastId)
      lastId = p.id as any
      arr.push({ photo: p, uid: uidCounter.value++ })
    }
    return arr
  }

  itemsRow1.value = buildListRow1(required1)
  itemsRow2.value = buildListRow2(required2)
  offsetX.value = 0
  offsetX2.value = 0

  // 下一帧等待 DOM 确认渲染后精确测量一次，如果需要则重建数量
  await nextTick()
  measureLayout()
  const accurateRequired1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const accurateRequired2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  if (accurateRequired1 !== requiredCountRow1.value) {
    requiredCountRow1.value = accurateRequired1
    itemsRow1.value = buildListRow1(accurateRequired1)
    offsetX.value = 0
  }
  if (accurateRequired2 !== requiredCountRow2.value) {
    requiredCountRow2.value = accurateRequired2
    itemsRow2.value = buildListRow2(accurateRequired2)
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
    // 向父组件节流发送当前速度因子，避免每一帧都触发重渲染
    const shouldEmit =
      Math.abs(speedFactor - lastEmitSpeedFactor.value) > 0.02 || ts - lastEmitSpeedTs > 120
    if (shouldEmit) {
      emit('speedFactor', speedFactor)
      lastEmitSpeedFactor.value = speedFactor
      lastEmitSpeedTs = ts
    }
    // 基于方向的位移（>0 向右，<0 向左）
    const delta1 = SCROLL_SPEED * speedFactor * dt * ROW1_DIRECTION
    offsetX.value += delta1
    const delta2 = SCROLL_SPEED * ROW2_SPEED_MULT * speedFactor * dt * ROW2_DIRECTION
    offsetX2.value += delta2

    const itemWidth1 = measuredItemWidth.value || (PHOTO_WIDTH.value + PHOTO_GAP.value)
    const itemWidth2 = measuredItemWidth2.value || (PHOTO_WIDTH.value + Math.round(PHOTO_GAP.value * ROW2_GAP_FACTOR))

    // 第一行循环无缝拼接（竖版照片）
    if (ROW1_DIRECTION < 0) {
      while (offsetX.value <= -itemWidth1 && itemsRow1.value.length > 0) {
        offsetX.value += itemWidth1
        itemsRow1.value.shift()!
        const last1 = itemsRow1.value[itemsRow1.value.length - 1]
        const next1 = nextRandomPhoto('portrait', last1?.photo?.id)
        itemsRow1.value.push({ photo: next1, uid: uidCounter.value++ })
      }
    } else {
      while (offsetX.value >= itemWidth1 && itemsRow1.value.length > 0) {
        offsetX.value -= itemWidth1
        const first1 = itemsRow1.value[0]
        const next1 = nextRandomPhoto('portrait', first1?.photo?.id)
        itemsRow1.value.pop()
        itemsRow1.value.unshift({ photo: next1, uid: uidCounter.value++ })
      }
    }

    // 第二行循环无缝拼接（横版照片）
    if (ROW2_DIRECTION < 0) {
      while (offsetX2.value <= -itemWidth2 && itemsRow2.value.length > 0) {
        offsetX2.value += itemWidth2
        itemsRow2.value.shift()!
        const last2 = itemsRow2.value[itemsRow2.value.length - 1]
        const next2 = nextRandomPhoto('landscape', last2?.photo?.id)
        itemsRow2.value.push({ photo: next2, uid: uidCounter.value++ })
      }
    } else {
      while (offsetX2.value >= itemWidth2 && itemsRow2.value.length > 0) {
        offsetX2.value -= itemWidth2
        const first2 = itemsRow2.value[0]
        const next2 = nextRandomPhoto('landscape', first2?.photo?.id)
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
    gap: `${PHOTO_GAP.value}px`,
    columnGap: `${PHOTO_GAP.value}px`
  } as Record<string, string>
})
const trackStyle2 = computed(() => {
  const gap2 = Math.round(PHOTO_GAP.value * ROW2_GAP_FACTOR)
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
const formatDate = (photo: Photo) => {
  const date = localWallTime(photo.dateTaken)
  if (!date) return ''
  return date.toLocaleDateString('zh-CN', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

// 故障效果改为仅在 hover 触发，移除随机触发逻辑

// 统一的窗口尺寸响应处理：尽量只在必要时重建，避免频繁抖动
const handleResize = () => {
  // 先重新计算响应式尺寸
  calculateResponsiveSizes()
  // 尺寸变化后先重新测量 item 宽度，再判断是否需要重建
  measureLayout()
  const newCount1 = calculateRequiredPhotosFor(measuredItemWidth.value)
  const newCount2 = calculateRequiredPhotosFor(measuredItemWidth2.value)
  if (newCount1 !== requiredCountRow1.value || newCount2 !== requiredCountRow2.value) {
    initializePhotos()
  }
}

onMounted(() => {
  // 初始化时计算响应式尺寸
  calculateResponsiveSizes()
  window.addEventListener('resize', handleResize)
  // 启动 rAF 循环
  rafId.value = requestAnimationFrame(tick)
})

onUnmounted(() => {
  // 清理定时器、事件与动画帧，避免内存泄漏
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
  overflow: visible;
  z-index: 10;
  /* 添加渐变遮罩，让两端淡出 */
  /* mask-image: linear-gradient(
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
  ); */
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
  /* 移除 overflow: hidden 以便显示外部光晕 */
  /* overflow: hidden; */
  /* 移除背景色和原有阴影，改用 glow */
  /* background: rgba(20, 20, 25, 1); */
  /* box-shadow: 0 4px 10px rgba(0, 0, 0, 0.3), 0 1px 3px rgba(0, 0, 0, 0.2); */
  transition: transform 0.4s cubic-bezier(0.25, 0.8, 0.25, 1);
  will-change: transform;
  transform-style: preserve-3d; /* 开启 3D 空间 */
  transform: translateZ(0);
}

.photo-content {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: rgba(20, 20, 25, 1);
  z-index: 2;
  /* 圆角继承自父级（实际上父级不再直接设圆角，需在此处或父级处理，见下文） */
  /* 由于 .row-1/.row-2 设置了圆角在 .photo-frame 上，但 overflow 移除了，
     我们需要把圆角应用到 content 和 glow 上 */
  border-radius: inherit; 
}

.photo-glow {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background-image: var(--bg-url);
  background-size: cover;
  background-position: center;
  border-radius: inherit;
  z-index: 1;
  /* 初始状态：位于卡片后方，模糊并稍微缩小 */
  transform: translateZ(-10px) scale(0.95);
  /* 减小模糊半径 (15px -> 10px) 和透明度 (0.6 -> 0.4) 以降低强度 */
  filter: blur(10px) brightness(0.8);
  opacity: 0.4;
  transition: all 0.4s cubic-bezier(0.25, 0.8, 0.25, 1);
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
  /* 3D 悬浮效果：向上移动，稍微后仰 */
  transform: perspective(1000px) translateY(10px) rotateX(-7deg) scale(1.02);
  z-index: 10;
}

.photo-frame:hover .photo-glow {
  /* 悬浮时：光晕扩散、变亮、模糊度增加 */
  transform: translateZ(-20px) scale(1.1) translateY(5px); /* 向下偏移模拟投影 */
  filter: blur(25px) brightness(1.2) saturate(1.2);
  opacity: 0.6;
}

.photo-frame:active {
  /* 点击时的按压效果 */
  transform: perspective(1000px) translateY(4px) rotateX(-2deg) scale(1.01);
}

.photo-frame:active .photo-glow {
  transform: translateZ(-15px) scale(1.05) translateY(5px);
  filter: blur(10px) brightness(1.0);
  opacity: 0.7;
}

/* ---------------------------------------- */
/* 第二行反向动画：向下移动，反向倾斜 */
.row-2 .photo-frame:hover {
  transform: perspective(1000px) translateY(10px) rotateX(-5deg) scale(1.02);
}

/* 需要写出，否则.row-2 .photo-frame:hover会覆盖掉.photo-frame:active */
.row-2 .photo-frame:active {
  transform: perspective(1000px) translateY(4px) rotateX(-2deg) scale(1.01);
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
  z-index: 2; /* 确保信息层在故障分层之上 */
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
