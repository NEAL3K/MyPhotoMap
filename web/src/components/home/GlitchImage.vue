<template>
  <div class="glitch-image">
    <!-- 基础图片 -->
    <img :src="src" :alt="alt" class="base-image" />

    <!-- 故障条带层：仅在 hover 时触发动画，且只播放一次 -->
    <div class="glitch-strips" aria-hidden="true">
      <img
        v-for="i in 6"
        :key="i"
        :class="`glitch-strip strip-${i}`"
        :src="src"
        alt=""
      />
    </div>
  </div>
</template>

<script setup lang="ts">
interface Props {
  src: string
  alt?: string
}

defineProps<Props>()
</script>

<style scoped>
.glitch-image {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.base-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 故障条带容器 */
.glitch-strips {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  z-index: 1;
}

/* hover 时显示故障条带 */
.glitch-image:hover .glitch-strips {
  opacity: 1;
}

/* 所有故障条带的共同样式 */
.glitch-strip {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
}

/* 故障动画变量 */
.glitch-image {
  --gap-h: 50px;  /* 水平偏移（增强） */
  --gap-v: 3px;   /* 垂直偏移（减弱） */
  --duration: 0.3s; /* 单个条带动画时长 */
  --delay-step: 0.12s; /* 条带间延迟间隔 */
}

/* 条带 1：顶部区域 - 强烈右偏移 - 无延迟 */
.glitch-image:hover .strip-1 {
  animation: glitch-strip-1 var(--duration) ease-out 0s;
  mix-blend-mode: screen;
  filter: saturate(1.3) brightness(1.05);
}

/* 条带 2：中上区域 - 强烈左偏移 - 延迟 0.12s */
.glitch-image:hover .strip-2 {
  animation: glitch-strip-2 var(--duration) ease-out calc(var(--delay-step) * 1);
  mix-blend-mode: screen;
  filter: contrast(1.15) brightness(0.98);
}

/* 条带 3：中部区域 - 轻微右偏移 - 延迟 0.24s */
.glitch-image:hover .strip-3 {
  animation: glitch-strip-3 var(--duration) ease-out calc(var(--delay-step) * 3);
  mix-blend-mode: lighten;
  filter: saturate(1.2) brightness(1.02);
}

/* 条带 4：中下区域 - 中等左偏移 - 延迟 0.36s */
.glitch-image:hover .strip-4 {
  animation: glitch-strip-4 var(--duration) ease-out calc(var(--delay-step) * 5);
  mix-blend-mode: overlay;
  filter: contrast(1.1) saturate(1.1);
}

/* 条带 5：下部区域 - 强烈左偏移 - 延迟 0.48s */
.glitch-image:hover .strip-5 {
  animation: glitch-strip-5 var(--duration) ease-out calc(var(--delay-step) * 4);
  mix-blend-mode: screen;
  filter: brightness(1.03) contrast(1.08);
}

/* 条带 6：底部区域 - 强烈右偏移 - 延迟 0.60s */
.glitch-image:hover .strip-6 {
  animation: glitch-strip-6 var(--duration) ease-out calc(var(--delay-step) * 2);
  mix-blend-mode: lighten;
  filter: saturate(1.25) brightness(1.01);
}

/* 关键帧动画：条带 1 - 顶部区域分散故障 */
@keyframes glitch-strip-1 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * 1.5), 0, 0);
    clip-path: polygon(0 0%, 100% 0%, 100% 3%, 0 3%);
  }
  8% {
    clip-path: polygon(0 8%, 100% 8%, 100% 11%, 0 11%);
    transform: translate3d(calc(var(--gap-h) * 1.8), var(--gap-v), 0);
  }
  16% {
    clip-path: polygon(0 1%, 100% 1%, 100% 5%, 0 5%);
    transform: translate3d(calc(var(--gap-h) * 1.3), calc(var(--gap-v) * -0.5), 0);
  }
  24% {
    clip-path: polygon(0 15%, 100% 15%, 100% 17%, 0 17%);
    transform: translate3d(calc(var(--gap-h) * 2), 0, 0);
  }
  32% {
    clip-path: polygon(0 6%, 100% 6%, 100% 9%, 0 9%);
    transform: translate3d(calc(var(--gap-h) * 1.6), var(--gap-v), 0);
  }
  85%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 关键帧动画：条带 2 - 中上区域左偏移分散 */
@keyframes glitch-strip-2 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * -1.7), 0, 0);
    clip-path: polygon(0 18%, 100% 18%, 100% 21%, 0 21%);
  }
  10% {
    clip-path: polygon(0 25%, 100% 25%, 100% 29%, 0 29%);
    transform: translate3d(calc(var(--gap-h) * -2.2), calc(var(--gap-v) * -1), 0);
  }
  20% {
    clip-path: polygon(0 31%, 100% 31%, 100% 33%, 0 33%);
    transform: translate3d(calc(var(--gap-h) * -1.4), 0, 0);
  }
  30% {
    clip-path: polygon(0 22%, 100% 22%, 100% 26%, 0 26%);
    transform: translate3d(calc(var(--gap-h) * -1.9), var(--gap-v), 0);
  }
  40% {
    clip-path: polygon(0 35%, 100% 35%, 100% 37%, 0 37%);
    transform: translate3d(calc(var(--gap-h) * -1.5), 0, 0);
  }
  88%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 关键帧动画：条带 3 - 中部区域右偏移随机分散 */
