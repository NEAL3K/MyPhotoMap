<template>
  <div class="star-row" role="group" :aria-label="ui('星级')" @pointerleave="over(0)">
    <button v-for="n in 5" :key="n" type="button" :class="{ lit: n <= (hovered || value) }" v-tooltip="tips && label ? label(n) : ''" :disabled="disabled"
      :aria-label="label ? label(n) : ui('{0} 星', n)" :aria-pressed="value === n" @pointerenter="over(n)" @click="pick(n)">
      <StarIcon />
    </button>
  </div>
</template>

<script setup lang="ts">
/** 一排五颗星，大图、画廊选中多张时打星和两处筛选共用。停在第几颗上就先亮到第几颗；点了之后是打星还是清除由使用方定 */
import { ref } from 'vue'
import { ui } from '../../composables/uiText'
import StarIcon from './StarIcon.vue'

const props = defineProps<{ value: number; disabled?: boolean; label?: (n: number) => string; /** 停上去时也写出 label */ tips?: boolean }>()
const emit = defineEmits<{ pick: [n: number]; hover: [n: number] }>()

const hovered = ref(0)
function over(n: number) {
  if (n && props.disabled) return
  hovered.value = n
  emit('hover', n)
}
function pick(n: number) {
  // 点完先看实际结果：再点同一颗是清除，不能还亮着
  over(0)
  emit('pick', n)
}
</script>

<style scoped>
.star-row {
  display: inline-flex;
}

button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 29px;
  height: var(--star-h, 32px);
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
}

button:disabled {
  cursor: default;
}

svg {
  width: var(--star-size, 20px);
  height: var(--star-size, 20px);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linejoin: round;
  opacity: var(--star-dim, 0.5);
  transition: opacity 0.12s, transform 0.12s;
}

.lit svg {
  fill: var(--star-lit, #f3c94b);
  stroke: var(--star-lit, #f3c94b);
  opacity: 1;
}

button:hover:not(:disabled) svg {
  transform: scale(1.14);
}

button:focus-visible {
  outline: 2px solid var(--star-lit, #f3c94b);
  outline-offset: -2px;
  border-radius: 8px;
}

html[data-motion='low'] svg {
  transition: none;
}
</style>
