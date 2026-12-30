<template>
  <div class="album-shell" :class="{ 'is-scroll': scroll }">
    <!-- L1 相册墙：缩略图走马灯背景（离开相册墙即卸载） -->
    <AlbumWallBackdrop v-if="scroll" />
    <!-- L2 相册内页：静谧的看片台——封面低饱和微光、四周暗角、暗房点阵 -->
    <div v-else class="light-table" aria-hidden="true">
      <!-- 封面微光：取封面缩略图的平均色（去饱和）铺一层很淡的径向光，没有边缘 -->
      <div class="ambient" :class="{ on: !!tint }" :style="tint ? { '--lt-tint': tint } : undefined"></div>
      <div class="vignette"></div>
      <div class="dots"></div>
    </div>
    <PageTopBar title="" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />
    <!-- 滚动页：内容滑到导航条下面时渐隐，免得和刻度 / 文字叠在一起 -->
    <div v-if="scroll" class="top-fade" aria-hidden="true"></div>
    <slot />
  </div>
</template>

<script setup lang="ts">
/**
 * 相册相关页面（相册墙、相册内页）共用的页面外壳：暖纸 / 炭黑配色 + 顶栏。
 * scroll：页面自己纵向滚动（相册墙），背景是缩略图走马灯；
 * 否则一屏放下、由内容自己管理（相册内页的画布），背景是看片台，ambientImage 给封面缩略图时加一层封面微光。
 */
import { computed, onMounted, ref, watch } from 'vue'
import PageTopBar from '../PageTopBar.vue'
import AlbumWallBackdrop from './AlbumWallBackdrop.vue'
import { useColorMode } from '../../composables/colorMode'

const props = defineProps<{ scroll?: boolean; ambientImage?: string }>()

// ---- 封面的平均色：缩到 8×8 取均值，再向灰色拉一半，只留一点色温 ----
const tint = ref('')
let tintSeq = 0
watch(() => props.ambientImage, (url) => {
  const mine = ++tintSeq
  if (!url) {
    tint.value = ''
    return
  }
  const img = new Image()
  img.decoding = 'async'
  img.onload = () => {
    if (mine !== tintSeq) return
    try {
      const c = document.createElement('canvas')
      c.width = c.height = 8
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.drawImage(img, 0, 0, 8, 8)
      const d = ctx.getImageData(0, 0, 8, 8).data
      let r = 0, g = 0, b = 0
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2] }
      const n = d.length / 4
      const gray = (r + g + b) / (3 * n)
      const mix = (v: number) => Math.round((v / n + gray) / 2)
      tint.value = `${mix(r)}, ${mix(g)}, ${mix(b)}`
    } catch {
      // 读不到像素（跨域等）就不加微光
    }
  }
  img.src = url
}, { immediate: true })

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

  position: relative;
  /* 自成层叠上下文：背景层（z-index -1）画在底色之上、页面内容之下 */
  isolation: isolate;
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

/* 扉页盖在相册墙上时，墙停在原处不跟着滚 */
.album-shell.is-scroll:has(> .over-wall) {
  overflow-y: hidden;
}

/* 背景这时看不见，调参条也收起来，不压在正文上 */
.album-shell:has(> .over-wall) :deep(.tuner) {
  visibility: hidden;
}

/* 相册墙文字压在走马灯上：相册名 / 日期 / 说明加一层极轻的底色晕和文字阴影，年份大字同样处理 */
.album-shell :deep(.wall .txt) {
  border-radius: 4px;
  background: color-mix(in srgb, var(--p-bg) 42%, transparent);
  box-shadow: 0 0 16px 10px color-mix(in srgb, var(--p-bg) 42%, transparent);
  text-shadow: 0 0 6px var(--p-bg), 0 0 2px var(--p-bg);
}

.album-shell :deep(.wall .head),
.album-shell :deep(.wall .sec > .label) {
  text-shadow: 0 0 10px var(--p-bg), 0 0 3px var(--p-bg);
}

/* ---- 看片台（相册内页背景） ----
   整体要均匀：微光是一层没有边缘的径向光，暗角只压两侧和底部（顶部和抬头渐隐衔接，不出色带），
   点阵在抬头下方才淡入，和抬头的渐隐同步 */
.light-table {
  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
  /* 夜间 */
  --lt-glow: 0.07;
  --lt-vignette: rgba(0, 0, 0, 0.32);
  --lt-dot: rgba(236, 232, 223, 0.075);
}

html:not(.dark) .light-table {
  --lt-glow: 0.09;
  --lt-vignette: rgba(70, 56, 36, 0.07);
  --lt-dot: rgba(26, 24, 20, 0.08);
}

.ambient {
  position: absolute;
  inset: 0;
  opacity: 0;
  background: radial-gradient(ellipse 60% 55% at 50% 58%, rgba(var(--lt-tint, 0, 0, 0), var(--lt-glow)), transparent 100%);
  transition: opacity 1.2s ease;
}

.ambient.on {
  opacity: 1;
}

.vignette {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse 110% 95% at 50% 20%, transparent 62%, var(--lt-vignette) 100%);
}

.dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(circle, var(--lt-dot) 1px, transparent 1.4px);
  background-size: 28px 28px;
  background-position: center 0;
  -webkit-mask-image: linear-gradient(to bottom, transparent 120px, #000 190px);
  mask-image: linear-gradient(to bottom, transparent 120px, #000 190px);
}

html[data-motion='low'] .ambient {
  transition: none;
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