@keyframes glitch-strip-3 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * 0.8), calc(var(--gap-v) * 0.5), 0);
    clip-path: polygon(0 40%, 100% 40%, 100% 43%, 0 43%);
  }
  12% {
    clip-path: polygon(0 48%, 100% 48%, 100% 50%, 0 50%);
    transform: translate3d(calc(var(--gap-h) * 1.1), 0, 0);
  }
  24% {
    clip-path: polygon(0 44%, 100% 44%, 100% 47%, 0 47%);
    transform: translate3d(calc(var(--gap-h) * 0.6), calc(var(--gap-v) * -0.5), 0);
  }
  36% {
    clip-path: polygon(0 52%, 100% 52%, 100% 55%, 0 55%);
    transform: translate3d(calc(var(--gap-h) * 1.3), var(--gap-v), 0);
  }
  48% {
    clip-path: polygon(0 41%, 100% 41%, 100% 44%, 0 44%);
    transform: translate3d(calc(var(--gap-h) * 0.9), 0, 0);
  }
  90%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 关键帧动画：条带 4 - 中下区域左偏移分散 */
@keyframes glitch-strip-4 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * -1.2), calc(var(--gap-v) * -0.5), 0);
    clip-path: polygon(0 58%, 100% 58%, 100% 61%, 0 61%);
  }
  14% {
    clip-path: polygon(0 65%, 100% 65%, 100% 68%, 0 68%);
    transform: translate3d(calc(var(--gap-h) * -1.6), 0, 0);
  }
  28% {
    clip-path: polygon(0 60%, 100% 60%, 100% 64%, 0 64%);
    transform: translate3d(calc(var(--gap-h) * -0.9), var(--gap-v), 0);
  }
  42% {
    clip-path: polygon(0 70%, 100% 70%, 100% 72%, 0 72%);
    transform: translate3d(calc(var(--gap-h) * -1.4), calc(var(--gap-v) * -0.5), 0);
  }
  56% {
    clip-path: polygon(0 63%, 100% 63%, 100% 66%, 0 66%);
    transform: translate3d(calc(var(--gap-h) * -1.1), 0, 0);
  }
  92%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 关键帧动画：条带 5 - 下部区域强烈左偏移 */
@keyframes glitch-strip-5 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * -2.1), 0, 0);
    clip-path: polygon(0 75%, 100% 75%, 100% 78%, 0 78%);
  }
  11% {
    clip-path: polygon(0 82%, 100% 82%, 100% 85%, 0 85%);
    transform: translate3d(calc(var(--gap-h) * -1.8), calc(var(--gap-v) * 0.5), 0);
  }
  22% {
    clip-path: polygon(0 78%, 100% 78%, 100% 81%, 0 81%);
    transform: translate3d(calc(var(--gap-h) * -2.4), 0, 0);
  }
  33% {
    clip-path: polygon(0 88%, 100% 88%, 100% 90%, 0 90%);
    transform: translate3d(calc(var(--gap-h) * -1.6), calc(var(--gap-v) * -0.5), 0);
  }
  44% {
    clip-path: polygon(0 80%, 100% 80%, 100% 84%, 0 84%);
    transform: translate3d(calc(var(--gap-h) * -2), 0, 0);
  }
  94%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 关键帧动画：条带 6 - 底部区域强烈右偏移分散 */
@keyframes glitch-strip-6 {
  0% {
    opacity: 1;
    transform: translate3d(calc(var(--gap-h) * 1.9), calc(var(--gap-v) * 0.5), 0);
    clip-path: polygon(0 92%, 100% 92%, 100% 95%, 0 95%);
  }
  13% {
    clip-path: polygon(0 96%, 100% 96%, 100% 98%, 0 98%);
    transform: translate3d(calc(var(--gap-h) * 2.3), 0, 0);
  }
  26% {
    clip-path: polygon(0 91%, 100% 91%, 100% 94%, 0 94%);
    transform: translate3d(calc(var(--gap-h) * 1.6), calc(var(--gap-v) * -0.5), 0);
  }
  39% {
    clip-path: polygon(0 98%, 100% 98%, 100% 100%, 0 100%);
    transform: translate3d(calc(var(--gap-h) * 2.1), 0, 0);
  }
  52% {
    clip-path: polygon(0 93%, 100% 93%, 100% 97%, 0 97%);
    transform: translate3d(calc(var(--gap-h) * 1.8), var(--gap-v), 0);
  }
  96%, 100% {
    opacity: 0;
    clip-path: polygon(0 0, 0 0, 0 0, 0 0);
    transform: translate3d(0, 0, 0);
  }
}

/* 无障碍：减少动效偏好时禁用动画 */
@media (prefers-reduced-motion: reduce) {
  .glitch-image:hover .glitch-strip {
    animation: none !important;
  }
  .glitch-image:hover .glitch-strips {
    opacity: 0;
  }
}
</style>
