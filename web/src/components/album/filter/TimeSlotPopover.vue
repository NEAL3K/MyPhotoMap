<template>
  <div class="ts">
    <div class="ts-head">
      <span class="ts-title">{{ ui('时段') }}</span>
      <button type="button" class="ts-clear" :style="hasSlots ? undefined : { visibility: 'hidden' }" :tabindex="hasSlots ? 0 : -1" @click="clearSlots">{{ ui('清空') }}</button>
    </div>

    <!-- 24 小时小直方图 -->
    <div class="ts-hist" role="img" :aria-label="ui('24 小时拍摄分布直方图')">
      <div
        v-for="(count, h) in hourHistogram"
        :key="h"
        class="ts-bar-wrap"
        v-tooltip="ui('{0}:00 · {1} 张', String(h).padStart(2, '0'), count)"
      >
        <div
          class="ts-bar"
          :class="{ hit: isHourActive(h), empty: count === 0 }"
          :style="{ height: barHeight(count) }"
        ></div>
        <span class="ts-axis">{{ h % 6 === 0 ? h : '' }}</span>
      </div>
    </div>

    <!-- 五个时段分段按钮 -->
    <div class="ts-slots" role="group" :aria-label="ui('光线时段')">
      <button
        v-for="s in slots"
        :key="s.key"
        type="button"
        class="ts-slot"
        :class="{ active: isActive(s.key), dim: s.count === 0 && !isActive(s.key) }"
        :disabled="s.count === 0 && !isActive(s.key)"
        :aria-pressed="isActive(s.key)"
        @click="toggleSlot(s.key)"
      >
        <span class="ts-slot-label">{{ uiLabel(s.label) }}</span>
        <span class="ts-slot-range">{{ s.range }}</span>
        <span class="ts-slot-n">{{ s.count }}</span>
      </button>
    </div>

    <p class="ts-tip">{{ ui('按拍摄地当地时间划分。') }}</p>
  </div>
</template>

<script setup lang="ts">
import { ui, uiLabel } from '../../../composables/uiText'
/**
 * 时段编辑浮层：24 小时小直方图 + 5 个光线时段分段按钮（边界沿用 #42）。
 */
import { computed } from 'vue'
import type { LightSlotKey, PhotoFilter } from '../../../utils/suggestionsApi'

const props = defineProps<{
  filter: PhotoFilter
  slots: { key: LightSlotKey; label: string; range: string; count: number }[]
  hourHistogram: number[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const hasSlots = computed(() => !!props.filter.timeSlots?.length)
const maxHour = computed(() => Math.max(1, ...props.hourHistogram))

function barHeight(count: number): string {
  if (count <= 0) return '2px'
  return `${Math.max(4, Math.round((count / maxHour.value) * 62))}px`
}

function slotOfHour(h: number): LightSlotKey {
  return h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 20 ? 'dusk' : 'night'
}

const isActive = (k: LightSlotKey) => !!props.filter.timeSlots?.includes(k)
const isHourActive = (h: number) => !!props.filter.timeSlots?.includes(slotOfHour(h))

function toggleSlot(k: LightSlotKey) {
  const cur = props.filter.timeSlots ?? []
  const nextSlots = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]
  const next: PhotoFilter = { ...props.filter }
  if (nextSlots.length) next.timeSlots = nextSlots
  else delete next.timeSlots
  emit('change', next)
}

function clearSlots() {
  const next: PhotoFilter = { ...props.filter }
  delete next.timeSlots
  emit('change', next)
}
</script>

<style scoped>
.ts {
  width: min(460px, calc(100vw - 48px));
  display: grid;
  gap: 14px;
}

.ts-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ts-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.ts-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.ts-clear:hover {
  color: var(--p-text);
}

.ts-hist {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 3px;
  height: 84px;
  align-items: end;
  padding: 4px 2px 0;
}

.ts-bar-wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  gap: 4px;
}

.ts-bar {
  width: 100%;
  min-height: 2px;
  border-radius: 2px 2px 1px 1px;
  background: color-mix(in srgb, var(--p-text) 20%, transparent);
  transition: height 0.2s ease, background-color 0.15s;
}

.ts-bar.empty {
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.ts-bar.hit {
  background: var(--sg-accent);
}

.ts-axis {
  height: 12px;
  font-size: 10px;
  line-height: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.ts-slots {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

@media (max-width: 480px) {
  .ts-slots {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.ts-slot {
  display: grid;
  justify-items: center;
  gap: 2px;
  padding: 8px 4px;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
  border: none;
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.ts-slot:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 9%, transparent);
}

.ts-slot.active {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
}

.ts-slot.dim {
  opacity: 0.4;
  cursor: default;
}

.ts-slot-label {
  font-size: 13px;
  font-weight: 600;
}

.ts-slot-range,
.ts-slot-n {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.ts-slot.active .ts-slot-range,
.ts-slot.active .ts-slot-n {
  color: color-mix(in srgb, var(--sg-accent) 85%, transparent);
}

.ts-tip {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

.ts-clear:focus-visible,
.ts-slot:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

html[data-motion='low'] .ts-bar,
html[data-motion='low'] .ts-slot {
  transition: none;
}
</style>
