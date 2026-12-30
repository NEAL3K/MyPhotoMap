<template>
  <div class="ed" role="group" :aria-label="ui('成片')">
    <button v-for="o in options" :key="String(o.value)" type="button" :aria-pressed="filter.edited === o.value"
      :disabled="o.count === 0 && filter.edited !== o.value" @click="choose(o.value)">
      {{ o.label }}<span v-if="o.count !== undefined">{{ o.count }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
/** 成片条件的浮层，画廊的筛选弹窗用 */
import { computed } from 'vue'
import { ui } from '../../../composables/uiText'
import type { PhotoFilter } from '../../../utils/suggestionsApi'

const props = defineProps<{ filter: PhotoFilter; counts: { yes: number; no: number } | null }>()
const emit = defineEmits<{ change: [next: PhotoFilter] }>()

const options = computed(() => [
  { value: undefined, label: ui('不限'), count: undefined },
  { value: true, label: ui('只看成片'), count: props.counts?.yes },
  { value: false, label: ui('只看非成片'), count: props.counts?.no },
])

function choose(edited: boolean | undefined) {
  const { edited: _, ...rest } = props.filter
  emit('change', edited === undefined ? rest : { ...rest, edited })
}
</script>

<style scoped>
.ed {
  display: grid;
  gap: 2px;
  width: min(220px, calc(100vw - 60px));
}

button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--p-text);
  font: inherit;
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

button[aria-pressed='true'] {
  color: var(--sg-accent);
}

button:disabled {
  opacity: 0.4;
  cursor: default;
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

span {
  color: var(--p-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
</style>
