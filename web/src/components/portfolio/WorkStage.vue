<template>
  <!-- 照片：缩略图立即显示并垫底，原图加载完成后淡入覆盖；照片区本身与展签位置固定 -->
  <div class="photo-box" title="下一幅（→）" @click="emit('next')">
    <div class="frame">
      <img v-if="work.photo.thumbnailUrl" class="img thumb-img" :src="work.photo.thumbnailUrl" alt=""
        decoding="async" draggable="false" @load="emit('paint')" />
      <img v-if="work.photo.originalUrl && !originalFailed" :key="work.photo.id" class="img original-img"
        :class="{ loaded: originalLoaded }" :src="work.photo.originalUrl" :alt="work.title"
        decoding="async" draggable="false" @load="onOriginalLoad" @error="originalFailed = true" />
    </div>
  </div>

  <!-- 展签 -->
  <aside class="label">
    <!-- 只做淡入：旧展签立即移除，新展签马上开始，尽量赶在原图显示前播完 -->
    <Transition name="lbl">
      <div v-if="work" :key="work.photo.id" class="label-text">
        <p class="catno">{{ work.catNo }}</p>
        <h2 class="work-title">{{ work.title }}</h2>
        <p v-if="work.meta" class="work-meta">{{ work.meta }}</p>

        <template v-if="work.params.length">
          <hr class="rule" />
          <p v-for="(line, i) in work.params" :key="i" class="param">{{ line }}</p>
        </template>
      </div>
    </Transition>

    <!-- 展签底部（翻页、计数、页面自己的操作）由页面提供 -->
    <slot name="foot" />
  </aside>
</template>

<script setup lang="ts">
/**
 * 单幅展示：大图 + 展签，以及原图加载与前后两幅预加载。
 * 两个根元素（照片区、展签）直接作为页面网格的两列，网格与外层布局由页面决定。
 */
import { computed, ref, watch } from 'vue'
import type { Work } from '../../utils/workLabel'

const props = defineProps<{
  works: Work[]
  index: number
}>()
const emit = defineEmits<{
  (e: 'next'): void   // 点击大图
  (e: 'paint'): void  // 画面（缩略图或原图）已出现
}>()

const work = computed<Work>(() => props.works[props.index] ?? props.works[0])

// ---- 原图加载状态 ----
// 缩略图即时显示，原图（按作品 id 重建元素）加载后淡入，每次切换都重放一次“显影”
const originalLoaded = ref(false)
const originalFailed = ref(false)

// 原图为数千万像素：img 用 decoding="async"，并等 decode() 完成再标记已加载，
// 大图解码不占用出帧路径，展签切换等其他动画不会被卡住
function onOriginalLoad(e: Event) {
  const img = e.target as HTMLImageElement
  const id = work.value?.photo.id
  const done = () => {
    if (work.value?.photo.id !== id) return // 解码期间已切走，忽略
    originalLoaded.value = true
    emit('paint')
  }
  if (img.decode) img.decode().then(done, done)
  else done()
}

watch(() => work.value?.photo.id, () => {
  originalLoaded.value = false
  originalFailed.value = false
})

// 预加载前后两幅的大图：等当前原图加载并解码完（或失败、无原图）再开始，避免远跳时抢带宽
const preloaded = new Set<string>()
function preload(w?: Work) {
  const url = w?.photo.originalUrl
  if (!url || preloaded.has(url)) return
  preloaded.add(url)
  new Image().src = url
}
watch([() => props.works, () => props.index, originalLoaded, originalFailed], () => {
  const n = props.works.length
  if (!n) return
  const cur = props.works[props.index]
  if (cur?.photo.originalUrl && !originalLoaded.value && !originalFailed.value) return
  preload(props.works[(props.index + 1) % n])
  preload(props.works[(props.index - 1 + n) % n])
}, { immediate: true })
</script>

<style scoped>
/* 照片区：位置和大小由网格决定，切换时保持不变 */
.photo-box {
  position: relative;
  min-height: 0;
  cursor: pointer;
}

/* 画框：铺满照片区，照片按比例 contain 居中，不裁切 */
.frame {
  position: absolute;
  inset: 0;
}

.img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
}

/* 原图叠在缩略图上，加载完成后淡入 */
.original-img {
  opacity: 0;
  transition: opacity 0.3s ease;
}

.original-img.loaded {
  opacity: 1;
}

/* ---- 展签 ---- */
.label {
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 32px;
}

.catno {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.12em;
  color: var(--p-muted);
}

.work-title {
  margin: 14px 0 0;
  font-family: 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', serif;
  font-size: 30px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  overflow-wrap: anywhere;
}

.work-meta {
  margin: 10px 0 0;
  font-size: 14px;
  color: var(--p-muted);
}

.rule {
  margin: 24px 0 16px;
  border: none;
  border-top: 1px solid var(--p-line);
}

.param {
  margin: 0 0 4px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
  overflow-wrap: anywhere;
}

.lbl-enter-active {
  transition: opacity 0.5s ease, transform 0.5s ease;
}

/* 旧展签不做淡出，直接隐藏 */
.lbl-leave-active {
  display: none;
}

.lbl-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

/* 窄屏：展签叠在照片下方，照片区给定高度 */
@media (max-width: 900px) {
  .photo-box {
    height: 68vh;
  }
}

/* 低动效：切换即时 */
:global(html[data-motion='low']) .original-img,
:global(html[data-motion='low']) .lbl-enter-active {
  transition: none;
}
</style>
