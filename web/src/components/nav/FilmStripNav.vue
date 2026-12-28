<template>
  <nav class="film-nav" :class="{ 'no-anim': !ready, 'is-day': day }" :aria-label="ui('主导航')" :style="{ '--i': shownIndex, '--frames': items.length }">
    <div class="strip">
      <RouterLink v-for="(it, i) in items" :key="it.to" :to="it.to" class="frame" :class="{ active: i === shownIndex && activeIndex >= 0 }">
        <span class="name">{{ isEnglish ? ui(it.label) : it.label.split('').join('　') }}</span>
      </RouterLink>
    </div>
    <!-- 片门标记：固定在视口中央的上下缺口 -->
    <span class="gate-tick top" aria-hidden="true"></span>
    <span class="gate-tick bottom" aria-hidden="true"></span>
    <div class="right">
      <span v-if="activeIndex >= 0" class="counter" aria-hidden="true">FRAME {{ pad(shownIndex + 1) }} / {{ pad(items.length) }}</span>
      <slot name="tools" />
    </div>
  </nav>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../composables/uiText'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

// day：日间模式改用负片橙棕配色
defineProps<{ day?: boolean }>()

const items = [
  { to: '/gallery', label: '画廊' },
  { to: '/albums', label: '相册' },
  { to: '/map', label: '足迹' },
] as const

const route = useRoute()
// 按路径前缀匹配当前页；未匹配时停在第一格，不属于顶栏的页面（meta.nav 为 false）是 -1，哪一格都不标
const activeIndex = computed(() => {
  const i = items.findIndex(it => route.path === it.to || route.path.startsWith(it.to + '/'))
  return i < 0 && route.meta.nav !== false ? 0 : i
})

const pad = (n: number) => String(n).padStart(2, '0')

// 每个页面各自渲染顶栏，切页时本组件会重新挂载：先停在上一页的格子，再推进到当前格
const shownIndex = ref(lastIndex ?? Math.max(0, activeIndex.value))
watch(shownIndex, (i) => { lastIndex = i }, { immediate: true })
watch(activeIndex, (i) => { if (ready.value && i >= 0) shownIndex.value = i })

// 挂载那一帧直接就位，下一帧打开过渡，再下一帧推进
const ready = ref(false)
onMounted(() => requestAnimationFrame(() => {
  ready.value = true
  requestAnimationFrame(() => { if (activeIndex.value >= 0) shownIndex.value = activeIndex.value })
}))
</script>

<script lang="ts">
// 模块级：跨实例记住上一次停留的格子
let lastIndex: number | null = null
</script>

<style scoped>
.film-nav {
  --fw: clamp(96px, 24vw, 184px); /* 画格宽度 */
  --fg: 12px; /* 画格间距 */
  /* 夜间：黑白胶片 */
  --film-base: #0b0b0b;
  --film-frame: #161616;
  --film-frame-line: rgba(255, 255, 255, 0.08);
  --film-text: rgba(255, 255, 255, 0.42);
  --film-text-hover: rgba(255, 255, 255, 0.75);
  --film-text-active: #f4e6c4;
  --film-accent: #e0a63a;
  --film-active-fill: rgba(224, 166, 58, 0.16);
  --film-edge: rgba(224, 166, 58, 0.25);
  --film-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
  --hole: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='8'%3E%3Crect x='2' y='0' width='9' height='6' rx='1.5' fill='%23d9d2c0' fill-opacity='.55'/%3E%3C/svg%3E");
  position: fixed;
  top: 0;
  left: 0;
  right: var(--scroll-lock-w, 0px); /* 查看器锁定滚动期间让出滚动条的宽度，见 useScrollLock */
  height: 76px;
  overflow: hidden;
  z-index: 20;
  background: var(--film-base);
  border-bottom: 1px solid var(--film-edge);
  box-shadow: var(--film-shadow);
  transition: background-color 0.4s ease;
}

