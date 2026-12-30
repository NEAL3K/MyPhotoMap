<template>
  <!-- 每种颜色和快慢是多少张 -->
  <span ref="root" class="legend heat-cells" :class="{ resting: !onScreen }">
    <span v-for="s in steps" :key="s.count" class="step">
      <svg viewBox="0 0 11 11" aria-hidden="true">
        <rect class="heat-cell" :class="`l${heatLevel(s.count)}`" width="11" height="11" rx="2.5" />
        <rect v-if="breathSeconds(s.count)" class="heat-glow" :class="{ still }" :style="{ '--s': `${breathSeconds(s.count)}s` }" width="11" height="11" rx="2.5" />
      </svg>{{ s.text }}
    </span>
  </span>
</template>

<script setup lang="ts">
/** 热力图的颜色说明，放在问号里 */
import { computed, ref } from 'vue'
import './heatCells.css'
import { breathSeconds, HEAT_LEGEND, heatLevel } from './heatLevels'
import { useOnScreen } from './useOnScreen'

/** still：给不呼吸的日历用，超过 500 张的只有一种 */
const props = defineProps<{ still?: boolean }>()
const steps = computed(() => (props.still ? HEAT_LEGEND.slice(0, 6) : HEAT_LEGEND))
const root = ref<HTMLElement | null>(null)
const onScreen = useOnScreen(root)
</script>

<style scoped>
.legend {
  display: grid;
  grid-template-columns: repeat(5, auto);
  gap: 10px 22px;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

svg {
  width: 15px;
  height: 15px;
  overflow: visible;
}

@media (max-width: 560px) {
  .legend {
    grid-template-columns: repeat(3, auto);
  }
}
</style>
