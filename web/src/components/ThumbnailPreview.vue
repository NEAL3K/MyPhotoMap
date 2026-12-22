<template>
  <div class="preview" :style="{ left: x + 'px', top: y + 'px' }">
    <div class="grid" :class="countClass">
      <img v-for="(u,i) in urlsToShow" :key="i" :src="u" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ urls: string[]; x: number; y: number }>()
const urlsToShow = computed(() => {
  if (props.urls.length >= 9) return props.urls.slice(0, 9)
  if (props.urls.length >= 4) return props.urls.slice(0, 4)
  return props.urls.slice(0, 1)
})
const countClass = computed(() => {
  const c = urlsToShow.value.length
  return c >= 9 ? 'nine' : c >= 4 ? 'four' : 'one'
})
</script>

<style scoped>
.preview { position: absolute; transform: translate(-50%, -50%); pointer-events: none; z-index: 10; }
.grid { display: grid; gap: 3px; background: color-mix(in oklab, var(--ui-bg), transparent 10%); padding: 4px; border-radius: 8px; border: 1px solid var(--ui-border); box-shadow: 0 6px 18px rgba(0,0,0,.35); }
.grid.one { grid-template-columns: repeat(1, 64px); }
.grid.four { grid-template-columns: repeat(2, 48px); }
.grid.nine { grid-template-columns: repeat(3, 42px); }
.grid img { width: 100%; height: 100%; object-fit: cover; border-radius: 4px; display: block; background: #111; }
</style>

