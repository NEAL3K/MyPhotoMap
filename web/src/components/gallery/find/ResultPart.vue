<template>
  <template v-if="row.kind === 'title'">
    <button type="button" class="part-title" :data-key="row.part.key" :aria-expanded="!row.part.folded" @click="emit('fold', row.part.key)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>{{ ui(SEARCH_KINDS[row.part.key].name) }}
    </button>
    <span class="n">{{ photoCountText(row.part.cards.length) }}</span>
  </template>
  <PillButton v-else @click="emit('all', row.part.key)">{{ ui('显示全部 {0}', photoCountText(row.part.cards.length)) }}</PillButton>
</template>

<script setup lang="ts">
/** 综合搜索里每段的标题，和下面的「显示全部」 */
import { photoCountText, ui } from '../../../composables/uiText'
import { SEARCH_KINDS } from '../../nav/searchBox'
import PillButton from './PillButton.vue'
import type { PartRow } from '../galleryRows'

defineProps<{ row: PartRow }>()
const emit = defineEmits<{ fold: [key: string]; all: [key: string] }>()
</script>

<style scoped>
.part-title {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--g-text);
  font-family: var(--font-kaiti);
  font-size: 21px;
  cursor: pointer;
}

.part-title:hover {
  background: color-mix(in srgb, var(--g-text) 8%, transparent);
}

.part-title:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: -2px;
}

.part-title svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.2s;
}

.part-title[aria-expanded='false'] svg {
  transform: rotate(-90deg);
}

.n {
  margin-left: 6px;
  color: var(--g-text-muted);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

html[data-motion='low'] .part-title svg {
  transition: none;
}
</style>
