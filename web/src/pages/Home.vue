<template>
  <div class="home-page" @wheel="handleWheel">
    <!-- 赛博朋克背景 + 星空背景 -->
    <div class="cyber-background">
      <div class="gradient-bg"></div>
      <!-- 星空背景：作为 Home 的全屏背景，速度联动跑马灯 -->
      <StarBG :speed-factor="marqueeSpeedFactor" />
    </div>

    <!-- 背景波纹照片墙 -->
    <!-- <WaveRippleWall
      v-if="photos.length > 0"
      :photos="photos"
      :carousel-top="carouselTop"
      :carousel-height="carouselHeight"
    /> -->

    <!-- 中间跑马灯层 -->
    <!-- 提示：将 showMarquee 改为 false 可以暂时隐藏跑马灯 -->
    <div class="marquee-section" v-if="showMarquee">
      <MarqueeCarousel v-if="photos.length > 0" :photos="photos" @title-position="handleTitlePosition"
        @carousel-dimension="handleCarouselDimension" @speed-factor="handleSpeedFactor" />
    </div>

    <!-- 标题：仅使用赛博朋克霓虹文字效果 -->
    <div class="hero-title" :style="titleStyle">
      <h1 ref="mainTitleEl" class="main-title neon" aria-label="MyPhotoMap" data-text="MyPhotoMap"></h1>
      <!-- <p class="subtitle">发现你的视觉之旅</p> -->
    </div>

    <!-- 向下滚动指示器 -->
    <div class="scroll-indicator" :style="scrollIndicatorStyle">
      <div class="scroll-arrow"></div>
      <span class="scroll-text">{{ ui('向下滚动查看画廊') }}</span>
    </div>

    <!-- 加载状态 -->
    <div v-if="loading" class="loading-overlay">
      <div class="loading-spinner"></div>
      <p>{{ ui('加载照片中...') }}</p>
    </div>

    <!-- 错误提示 -->
    <div v-if="error" class="error-message">
      {{ error }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../composables/uiText'
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { usePhotosStore } from '@/stores/photos'
// import WaveRippleWall from '@/components/home/WaveRippleWall.vue'
import MarqueeCarousel from '@/components/home/MarqueeCarousel.vue'
import StarBG from '@/components/home/StarBG.vue'
import { gsap } from 'gsap'
import { ScrambleTextPlugin } from 'gsap/ScrambleTextPlugin'

gsap.registerPlugin(ScrambleTextPlugin)

const router = useRouter()
const store = usePhotosStore()

const mainTitleEl = ref<HTMLElement>()
const wheelDebounceTimer = ref<ReturnType<typeof setTimeout> | null>(null)
const titleTopPosition = ref<number>(0) // 标题的 top 位置（px）
// 首次渲染控制：仅在页面首次完成定位时，禁止 top/bottom 过渡，避免从默认位置滑动到目标位置的视觉不理想问题
const disablePositionTransitionOnce = ref<boolean>(true)
const carouselTop = ref<number>(0) // 跑马灯的 top 位置（px）
const carouselHeight = ref<number>(0) // 跑马灯的高度（px）
// 跑马灯当前的速度因子（0~1），用于驱动星空背景速度
const marqueeSpeedFactor = ref<number>(0)
// 控制跑马灯显示/隐藏的开关（改为 false 可暂时隐藏跑马灯）
const showMarquee = ref<boolean>(true)

const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)

// 接收来自 MarqueeCarousel 的标题位置
const handleTitlePosition = (topPx: number) => {
  // 更新标题最终定位像素
  titleTopPosition.value = topPx
  // 仅在页面首次获取到最终位置时，关闭一次位置过渡（仅保留透明度渐显），
  // 之后恢复位置过渡以满足后续窗口重绘/尺寸变化的动画需求。
  if (disablePositionTransitionOnce.value) {
    nextTick(() => {
      // 下一帧再恢复，让本次渲染不产生位置移动动画
      disablePositionTransitionOnce.value = false
    })
  }
}

// 接收来自 MarqueeCarousel 的跑马灯尺寸信息
const handleCarouselDimension = (top: number, height: number) => {
  carouselTop.value = top
  carouselHeight.value = height
}

// 接收来自 MarqueeCarousel 的速度因子变化
const handleSpeedFactor = (factor: number) => {
  marqueeSpeedFactor.value = factor
}

