<template>
  <div class="fc">
    <div class="fc-head">
      <span class="fc-title">焦段</span>
      <span v-if="bounds" class="fc-bounds">{{ bounds.min }}–{{ bounds.max }}mm</span>
      <button type="button" class="fc-clear" :style="hasFocal ? undefined : { visibility: 'hidden' }" :tabindex="hasFocal ? 0 : -1" @click="clearFocal">清空</button>
    </div>

    <!-- 14 桶焦距分布小直方图 -->
    <div v-if="hasHist" class="fc-hist" role="img" aria-label="焦距分布直方图">
      <div
        v-for="(b, i) in histogram"
        :key="i"
        class="fc-bar-wrap"
        v-tooltip="`${b.label}mm · ${b.count} 张`"
      >
        <div
          class="fc-bar"
          :class="{ hit: isBinActive(b), empty: b.count === 0 }"
          :style="{ height: barHeight(b.count) }"
        ></div>
        <span class="fc-axis">{{ i % 2 === 0 ? b.label : '' }}</span>
      </div>
    </div>

    <!-- 五个区间分段按钮 -->
    <div class="fc-bands" role="group" aria-label="常用焦段区间">
      <button
        v-for="b in bands"
        :key="b.key"
        type="button"
        class="fc-band"
        :class="{ active: isBandActive(b.key), dim: b.count === 0 && !isBandActive(b.key) }"
        :disabled="b.count === 0 && !isBandActive(b.key)"
        :aria-pressed="isBandActive(b.key)"
        @click="toggleBand(b.key)"
      >
        <span class="fc-band-label">{{ b.label }}</span>
        <span class="fc-band-range">{{ b.range }}</span>
        <span class="fc-band-n">{{ b.count }}</span>
      </button>
    </div>

    <!-- 精确毫米范围（与区间二选一，后操作生效） -->
    <div class="fc-range">
      <label class="fc-field">
        <span class="sr-only">最小焦距（mm）</span>
        <input
          type="number"
          inputmode="decimal"
          min="0"
          step="1"
          placeholder="最小"
          :value="filter.focalMin ?? ''"
          @input="setRange('focalMin', $event)"
        />
      </label>
      <span class="fc-dash" aria-hidden="true">–</span>
      <label class="fc-field">
        <span class="sr-only">最大焦距（mm）</span>
        <input
          type="number"
          inputmode="decimal"
          min="0"
          step="1"
          placeholder="最大"
          :value="filter.focalMax ?? ''"
          @input="setRange('focalMax', $event)"
        />
      </label>
      <span class="fc-unit">mm</span>
      <span class="fc-note">与区间互斥，以最后设置的为准</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 焦段编辑浮层：上方 14 桶焦距分布小直方图，中间五个区间分段按钮，下方精确 mm 范围。
 * 区间与精确范围二选一，后操作的生效（沿用 #42）。
 */
import { computed } from 'vue'
import { focalBandOf } from '../../../utils/albumFilter'
import type { FocalBandKey, FocalHistBin, PhotoFilter } from '../../../utils/suggestionsApi'

const props = defineProps<{
  filter: PhotoFilter
  bands: { key: FocalBandKey; label: string; range: string; count: number }[]
  histogram: FocalHistBin[]
  bounds: { min: number; max: number } | null
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const hasFocal = computed(() => !!(props.filter.focalBands?.length || props.filter.focalMin != null || props.filter.focalMax != null))
const hasHist = computed(() => props.histogram.some((b) => b.count > 0))
const maxBin = computed(() => Math.max(1, ...props.histogram.map((b) => b.count)))

function barHeight(count: number): string {
  if (count <= 0) return '2px'
  return `${Math.max(4, Math.round((count / maxBin.value) * 62))}px`
}

const isBandActive = (k: FocalBandKey) => !!props.filter.focalBands?.includes(k)

function isBinActive(b: FocalHistBin): boolean {
  if (!hasFocal.value) return false
  const mid = b.max == null ? b.min : Math.round((b.min + b.max) / 2)
  if (props.filter.focalBands?.length) {
    return props.filter.focalBands.includes(focalBandOf(mid).key as FocalBandKey)
  }
  const lo = props.filter.focalMin ?? 0
  const hi = props.filter.focalMax ?? Infinity
  const a = Math.min(lo, hi)
  const c = Math.max(lo, hi)
  return (b.max == null ? true : b.max >= a) && b.min <= c
}

function toggleBand(k: FocalBandKey) {
  const cur = props.filter.focalBands ?? []
  const nextBands = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]
  const next: PhotoFilter = { ...props.filter }
  delete next.focalMin
  delete next.focalMax
  if (nextBands.length) next.focalBands = nextBands
  else delete next.focalBands
  emit('change', next)
}

function setRange(which: 'focalMin' | 'focalMax', e: Event) {
  const raw = (e.target as HTMLInputElement).value.trim()
  const next: PhotoFilter = { ...props.filter }
  delete next.focalBands
  if (raw === '') {
    delete next[which]
  } else {
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 0) return
    next[which] = Math.round(n)
  }
  emit('change', next)
}

function clearFocal() {
  const next: PhotoFilter = { ...props.filter }
  delete next.focalBands
  delete next.focalMin
  delete next.focalMax
  emit('change', next)
}
</script>

<style scoped>
.fc {
  width: min(460px, calc(100vw - 48px));
  display: grid;
  gap: 14px;
}

.fc-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.fc-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.fc-bounds {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.fc-clear {
  margin-left: auto;
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.fc-clear:hover {
  color: var(--p-text);
}

.fc-hist {
  display: grid;
  grid-template-columns: repeat(14, minmax(0, 1fr));
  gap: 4px;
  height: 84px;
  align-items: end;
  padding: 4px 2px 0;
}

.fc-bar-wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  gap: 4px;
}

.fc-bar {
  width: 100%;
  max-width: 18px;
  min-height: 2px;
  border-radius: 3px 3px 1px 1px;
  background: color-mix(in srgb, var(--p-text) 24%, transparent);
  transition: height 0.2s ease, background-color 0.15s;
}

.fc-bar.empty {
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.fc-bar.hit {
  background: var(--sg-accent);
}

.fc-axis {
  height: 12px;
  font-size: 10px;
  line-height: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
  white-space: nowrap;
}

.fc-bands {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

@media (max-width: 480px) {
  .fc-bands {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.fc-band {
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

.fc-band:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 9%, transparent);
}

.fc-band.active {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
}

.fc-band.dim {
  opacity: 0.4;
  cursor: default;
}

.fc-band-label {
  font-size: 13px;
  font-weight: 600;
}

.fc-band-range,
.fc-band-n {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.fc-band.active .fc-band-range,
.fc-band.active .fc-band-n {
  color: color-mix(in srgb, var(--sg-accent) 85%, transparent);
}

.fc-range {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.fc-field input {
  box-sizing: border-box;
  width: 74px;
  height: 32px;
  padding: 0 8px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 8px;
  outline: none;
}

.fc-dash,
.fc-unit,
.fc-note {
  font-size: 12px;
  color: var(--p-muted);
}

.fc-note {
  margin-left: auto;
}

.fc-clear:focus-visible,
.fc-band:focus-visible,
.fc-field input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

html[data-motion='low'] .fc-bar,
html[data-motion='low'] .fc-band {
  transition: none;
}
</style>
