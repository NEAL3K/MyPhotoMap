<template>
  <svg class="boxes" aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none">
    <polygon v-for="(line, i) in lines" :key="i" :points="line.box.join(' ')" vector-effect="non-scaling-stroke"
      :class="{ selected: selected.has(i) }" @pointerdown.stop @dblclick.stop @click.stop="emit('pick', i)" />
  </svg>
</template>

<script setup lang="ts">
import type { Line } from './api'

// 框已经按转正后的画面归一化。和照片、瓦片用同一缩放层，不再套 EXIF 方向。
defineProps<{ lines: Line[]; selected: Set<number> }>()
const emit = defineEmits<{ pick: [index: number] }>()
</script>

<style scoped>
.boxes { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 2; }
polygon {
  pointer-events: auto;
  cursor: pointer;
  fill: rgba(255,255,255,.08);
  stroke: #fff;
  stroke-width: 1.5;
  stroke-linejoin: round;
  filter: drop-shadow(0 0 1px #322514);
}
polygon.selected, polygon:hover { stroke: #ffcd63; stroke-width: 2.5; fill: rgba(255,191,65,.25); }
</style>
