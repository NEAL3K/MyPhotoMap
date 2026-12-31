<template>
  <div v-if="items.length" class="unchecked">
    <button type="button" class="toggle" :aria-expanded="open" @click="open = !open">
      {{ ui('未核对 · {0}', items.length) }}
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <ul v-if="open">
      <li v-for="i in items" :key="i.id">{{ i.path }}<span>{{ i.reason === 'changed' ? ui('核对时文件已更改') : ui('文件无法读取') }}</span></li>
    </ul>
  </div>
</template>

<script setup lang="ts">
/** 没能核对的文件和原因 */
import { ref } from 'vue'
import { ui } from '../../composables/uiText'

defineProps<{ items: { id: string; path: string; reason: 'changed' | 'unreadable' }[] }>()
const open = ref(false)
</script>

<style scoped>
.unchecked { margin-top: 28px; }

.toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0;
  border: none;
  background: none;
  color: var(--p-muted);
  font: inherit;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.toggle:hover { color: var(--p-text); }
.toggle:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 2px; }

svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.4; }
.toggle[aria-expanded='true'] svg { transform: rotate(180deg); }

ul { margin: 6px 0 0; padding: 0; list-style: none; font-size: 15px; line-height: 1.8; }
li { overflow-wrap: anywhere; }
li span { margin-left: 10px; color: var(--p-muted); font-size: 14px; }

@media (max-width: 1024px), (pointer: coarse) {
  .toggle { min-height: 44px; }
}
</style>
