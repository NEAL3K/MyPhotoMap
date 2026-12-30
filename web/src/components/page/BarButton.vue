<template>
  <button type="button" class="bar-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="PATHS[icon]" /></svg></button>
</template>

<script setup lang="ts">
/** 顶上一条里的图标按钮。aria-label 写在组件标签上 */
defineProps<{ icon: keyof typeof PATHS }>()
</script>

<script lang="ts">
const PATHS = { back: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6L6 18' }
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

.bar-btn:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

html[data-motion='low'] .bar-btn {
  transition: none;
}
</style>
