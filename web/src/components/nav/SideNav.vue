<template>
  <nav class="side-nav" :aria-label="ui('主导航')">
    <RouterLink v-for="it in items" :key="it.to" :to="it.to" class="item" :aria-current="isCurrent(it.to) ? 'page' : undefined">
      <svg :viewBox="it.box ?? '0 0 24 24'" aria-hidden="true"><path :d="it.icon" /></svg>
      <span>{{ ui(it.label) }}</span>
    </RouterLink>
  </nav>
</template>

<script setup lang="ts">
/** 画廊、相册、足迹、年度画册共用的左侧导航。宽度是 styles.css 的 --nav-w，各页自己按它让出左边 */
import { ui } from '../../composables/uiText'
import { RouterLink, useRoute } from 'vue-router'

const items: { to: string; label: '画廊' | '相册' | '足迹' | '年度画册'; icon: string; box?: string }[] = [
  { to: '/gallery', label: '画廊', icon: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.6 9a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM4 17l5-4 3 3 4-5 5 5' },
  { to: '/albums', label: '相册', icon: 'M5.5 7h13A2.5 2.5 0 0 1 21 9.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-9A2.5 2.5 0 0 1 5.5 7zM6 3.5h12M8 12h8' },
  { to: '/map', label: '足迹', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM16 12a4 9 0 1 1-8 0 4 9 0 0 1 8 0zM3 12h18' },
  // 书的外形按 20 × 20 画
  { to: '/yearbook', label: '年度画册', box: '0 -2 20 20', icon: 'M10 3.2C8.2 1.9 5.4 1.4 1.8 1.6v11.2c3.6-.2 6.4.3 8.2 1.6 1.8-1.3 4.6-1.8 8.2-1.6V1.6C14.6 1.4 11.8 1.9 10 3.2zm0 0v11.2' },
]

const route = useRoute()
// 垃圾桶、相册内页算在所属的那一项里
const isCurrent = (to: string) => route.path === to || route.path.startsWith(to + '/')
</script>

<style scoped>
.side-nav {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  width: var(--nav-w);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 8px;
  border-right: 1px solid color-mix(in srgb, var(--gray-text) 8%, transparent);
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  transition: background-color 0.4s ease;
}

.item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 62px;
  border-radius: 11px;
  color: var(--gray-muted);
  font-size: 15px;
  line-height: 1.4;
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.item svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.item:hover {
  background: color-mix(in srgb, var(--gray-text) 6%, transparent);
  color: var(--gray-text);
}

.item[aria-current] {
  background: var(--sg-accent-soft);
  color: var(--gold);
  -webkit-text-stroke: var(--heavy);
}

.item:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: -2px;
}

/* 与 styles.css 里 --nav-w 收窄的宽度一致。四个字的名称分两行，两个字的仍是一行 */
@media (max-width: 800px) {
  .side-nav {
    gap: 6px;
    padding: 8px 3px;
  }

  .item {
    min-height: 56px;
    font-size: 13px;
    line-height: 1.15;
    text-align: center;
  }

  .item span {
    max-width: 2em;
    white-space: normal;
  }

  .item:lang(en) {
    font-size: 11px;
  }

  .item:lang(en) span {
    max-width: none;
  }

  .item svg {
    width: 19px;
    height: 19px;
  }
}

@media (max-height: 760px) {
  .side-nav {
    gap: 4px;
  }

  .item {
    min-height: 54px;
  }
}

html[data-motion='low'] .side-nav,
html[data-motion='low'] .item {
  transition: none;
}
</style>
