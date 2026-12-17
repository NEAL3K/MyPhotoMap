<template>
  <div class="album-shell" :class="{ 'is-scroll': scroll }">
    <PageTopBar title="" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />
    <!-- 滚动页：内容滑到导航条下面时渐隐，免得和刻度 / 文字叠在一起 -->
    <div v-if="scroll" class="top-fade" aria-hidden="true"></div>
    <slot />
  </div>
</template>

<script setup lang="ts">
/**
 * 相册相关页面（相册墙、相册内页）共用的页面外壳：暖纸 / 炭黑配色 + 顶栏。
 * scroll：页面自己纵向滚动（相册墙）；否则一屏放下、由内容自己管理（相册内页的画布）。
 */
import { computed, onMounted } from 'vue'
import PageTopBar from '../PageTopBar.vue'
import { useColorMode } from '../../composables/colorMode'

defineProps<{ scroll?: boolean }>()

const { value: currentMode } = useColorMode()
/** 实测本机滚动条宽度写到 --scrollbar-w，供不滚动的相册内页抬头和相册墙对齐（见 styles.css 的 --page-inset） */
function measureScrollbar() {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll'
  document.body.appendChild(probe)
  const w = probe.offsetWidth - probe.clientWidth
  probe.remove()
  document.documentElement.style.setProperty('--scrollbar-w', `${w}px`)
}
onMounted(measureScrollbar)

const mapTheme = computed<'day' | 'night'>(() => (currentMode.value === 'dark' ? 'night' : 'day'))
</script>

<style scoped>
.album-shell {
  /* 日间暖纸色 */
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);
  --g-bar-bg: rgba(243, 240, 234, 0.8);
  --g-bar-bg-solid: rgba(243, 240, 234, 0.97);
  --g-border: rgba(26, 24, 20, 0.1);

  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--p-bg);
  color: var(--p-text);
  transition: background-color 0.4s ease, color 0.4s ease;
}

.album-shell.is-scroll {
  display: block;
  overflow-x: hidden;
  overflow-y: auto;
  /* 滚动条槽常驻：内容少不出滚动条时居中位置也不变，和相册内页抬头对齐 */
  scrollbar-gutter: stable;
}

.top-fade {
  position: sticky;
  top: 0;
  z-index: 5;
  height: 76px;
  margin-bottom: -76px;
  background: linear-gradient(var(--p-bg) 55%, transparent);
  pointer-events: none;
}

/* 夜间：暖炭黑 */
:global(.dark .album-shell) {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);
  --g-bar-bg: rgba(14, 14, 13, 0.7);
  --g-bar-bg-solid: rgba(14, 14, 13, 0.97);
  --g-border: rgba(236, 232, 223, 0.08);
}
</style>
