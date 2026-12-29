<template>
  <button type="button" class="ye" :aria-label="ui('打开 {0} 年度画册', year)" @click="emit('open')">
    <span class="ye-pill">
      <svg viewBox="0 0 20 16" aria-hidden="true"><path d="M10 3.2C8.2 1.9 5.4 1.4 1.8 1.6v11.2c3.6-.2 6.4.3 8.2 1.6 1.8-1.3 4.6-1.8 8.2-1.6V1.6C14.6 1.4 11.8 1.9 10 3.2zm0 0v11.2" /></svg>
      {{ ui('年度画册') }}
    </span>
  </button>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'

defineProps<{ year: string }>()
const emit = defineEmits<{ (e: 'open'): void }>()
</script>

<style scoped>
.ye {
  position: relative;
  margin-left: 14px;
  padding: 0;
  border: 0;
  background: none;
  font-family: var(--font-kaiti);
  cursor: pointer;
}

/* 看起来和年份箭头一样高，点按范围上下各多出一些 */
.ye::before {
  content: '';
  position: absolute;
  inset: -6px 0;
}

.ye-pill {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 24px;
  padding: 0 11px 0 9px;
  border: 1px solid var(--g-border);
  border-radius: 999px;
  background: var(--g-surface);
  color: var(--g-text-muted);
  font-size: 16px;
  line-height: 1;
  white-space: nowrap;
  transition: border-color 0.2s, color 0.2s;
}

.ye-pill svg {
  width: 16px;
  height: 13px;
  fill: none;
  stroke: var(--g-accent);
  stroke-width: 1.3;
  stroke-linejoin: round;
}

@media (hover: hover) {
  .ye:hover .ye-pill {
    border-color: var(--g-accent);
    color: var(--g-accent);
  }
}

.ye:focus-visible {
  outline: none;
}

.ye:focus-visible .ye-pill {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

html[data-motion='low'] .ye-pill {
  transition: none;
}
</style>
