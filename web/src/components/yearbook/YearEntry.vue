<template>
  <button type="button" class="ye" :aria-label="ui('打开 {0} 年度画册', year)" @click="emit('open')">
    <svg viewBox="0 0 20 16" aria-hidden="true"><path d="M10 3.2C8.2 1.9 5.4 1.4 1.8 1.6v11.2c3.6-.2 6.4.3 8.2 1.6 1.8-1.3 4.6-1.8 8.2-1.6V1.6C14.6 1.4 11.8 1.9 10 3.2zm0 0v11.2" /></svg>
    <span>{{ ui('年度画册') }}</span>
  </button>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'

defineProps<{ year: string }>()
const emit = defineEmits<{ (e: 'open'): void }>()
</script>

<style scoped>
.ye {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 32px;
  height: 32px;
  margin-right: 10px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--g-text-muted);
  font-family: var(--font-kaiti);
  font-size: 16px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.ye svg {
  width: 19px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}

.ye:hover {
  background: color-mix(in srgb, var(--g-accent) 14%, transparent);
  color: var(--g-accent);
}

.ye:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: -2px;
}

@media (max-width: 800px) {
  .ye {
    margin-right: 0;
    padding: 0;
  }

  .ye span {
    display: none;
  }
}

html[data-motion='low'] .ye {
  transition: none;
}
</style>
