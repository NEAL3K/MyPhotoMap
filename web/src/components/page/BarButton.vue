<template>
  <button type="button" class="bar-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="PATHS[icon]" /></svg></button>
</template>

<script setup lang="ts">
/** 顶上一条里的图标按钮。aria-label 写在组件标签上 */
defineProps<{ icon: keyof typeof PATHS }>()
</script>

<script lang="ts">
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  link: 'M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8',
  unlink: 'M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  zoomIn: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-4-4M8 11h6M11 8v6',
  zoomOut: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-4-4M8 11h6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 11v6M12 7.5v.01',
}
</script>

<style scoped>
.bar-btn {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.bar-btn svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.bar-btn:hover:not(:disabled) {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.bar-btn[aria-pressed='true'],
.bar-btn[aria-expanded='true'] {
  background: var(--sg-accent-soft);
  color: var(--gold);
}

.bar-btn:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

html[data-motion='low'] .bar-btn {
  transition: none;
}
</style>