/* 日间：彩色负片的橙棕片基，半透明透出页面 */
.film-nav.is-day {
  --film-base: rgba(196, 118, 62, 0.88);
  --film-frame: rgba(120, 58, 22, 0.28);
  --film-frame-line: rgba(90, 40, 12, 0.22);
  --film-text: rgba(58, 26, 8, 0.6);
  --film-text-hover: rgba(58, 26, 8, 0.9);
  --film-text-active: #2e1406;
  --film-accent: #5a2a0c;
  --film-active-fill: rgba(255, 238, 214, 0.32);
  --film-edge: rgba(90, 40, 12, 0.3);
  --film-shadow: 0 3px 10px rgba(90, 40, 12, 0.18);
  --hole: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='8'%3E%3Crect x='2' y='0' width='9' height='6' rx='1.5' fill='%23fff7ea' fill-opacity='.8'/%3E%3C/svg%3E");
  backdrop-filter: blur(8px) saturate(120%);
  -webkit-backdrop-filter: blur(8px) saturate(120%);
}

/* 整条胶片：左侧留 100vw 余量，保证推进到任何一格时两端都铺满。
   上下边距放齿孔 */
.strip {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  width: calc(200vw + var(--frames) * (var(--fw) + var(--fg)));
  padding: 14px 0 14px 100vw;
  box-sizing: border-box;
  display: flex;
  gap: var(--fg);
  background-image: var(--hole), var(--hole);
  background-repeat: repeat-x, repeat-x;
  background-size: 16px 8px, 16px 8px;
  background-position: 0 3px, 0 calc(100% - 3px);
  /* 推进：让当前格的中心落在视口中央（片门） */
  transform: translateX(calc(50vw - 100vw - var(--i) * (var(--fw) + var(--fg)) - var(--fw) / 2));
  transition: transform 0.52s cubic-bezier(0.34, 1.25, 0.5, 1);
  will-change: transform;
}

.no-anim .strip {
  transition: none;
}

.frame {
  position: relative;
  flex: 0 0 var(--fw);
  width: var(--fw);
  box-sizing: border-box;
  display: grid;
  place-items: center;
  text-decoration: none;
  border: 1px solid var(--film-frame-line);
  background: var(--film-frame);
  color: var(--film-text);
  transition: color 0.3s ease, border-color 0.3s ease, background-color 0.3s ease;
}

.frame:hover {
  color: var(--film-text-hover);
}

.name {
  font-family: var(--font-kaiti);
  font-size: clamp(16px, 4.2vw, 21px);
  letter-spacing: 3px;
  line-height: 1;
  white-space: nowrap;
}

.frame.active {
  color: var(--film-text-active);
  border-color: var(--film-accent);
  border-width: 2px;
  background: var(--film-active-fill);
}

/* 片门标记 */
.gate-tick {
  position: absolute;
  left: 50%;
  width: 2px;
  height: 4px;
  margin-left: -1px;
  background: var(--film-accent);
  pointer-events: none;
}
.gate-tick.top { top: 0; }
.gate-tick.bottom { bottom: 0; }

.right {
  position: absolute;
  top: 0;
  right: 0;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px 0 40px;
  background: linear-gradient(to right, transparent, var(--film-base) 32px);
  pointer-events: none;
}
.right > :deep(*) { pointer-events: auto; }

.name:lang(en) { letter-spacing: normal; }

/* 选中首尾画格时，其余两格也要留在屏幕内。 */
.film-nav:lang(en) {
  --fw: clamp(60px, 17vw, 184px);
  --fg: clamp(4px, 1.4vw, 12px);
}
@media (min-width: 881px) {
  .film-nav:lang(en) { --fw: min(184px, calc(20vw - 68px)); }
}
@media (max-width: 880px) {
  .film-nav:lang(en) .counter { display: none; }
}
@media (max-width: 450px) {
  .film-nav:lang(en) .name { font-size: 15px; }
}

.counter {
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--film-accent);
  white-space: nowrap;
}

@media (max-width: 560px) {
  .counter { display: none; }
}

:global(html[data-motion='low'] .film-nav .strip) {
  transition: none;
}

:global(html[data-motion='low'] .film-nav.is-day) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  --film-base: rgb(196, 118, 62);
}
</style>
