<template>
  <div class="settings" :class="{ 'on-map': onMap }">
    <button class="gear" :class="{ 'is-open': open }" type="button" aria-label="设置" title="设置"
      aria-haspopup="dialog" :aria-expanded="open" @click="open = !open">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>

    <SettingsDialog v-model:show="open" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import SettingsDialog from './settings/SettingsDialog.vue'

const route = useRoute()
const open = ref(false)

// 地图页左下角被 Mapbox 标志占用，设置按钮需要上移
const onMap = computed(() => route.path === '/map' || route.path === '/celestial')
</script>

<style scoped>
.settings {
  position: fixed;
  left: 16px;
  bottom: 16px;
  /* 高于页面内容（时间轴 100），低于模态框（1000） */
  z-index: 500;
}

/* 地图页：避开左下角 Mapbox 标志 */
.settings.on-map {
  bottom: 44px;
}

.gear {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.72);
  color: var(--ui-text-toned);
  cursor: pointer;
  opacity: 0.6;
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  transition: opacity 0.25s ease, background-color 0.25s ease, color 0.25s ease;
}

.gear:hover,
.gear.is-open,
.gear:focus-visible {
  opacity: 1;
  background: rgb(from var(--ui-bg) r g b / 0.92);
  color: var(--ui-text-highlighted);
}

.gear svg {
  transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.gear:hover svg {
  transform: rotate(60deg);
}

/* 低动效：无任何动画 */
:global(html[data-motion='low'] .settings .gear),
:global(html[data-motion='low'] .settings .gear svg) {
  transition: none;
}

:global(html[data-motion='low'] .settings .gear:hover svg) {
  transform: none;
}

/* 低动效下关闭毛玻璃，改用更不透明的背景 */
:global(html[data-motion='low'] .settings .gear) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}
</style>
