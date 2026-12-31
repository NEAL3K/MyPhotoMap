<template>
  <div class="rating-filter">
    <span class="rf-title">{{ ui('星级') }}<em aria-hidden="true">{{ hovered || value ? ratingLabel(hovered || value!) : '' }}</em></span>
    <div class="rf-row">
      <StarRow :value="value ?? 0" :label="ratingLabel" @hover="hovered = $event" @pick="choose($event)" />
      <button type="button" class="rf-none" :aria-pressed="value === 0" @click="choose(0)">{{ ui('没打星') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 筛选里的「星级」一行，画廊和相册共用。点第几颗就是几星及以上，和「没打星」二选一，再点一次取消 */
import { ref } from 'vue'
import { ui } from '../../composables/uiText'
import { ratingLabel } from '../../utils/filterSummary'
import StarRow from './StarRow.vue'

const props = defineProps<{ /** 取值同筛选条件的 rating，没有这项条件时为空 */ value?: number | null }>()
const emit = defineEmits<{ choose: [value: number | undefined] }>()
const hovered = ref(0)
const choose = (n: number) => emit('choose', props.value === n ? undefined : n)
</script>

<style scoped>
.rating-filter {
  display: grid;
  gap: 6px;
  align-content: start;
}

.rf-title em {
  margin-left: 10px;
  color: var(--rf-accent, var(--gold));
  font-style: normal;
}

.rf-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
}

.star-row {
  --star-size: 22px;
  --star-h: 34px;
  margin-left: -4px;
  color: var(--p-text);
}

.rf-none {
  height: 36px;
  padding: 0 13px;
  border: 1px solid var(--p-line);
  border-radius: 9px;
  background: var(--sf-field, transparent);
  color: var(--p-text);
  font: inherit;
  font-size: 16px;
  white-space: nowrap;
  cursor: pointer;
}

.rf-none:hover {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.rf-none[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--rf-accent, var(--gold)) 55%, transparent);
  color: var(--rf-accent, var(--gold));
}

.rf-none:focus-visible {
  outline: 2px solid var(--rf-accent, var(--gold));
  outline-offset: 2px;
}
</style>