// 标题样式：使用计算好的位置，未计算完成前保持透明
const titleStyle = computed(() => {
  // 初始阶段：保持不可见，避免未定位完成时的视觉抖动
  if (titleTopPosition.value === 0) {
    return {
      top: '5%', // 默认占位位置，页面首次渲染不会展示
      opacity: '0', // 隐藏，直到拿到最终位置才展示
      transition: 'none' // 初始不需要任何过渡
    }
  }
  // 已拿到最终位置：仅在首次展示时禁止位置过渡，之后恢复正常位置过渡
  return {
    top: `${titleTopPosition.value}px`,
    opacity: '1',
    // transition: disablePositionTransitionOnce.value
    //   ? 'opacity 1s ease-out' // 首次展示：仅透明度渐显，避免从默认位置滑动到目标位置
    //   : 'opacity 1s ease-out, top 1s ease-out' // 后续（如窗口重绘）：保留当前位置变化过渡
    transition: 'opacity 1s ease-out'
  }
})

// 滚动指示器样式：因为container居中，因此可以复用标题位置对称实现
const scrollIndicatorStyle = computed(() => {
  if (titleTopPosition.value === 0) {
    return {
      bottom: '5%', // 默认占位位置，页面首次渲染不会展示
      opacity: '0',
      transition: 'none'
    }
  }
  return {
    // 使用与标题相同的距离值，但作为 bottom（对称布局）
    bottom: `${titleTopPosition.value + 10}px`,
    opacity: '1',
    // transition: disablePositionTransitionOnce.value
    //   ? 'opacity 1s ease-out'
    //   : 'opacity 1s ease-out, bottom 1s ease-out'
    // 滚动指示器采用位置过渡
    transition: 'opacity 1s ease-out, bottom 1s ease-out'
  }
})

// 处理滚轮事件
const handleWheel = (e: WheelEvent) => {
  if (e.deltaY > 30) {
    // 向下滚动超过阈值
    if (wheelDebounceTimer.value) {
      clearTimeout(wheelDebounceTimer.value)
    }

    wheelDebounceTimer.value = setTimeout(() => {
      router.push('/gallery')
    }, 100)
  }
}

onMounted(async () => {
  // 加载照片
  if (photos.value.length === 0) {
    await store.fetchAll()
  }

  // 标题乱码文字动画
  await nextTick() // 确保 DOM 已渲染
  if (mainTitleEl.value) {
    // 设置初始为空文本，实现逐字符显示效果
    mainTitleEl.value.textContent = ''
    gsap.timeline()
      .to(mainTitleEl.value, {
        duration: 1,
        // Cubic 相关的缓动：
        // "power3.in" - cubic easeIn (慢→快)
        // "power3.out" - cubic easeOut (快→慢)
        // "power3.inOut" - cubic easeInOut (慢→快→慢)
        // "power1.out" - 默认缓动 (类似 easeOut)
        // "power2.out" - quadratic easeOut
        // "power4.out" - quartic easeOut (更强烈的缓动)
        // "elastic.out" - 弹性效果
        // "back.out" - 回弹效果
        // "none" - 线性，无缓动
        ease: "none",
        scrambleText: {
          text: 'MyPhotoMap',
          chars: '!@#$%^&*()_+-=[]{}|;:,.<>?',
          revealDelay: 0.25,
          speed: 0.3
        }
      })
  }

})

onUnmounted(() => {
  if (wheelDebounceTimer.value) {
    clearTimeout(wheelDebounceTimer.value)
  }
})
</script>

<style scoped>
.home-page {
  position: relative;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  color: white;
}

/* 赛博朋克背景 */
.cyber-background {
  position: absolute;
  inset: 0;
  z-index: 0;
}

.gradient-bg {
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, rgb(30, 30, 30) 0%, rgb(0, 0, 0) 35%, #000000 100%);
  /* 关键：让背景尺寸大于容器尺寸，这样移动时才有效果 */
  background-size: 150% 150%;
  animation: bg-shift 2s ease-in-out infinite alternate;
}

@keyframes bg-shift {
  0% {
    background-position: 0% 50%;
  }

  100% {
    background-position: 100% 50%;
  }
}

.particle-canvas {
  position: absolute;
  inset: 0;
  opacity: 0.6;
}

/* 跑马灯区域 */
.marquee-section {
  position: absolute;
  top: 50%;
  left: 0;
  right: 0;
  transform: translateY(-50%);
  z-index: 10;
}

@keyframes gradient-flow {

  0%,
  100% {
    background-position: 0% 50%;
  }

  50% {
    background-position: 100% 50%;
  }
}

/* 标题 */
.hero-title {
  position: absolute;
  /* top 和 opacity 由 JS 动态计算 */
  left: 50%;
  transform: translateX(-50%) translateY(-50%);
  text-align: center;
  z-index: 15;
  pointer-events: none;
  /* 平滑过渡：opacity 渐显 + top 位置变化（仅在 resize 时触发） */
  transition: opacity 1s ease-out, top 1s ease-out;
}

