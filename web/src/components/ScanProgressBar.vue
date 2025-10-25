<template>
  <div class="progress-container">
    <!-- 百分比显示（从模糊到清晰） -->
    <div
      class="progress-percentage"
      :style="{
        filter: `blur(${blurAmount}px)`,
        opacity: opacityAmount
      }"
    >
      {{ Math.round(displayProgress * 100) }}%
    </div>

    <!-- 进度条轨道 -->
    <div class="progress-track">
      <!-- 进度条填充（水流动画） -->
      <div
        class="progress-fill"
        :style="{ width: `${displayProgress * 100}%` }"
      >
        <!-- 多层水流效果 -->
        <div class="flow-layer flow-layer-1"></div>
        <div class="flow-layer flow-layer-2"></div>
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

// 计算模糊度：进度越高，模糊度越低
// 0% -> 8px blur, 100% -> 0px blur
const blurAmount = computed(() => {
  return Math.max(0, 4 * (1 - props.displayProgress))
})

// 计算不透明度：进度越高，越清晰
// 0% -> 0.4 opacity, 100% -> 1.0 opacity
const opacityAmount = computed(() => {
  return 0.6 + 0.4 * props.displayProgress
})
</script>

<style scoped>
.progress-container {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

/* 百分比文字 */
.progress-percentage {
  font-size: 48px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 0 20px rgba(59, 130, 246, 0.5);
  transition: filter 0.3s ease, opacity 0.3s ease;
  font-variant-numeric: tabular-nums; /* 等宽数字，防止跳动 */
}

/* 进度条轨道 */
.progress-track {
  width: 100%;
  height: 10px;
  background: rgba(0, 0, 0, 0.3);
  border-radius: 10px;
  overflow: hidden;
  position: relative;
  box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

/* 进度条填充 */
.progress-fill {
  height: 100%;
  background: linear-gradient(
    90deg,
    #3b82f6 0%,      /* 蓝色 */
    #06b6d4 50%,     /* 青色 */
    #3b82f6 100%     /* 蓝色 */
  );
  background-size: 200% 100%;
  border-radius: 10px;
  position: relative;
  transition: width 0.05s ease-out; /* 使用缓动函数，减少突变 */
  animation: flow 3s linear infinite; /* 水流基础动画 */
  box-shadow:
    0 0 10px rgba(59, 130, 246, 0.5),
    0 0 20px rgba(6, 182, 212, 0.3);
  overflow: hidden; /* 关键：裁剪溢出的波纹 */
}

/* 水流动画：背景渐变移动 */
@keyframes flow {
  0% {
    background-position: 0% 0%;
  }
  100% {
    background-position: 200% 0%;
  }
}

/* 水流效果层 - 第一层（快速波纹） */
.flow-layer-1 {
  position: absolute;
  top: 0;
  left: -100%;  /* 从左侧外部开始 */
  width: 200%;  /* 固定宽度，不受父容器影响 */
  height: 100%;
  background: linear-gradient(
    90deg,
    transparent 0%,
    transparent 40%,
    rgba(255, 255, 255, 0.2) 50%,
    transparent 60%,
    transparent 100%
  );
  animation: wave-fast 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
  pointer-events: none; /* 不影响鼠标事件 */
}

@keyframes wave-fast {
  0% {
    transform: translateX(0%);
    opacity: 0.6;
  }
  100% {
    transform: translateX(100%);
    opacity: 0.6;
  }
}

/* 水流效果层 - 第二层（慢速波纹） */
.flow-layer-2 {
  position: absolute;
  top: 0;
  left: -100%;  /* 从左侧外部开始 */
  width: 200%;  /* 固定宽度，不受父容器影响 */
  height: 100%;
  background: linear-gradient(
    90deg,
    transparent 0%,
    transparent 35%,
    rgba(255, 255, 255, 0.15) 45%,
    rgba(255, 255, 255, 0.15) 55%,
    transparent 65%,
    transparent 100%
  );
  animation: wave-slow 3s cubic-bezier(0.4, 0, 0.6, 1) infinite;
  animation-delay: 0.8s;
  pointer-events: none; /* 不影响鼠标事件 */
}

@keyframes wave-slow {
  0% {
    transform: translateX(0%);
    opacity: 0.5;
  }
  100% {
    transform: translateX(100%);
    opacity: 0.5;
  }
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

/* 完成时的闪烁效果 */
.progress-fill[style*="100%"] {
  animation: flow 3s linear infinite, complete-flash 0.5s ease-in-out;
}

@keyframes complete-flash {
  0%, 100% {
    box-shadow:
      0 0 10px rgba(59, 130, 246, 0.5),
      0 0 20px rgba(6, 182, 212, 0.3);
  }
  50% {
    box-shadow:
      0 0 20px rgba(34, 197, 94, 0.8),
      0 0 40px rgba(34, 197, 94, 0.6);
  }
}
</style>
