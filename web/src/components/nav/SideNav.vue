<template>
  <nav class="side-nav" :aria-label="ui('主导航')">
    <RouterLink v-for="it in items" :key="it.to" :to="it.to" class="item" :aria-current="isCurrent(it.to) ? 'page' : undefined">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="it.icon" /></svg>
      <span>{{ ui(it.label) }}</span>
    </RouterLink>
  </nav>
</template>

<script setup lang="ts">
/** 画廊、相册、足迹共用的左侧导航。宽度是 styles.css 的 --nav-w，各页自己按它让出左边；底部留给设置按钮（SettingsCenter） */
import { ui } from '../../composables/uiText'
import { RouterLink, useRoute } from 'vue-router'

const items = [
  { to: '/gallery', label: '画廊', icon: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.6 9a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM4 17l5-4 3 3 4-5 5 5' },
  { to: '/albums', label: '相册', icon: 'M5.5 7h13A2.5 2.5 0 0 1 21 9.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-9A2.5 2.5 0 0 1 5.5 7zM6 3.5h12M8 12h8' },
  { to: '/map', label: '足迹', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM16 12a4 9 0 1 1-8 0 4 9 0 0 1 8 0zM3 12h18' },
] as const

const route = useRoute()
// 垃圾桶、相册内页算在所属的那一项里
const isCurrent = (to: string) => route.path === to || route.path.startsWith(to + '/')
</script>

<style scoped>
.side-nav {
  --current: color-mix(in srgb, var(--sg-accent) 70%, var(--gray-text));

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
  line-height: 1.3;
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
  color: var(--current);
  font-weight: 600;
}

.item:focus-visible {
  outline: 2px solid var(--current);
  outline-offset: -2px;
}

/* 与 styles.css 里 --nav-w 收窄的宽度一致 */
@media (max-width: 800px) {
  .side-nav {
    gap: 2px;
    padding: 6px 2px;
  }

  .item {
    gap: 2px;
    min-height: 58px;
    font-size: 14px;
  }

  .item:lang(en) {
    font-size: 12px;
  }

  .item svg {
    width: 18px;
    height: 18px;
  }
}

html[data-motion='low'] .side-nav,
html[data-motion='low'] .item {
  transition: none;
}
</style>
