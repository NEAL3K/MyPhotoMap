<template>
  <!-- 每种颜色和快慢是多少张 -->
  <span ref="root" class="legend heat-cells" :class="{ resting: !onScreen }" aria-hidden="true">
    <span v-for="s in HEAT_LEGEND" :key="s.count" class="step">
      <svg viewBox="0 0 11 11">
        <rect class="heat-cell" :class="`l${heatLevel(s.count)}`" width="11" height="11" rx="2.5" />
        <rect v-if="breathSeconds(s.count)" class="heat-glow" :style="{ '--s': `${breathSeconds(s.count)}s` }" width="11" height="11" rx="2.5" />
      </svg>{{ s.text }}
    </span>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import './heatCells.css'
import { breathSeconds, HEAT_LEGEND, heatLevel } from './heatLevels'
import { useOnScreen } from './useOnScreen'

const root = ref<HTMLElement | null>(null)
const onScreen = useOnScreen(root)
</script>

<style scoped>
.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

svg {
  width: 13px;
  height: 13px;
  overflow: visible;
}
</style>
