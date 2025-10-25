<template>
  <div class="progress-container">
    <!-- 环形进度条 -->
    <div class="circular-progress">
      <!-- SVG 圆环 -->
      <svg class="progress-ring" :width="size" :height="size">
        <!-- 背景圆环 -->
        <circle
          class="progress-ring-bg"
          :cx="center"
          :cy="center"
          :r="radius"
          fill="none"
          :stroke-width="strokeWidth"
        />

        <!-- 进度圆环（带渐变） -->
        <defs>
          <linearGradient id="progressGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#3b82f6" />
            <stop offset="50%" stop-color="#06b6d4" />
            <stop offset="100%" stop-color="#3b82f6" />
          </linearGradient>

          <!-- 水流动画渐变 -->
          <linearGradient id="flowGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="rgba(255, 255, 255, 0)" />
            <stop offset="40%" stop-color="rgba(255, 255, 255, 0)" />
            <stop offset="50%" stop-color="rgba(255, 255, 255, 0.3)" />
            <stop offset="60%" stop-color="rgba(255, 255, 255, 0)" />
            <stop offset="100%" stop-color="rgba(255, 255, 255, 0)" />
            <animate
              attributeName="x1"
              values="-100%;200%"
              dur="2s"
              repeatCount="indefinite"
            />
            <animate
              attributeName="x2"
              values="0%;300%"
              dur="2s"
              repeatCount="indefinite"
            />
          </linearGradient>
        </defs>

        <!-- 主进度圆环 -->
        <circle
          class="progress-ring-circle"
          :cx="center"
          :cy="center"
          :r="radius"
          fill="none"
          stroke="url(#progressGradient)"
          :stroke-width="strokeWidth"
          :stroke-dasharray="circumference"
          :stroke-dashoffset="strokeDashoffset"
        />

        <!-- 水流效果层 -->
        <circle
          class="progress-ring-flow"
          :cx="center"
          :cy="center"
          :r="radius"
          fill="none"
          stroke="url(#flowGradient)"
          :stroke-width="strokeWidth"
          :stroke-dasharray="circumference"
          :stroke-dashoffset="strokeDashoffset"
        />
      </svg>

      <!-- 中心百分比显示（从模糊到清晰） -->
      <div
        class="progress-percentage"
        :style="{
          filter: `blur(${blurAmount}px)`,
          opacity: opacityAmount
        }"
      >
        <div class="percentage-value">{{ Math.round(displayProgress * 100) }}</div>
        <div class="percentage-symbol">%</div>
      </div>
    </div>

    <!-- 当前处理文件名（可选） -->
    <div v-if="currentFile" class="current-file">
      {{ currentFile }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  displayProgress: number  // 0-1 之间的显示进度
  currentFile?: string     // 当前处理的文件名
}>()

// 环形进度条尺寸配置
const size = 200              // SVG 画布大小
const strokeWidth = 12        // 圆环线条宽度
const radius = (size - strokeWidth) / 2  // 圆环半径
const center = size / 2       // 圆心坐标

// 计算圆周长
const circumference = computed(() => {
  return 2 * Math.PI * radius
})

// 计算 stroke-dashoffset（控制进度显示）
// 从 12 点钟位置开始（-90度），顺时针增长
const strokeDashoffset = computed(() => {
  const progress = props.displayProgress
  return circumference.value * (1 - progress)
})

// 计算模糊度：进度越高，模糊度越低
// 0% -> 6px blur, 100% -> 0px blur
const blurAmount = computed(() => {
  return Math.max(0, 1 * (1 - props.displayProgress))
})

// 计算不透明度：进度越高，越清晰
// 0% -> 0.5 opacity, 100% -> 1.0 opacity
const opacityAmount = computed(() => {
  return 0.5 + 0.5 * props.displayProgress
})
</script>

<style scoped>
.progress-container {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

/* 环形进度条容器 */
.circular-progress {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* SVG 圆环 */
.progress-ring {
  transform: rotate(-90deg); /* 从12点钟位置开始 */
  filter: drop-shadow(0 0 10px rgba(59, 130, 246, 0.5));
}

/* 背景圆环 */
.progress-ring-bg {
  stroke: rgba(0, 0, 0, 0.3);
  stroke-linecap: round;
}

/* 主进度圆环 */
.progress-ring-circle {
  stroke-linecap: round;
  transition: stroke-dashoffset 0.05s ease-out;
  filter: drop-shadow(0 0 8px rgba(6, 182, 212, 0.6));
}

/* 水流效果圆环 */
.progress-ring-flow {
  stroke-linecap: round;
  transition: stroke-dashoffset 0.05s ease-out;
  opacity: 0.8;
}

/* 中心百分比显示 */
.progress-percentage {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: baseline;
  justify-content: center;
  color: #fff;
  text-shadow: 0 0 20px rgba(59, 130, 246, 0.5);
  transition: filter 0.3s ease, opacity 0.3s ease;
  font-variant-numeric: tabular-nums; /* 等宽数字，防止跳动 */
}

.percentage-value {
  font-size: 48px;
  font-weight: 700;
  line-height: 1;
}

.percentage-symbol {
  font-size: 24px;
  font-weight: 600;
  margin-left: 2px;
  opacity: 0.8;
}

/* 当前文件名显示 */
.current-file {
  width: 100%;
  text-align: center;
  color: rgba(255, 255, 255, 0.6);
  font-size: 12px;
  font-family: 'Consolas', 'Monaco', monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 20px;
}

</style>