.main-title {
  position: relative;
  font-size: 72px;
  font-weight: 900;
  margin: 0;
  /* 霓虹效果采用 text-shadow，不使用背景裁剪与渐变动画 */
  color: #A6E1FF;
  letter-spacing: 4px;
  font-family: var(--font-kaiti);
  /* 性能优化：将 title 隔离到独立的合成层，避免影响其他元素 */
  will-change: opacity;
  transform: translateZ(0);
}

.neon {
  /* 初始状态使用明亮的浅蓝色，text-shadow 形成霓虹发光 */
  color: #A6E1FF;
  /* 减少 text-shadow 层数以提升性能（从7层减少到4层） */
  text-shadow:
    /* 紫色主发光层 */
    0 0 10px #BE00FF,
    0 0 21px #BE00FF,
    /* 蓝色辅助发光层 */
    0 0 42px #0073FF,
    0 0 82px #0073FF,
    0 0 102px #0073FF;
  /* 使用 opacity 代替复杂的 text-shadow 变化，大幅提升性能 */
  animation: neonFlicker 6s ease-in-out infinite;
}

/* 霓虹闪烁动画：使用 opacity 代替 text-shadow 变化，性能更优 */
@keyframes neonFlicker {

  0%,
  35%,
  40%,
  78%,
  83%,
  86%,
  87%,
  100% {
    opacity: 1;
  }

  37%,
  38%,
  80%,
  82%,
  85% {
    /* 暗态 - 仅降低透明度，不改变阴影 */
    opacity: 0.3;
  }
}

@keyframes fade-in {
  from {
    opacity: 0;
    transform: translateY(20px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.subtitle {
  font-size: 28px;
  /* margin-top: 0px; */
  color: rgba(255, 255, 255, 0.8);
  letter-spacing: 8px;
  animation: fade-in 1s ease-out 0.5s backwards;
  font-family: var(--font-kaiti)
}

/* 专门给滚动指示器的动画。subtitle不需要是因为：
subtitle没有初始的transform属性，所以动画不会覆盖任何东西。
它本身就在父容器.hero-title中，而父容器已经用left: 50% + transform: translateX(-50%)居中了。*/
@keyframes fade-in-centered {
  from {
    opacity: 0;
    transform: translateX(-50%) translateY(20px);
  }

  to {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
}

/* 滚动指示器 */
.scroll-indicator {
  position: absolute;
  /* bottom 和 opacity 由 JS 动态计算（对称于标题位置） */
  left: 50%;
  /* 水平居中 + 垂直居中：bottom 是指示器中心位置，向上偏移自身高度的 50% */
  transform: translateX(-50%) translateY(50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  z-index: 15;
  cursor: pointer;
  /* 平滑过渡：opacity 渐显 + bottom 位置变化 */
  transition: opacity 1s ease-out, bottom 1s ease-out;
}

.scroll-arrow {
  width: 30px;
  height: 50px;
  border: 2px solid rgba(22, 194, 213, 0.8);
  border-radius: 20px;
  position: relative;
}

.scroll-arrow::before {
  content: '';
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  width: 6px;
  height: 6px;
  background: #16c2d5;
  border-radius: 50%;
  animation: scroll-bounce 2s ease-in-out infinite;
}

@keyframes scroll-bounce {

  0%,
  100% {
    transform: translate(-50%, 0);
    opacity: 1;
  }

  50% {
    transform: translate(-50%, 20px);
    opacity: 0.3;
  }
}

.scroll-text {
  font-size: 18px;
  color: rgba(22, 194, 213, 0.8);
  letter-spacing: 2px;
  text-transform: uppercase;
  font-family: var(--font-kaiti);
}

.scroll-indicator:hover .scroll-arrow {
  border-color: #16c2d5;
  box-shadow: 0 0 20px rgba(22, 194, 213, 0.6);
}

/* 加载状态 */
.loading-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: rgba(10, 10, 31, 0.9);
  backdrop-filter: blur(10px);
  z-index: 100;
}

.loading-spinner {
  width: 60px;
  height: 60px;
  border: 4px solid rgba(22, 194, 213, 0.2);
  border-top-color: #16c2d5;
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 20px;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.loading-overlay p {
  font-size: 18px;
  color: rgba(255, 255, 255, 0.8);
}

/* 错误提示 */
.error-message {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 20px 40px;
  background: rgba(233, 69, 96, 0.2);
  border: 2px solid #e94560;
  border-radius: 12px;
  color: #e94560;
  font-size: 16px;
  z-index: 100;
  text-align: center;
}

/* 响应式 */
@media (max-width: 1024px) {
  .main-title {
    font-size: 56px;
  }

  .subtitle {
    font-size: 20px;
    letter-spacing: 6px;
  }
}

@media (max-width: 768px) {
  .main-title {
    font-size: 42px;
    letter-spacing: 2px;
  }

  .subtitle {
    font-size: 16px;
    letter-spacing: 4px;
  }

  .scroll-text {
    font-size: 12px;
  }
}
</style>
