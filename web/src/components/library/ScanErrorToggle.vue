<template>
  <button type="button" class="se-toggle" :aria-expanded="open" @click="open = !open">
    <span class="se-n">{{ count.toLocaleString() }}</span> {{ ui('个文件出错') }}
    <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" /></svg>
  </button>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
defineProps<{ count: number }>()
const open = defineModel<boolean>({ required: true })
</script>

<style scoped>
/* 同一行放不下时整个按钮换到下一行，不把「上次扫描时间」挤成两行 */
:global(.lmp-desc:has(> .se-toggle)) {
  flex-wrap: wrap;
}

:global(.lmp-desc:has(> .se-toggle) > span) {
  white-space: nowrap;
}

.se-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  margin: -6px 0 -6px 4px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--sd-r-ctl);
  background: transparent;
  /* 日间用更深的橙色，浅底上的小字对比度才够；夜间沿用警告色 */
  color: #985608;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

html.dark .se-toggle {
  color: var(--sd-warn);
}

.se-toggle:hover {
  background: var(--ui-bg-accented);
}

.se-toggle:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: 1px;
}

.se-n {
  font-variant-numeric: tabular-nums;
}

.se-toggle svg {
  transition: transform 0.15s ease;
}

.se-toggle[aria-expanded='true'] svg {
  transform: rotate(180deg);
}

html[data-motion='low'] .se-toggle svg {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .se-toggle svg {
    transition: none;
  }
}
</style>
