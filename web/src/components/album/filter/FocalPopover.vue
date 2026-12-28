<template>
  <div class="fc">
    <div class="fc-head">
      <span class="fc-title">{{ ui('焦段') }}</span>
      <span v-if="bounds" class="fc-bounds">{{ bounds.min }}–{{ bounds.max }}mm</span>
      <button v-show="canRemove" type="button" class="fc-clear" :aria-label="ui('清空焦段')" @click="clearFocal">{{ ui('清空') }}</button>
    </div>

    <div ref="editor" class="fc-editor">
      <div v-for="(row, i) in rows" :key="row.id" class="fc-row">
        <div class="fc-line" :class="{ pending: isPending(row) }">
          <template v-for="field in fields" :key="field">
            <span v-if="field === 'max'" aria-hidden="true">–</span>
            <input v-model="row[field]" inputmode="numeric" enterkeyhint="done" autocomplete="off"
              :placeholder="ui(field === 'min' ? '最小' : '最大')"
              :aria-label="ui(field === 'min' ? '第 {0} 段最小焦距（毫米）' : '第 {0} 段最大焦距（毫米）', i + 1)"
              :aria-invalid="!!(error?.index === i && error.field === field)"
              @input="error = null" @compositionstart="composing = true" @compositionend="onCompositionEnd"
              @keydown.enter.stop="onEnter" />
          </template>
          <span>mm</span>
          <button type="button" class="fc-remove" :disabled="!canRemove" :style="{ visibility: canRemove ? 'visible' : 'hidden' }"
            :aria-label="ui('移除第 {0} 段', i + 1)" @click="removeRow(i, $event)">
            <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M4 12l8-8"/></svg>
          </button>
        </div>
        <p v-if="error?.index === i" role="alert" class="fc-error">{{ ui(error.error, error.limit ?? '') }}</p>
      </div>
      <div class="fc-actions">
        <button type="button" class="fc-add" :aria-label="ui('添加范围')" @click="addRow">
          <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 2v12M2 8h12"/></svg>{{ ui('添加范围') }}
        </button>
        <button v-if="dirty" type="button" :aria-label="ui('取消焦段修改')" @click="cancel">{{ ui('取消') }}</button>
        <button type="button" class="fc-apply" :aria-label="ui('应用焦段')" :disabled="!dirty" @click="apply">{{ ui('应用') }}</button>
      </div>
    </div>

    <!-- 14 桶焦距分布小直方图 -->
    <div v-if="hasHist" class="fc-hist" role="img" :aria-label="ui('焦距分布直方图')">
      <div
        v-for="(b, i) in histogram"
        :key="i"
        class="fc-bar-wrap"
        v-tooltip="ui('{0}mm · {1} 张', b.label, b.count)"
      >
        <div
          class="fc-bar"
          :class="{ hit: isBinActive(b), empty: b.count === 0 }"
          :style="{ height: barHeight(b.count) }"
        ></div>
        <span class="fc-axis">{{ [0, 4, 7, 10, 13].includes(i) ? b.label : '' }}</span>
      </div>
    </div>

    <!-- 五个区间分段按钮 -->
    <div class="fc-bands" role="group" :aria-label="ui('常用焦段区间')">
      <button
        v-for="b in bands"
        :key="b.key"
        type="button"
        class="fc-band"
        :class="{ active: selected(BAND_RANGES[b.key]) }"
        :aria-label="`${uiLabel(b.label)} ${b.range} · ${ui('{0} 张', b.count)}`"
        :disabled="b.count === 0 && !selected(BAND_RANGES[b.key])"
        :aria-pressed="selected(BAND_RANGES[b.key])"
        @click="toggleRange(BAND_RANGES[b.key], b.key)"
      >
        <span class="fc-band-label">{{ uiLabel(b.label) }}</span>
        <span class="fc-band-range">{{ b.range }}</span>
        <span class="fc-band-n">{{ b.count }}</span>
      </button>
    </div>

    <div>
      <button class="fc-fold" type="button" :aria-expanded="expanded" :aria-label="ui(expanded ? '收起超长焦' : '展开超长焦')" @click="expanded = !expanded">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>
        {{ ui('超长焦') }}
      </button>
      <div v-if="expanded" class="fc-bands fc-fine" role="group" :aria-label="ui('超长焦细分')">
        <button v-for="(range, i) in SUPER_TELE" :key="range.min" type="button" class="fc-band"
          :class="{ active: selected(range) }" :aria-pressed="selected(range)"
          :aria-label="ui('{0}mm · {1} 张', rangeLabel(range), superTeleCounts[i] ?? 0)"
          :disabled="!superTeleCounts[i] && !selected(range)" @click="toggleRange(range)">
          <span class="fc-band-label">{{ rangeLabel(range) }}mm</span>
          <span class="fc-band-n">{{ superTeleCounts[i] ?? 0 }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ui, uiLabel } from '../../../composables/uiText'
import type { FocalBandKey, FocalHistBin, PhotoFilter } from '../../../utils/suggestionsApi'
import { BAND_RANGES, SUPER_TELE, draftRange, parseFocalDraft, rangeLabel, rangesOf,
  type DraftRange, type FocalRange, type FocalDraftResult } from '../../../utils/focalRanges'

const props = defineProps<{
  filter: PhotoFilter
  bands: { key: FocalBandKey; label: string; range: string; count: number }[]
  superTeleCounts: number[]
  histogram?: FocalHistBin[]
  bounds: { min: number; max: number } | null
}>()
const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()
const fields = ['min', 'max'] as const
const editor = ref<HTMLElement>()
const expanded = ref(false)
const error = ref<Extract<FocalDraftResult, { error: string }> | null>(null)
const applied = computed(() => rangesOf(props.filter))
const hasHist = computed(() => props.histogram?.some(b => b.count > 0))
const maxBin = computed(() => Math.max(1, ...(props.histogram ?? []).map(b => b.count)))
const barHeight = (n: number) => n ? Math.max(4, Math.round(n / maxBin.value * 48)) + 'px' : '2px'

let serial = 0
function makeRow(range: FocalRange = {}, band?: FocalBandKey) {
  return { ...draftRange(range, band), id: ++serial }
}
const rows = ref<ReturnType<typeof makeRow>[]>([])
const blank = (r: DraftRange) => !r.min.trim() && !r.max.trim()
const filled = computed(() => rows.value.filter(r => !blank(r)))
const canRemove = computed(() => rows.value.length > 1 || rows.value[0]?.saved || filled.value.length > 0)
const matches = (row: DraftRange, range: FocalRange) =>
  row.min === String(range.min ?? '') && row.max === String(range.max ?? '')
const selected = (range: FocalRange) => filled.value.some(r => matches(r, range))
const isPending = (row: DraftRange) => (row.saved || !blank(row)) && !applied.value.some(r => matches(row, r))
const dirty = computed(() => filled.value.length !== applied.value.length ||
  filled.value.some((r, i) => !matches(r, applied.value[i])))

function reset() {
  rows.value = applied.value.map((r, i) => ({ ...makeRow(r, props.filter.focalBands?.[i]), saved: true }))
  if (!rows.value.length) rows.value.push(makeRow())
  error.value = null
}
// 只在已应用的焦段变化时覆盖草稿，其他维度刷新计数不影响正在输入的值。
watch(() => JSON.stringify([props.filter.focalBands, applied.value]), reset, { immediate: true })

function focusField(index: number, field: 'min' | 'max' = 'min') {
  nextTick(() => editor.value?.querySelectorAll('input')[index * 2 + (field === 'max' ? 1 : 0)]?.focus())
}

function cancel() {
  reset()
  focusField(0)
}

function clearFocal() {
  rows.value = [makeRow()]
  error.value = null
  focusField(0)
}

function addRow() {
  rows.value.push(makeRow())
  error.value = null
  focusField(rows.value.length - 1)
}

let lastRemoval = -Infinity
function removeRow(index: number, event: MouseEvent) {
  if (event.detail && performance.now() - lastRemoval < 400) return
  lastRemoval = performance.now()
  rows.value.splice(index, 1)
  if (!rows.value.length) rows.value.push(makeRow())
  error.value = null
  focusField(Math.min(index, rows.value.length - 1))
}

function toggleRange(range: FocalRange, band?: FocalBandKey) {
  error.value = null
  if (selected(range)) {
    rows.value = rows.value.filter(row => !matches(row, range))
    if (!rows.value.length) rows.value.push(makeRow())
  } else {
    const empty = rows.value.findIndex(row => !row.saved && blank(row))
    if (empty < 0) rows.value.push(makeRow(range, band))
    else rows.value[empty] = makeRow(range, band)
  }
}

let composing = false
let composedAt = -Infinity
function onCompositionEnd() {
  composing = false
  composedAt = performance.now()
}
function onEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || composing || performance.now() - composedAt < 50) return
  event.preventDefault()
  if (!event.repeat && dirty.value) apply()
}

function apply() {
  const parsed = parseFocalDraft(rows.value)
  if ('error' in parsed) {
    error.value = parsed
    focusField(parsed.index, parsed.field)
    return
  }
  const next = { ...props.filter }
  delete next.focalBands
  delete next.focalMin
  delete next.focalMax
  delete next.focalRanges
  const focused = Array.from(editor.value?.querySelectorAll('input') ?? []).findIndex(el => el === document.activeElement)
  emit('change', { ...next, ...parsed.selection })
  // 倒序、重复等也可能归一化成原条件，不会触发 watch。
  nextTick(() => {
    reset()
    if (focused >= 0) focusField(Math.min(Math.floor(focused / 2), rows.value.length - 1), focused % 2 ? 'max' : 'min')
  })
}

function isBinActive(b: FocalHistBin) {
  return applied.value.some(r => (r.max ?? Infinity) >= b.min && (r.min ?? 0) <= (b.max ?? Infinity))
}
</script>

<style scoped>
.fc {
  width: min(460px, calc(100vw - 78px));
  max-width: 100%;
  container-type: inline-size;
  display: grid;
  gap: 10px;
}

.fc-head {
  min-height: 32px;
  display: flex;
  align-items: center;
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
  min-height: 32px;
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
  height: 68px;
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

.fc-band-label {
  font-size: 13px;
  font-weight: 600;
  align-self: center;
}

.fc-bands:not(.fc-fine):lang(en) .fc-band { grid-template-rows: 1fr auto auto; }
.fc-band:lang(en) { min-width: 0; }
.fc-actions:lang(en) { white-space: nowrap; }

.fc-band-range,
.fc-band-n {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.fc-editor, .fc-bands { min-width: 0; }
.fc-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.fc-line, .fc-actions, .fc-fold, .fc-add, .fc-remove { display: flex; align-items: center; gap: 8px; }
.fc-line { font-size: 12px; color: var(--p-muted); }
.fc-line input {
  box-sizing: border-box;
  min-width: 0;
  flex: 1 1 0;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  background: var(--sg-field);
  color: var(--p-text);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.fc-line.pending input {
  border-color: var(--sg-accent);
  background: var(--sg-accent-soft);
}
.fc-line input[aria-invalid='true'] { border-color: #c06048; }
.fc-error { margin: 3px 0 0; color: #ae3927; font-size: 13px; }
html.dark .fc-error { color: #ffa48e; }
.fc-editor button, .fc-fold {
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--p-text);
  font-size: 14px;
  cursor: pointer;
  padding: 0 10px;
}
.fc-editor button:hover:not(:disabled), .fc-fold:hover { background: color-mix(in srgb, var(--p-text) 8%, transparent); }
.fc-editor .fc-remove { width: 36px; justify-content: center; color: var(--p-muted); }
.fc-editor .fc-add { margin-right: auto; background: var(--sg-accent-soft); gap: 5px; }
.fc-editor .fc-apply { padding: 0 18px; background: var(--p-text); color: var(--sg-panel); font-weight: 600; }
.fc-editor .fc-apply:hover:not(:disabled) { background: color-mix(in srgb, var(--p-text) 85%, var(--sg-panel)); }
.fc-editor .fc-apply:disabled { background: color-mix(in srgb, var(--p-text) 8%, transparent); color: var(--p-muted); cursor: default; }
.fc-fold { width: 100%; gap: 4px; padding: 0; font-weight: 600; }
.fc-fold[aria-expanded='true'] svg { transform: rotate(90deg); }
.fc-fine { grid-template-columns: repeat(4, minmax(0, 1fr)); margin-top: 4px; }
.fc-band:disabled { opacity: .46; cursor: default; }
.fc-band.active, .fc-band.active .fc-band-n, .fc-band.active .fc-band-range { color: var(--p-text); }
.fc-band.active { box-shadow: inset 0 0 0 1px var(--sg-accent); }
.fc-band.active:hover:not(:disabled) { background: var(--sg-accent-soft); }
.fc button:focus-visible, .fc input:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 1px; }
@container (max-width: 394px) {
  .fc-band-label:lang(en) { font-size: 11px; }
  .fc-fine .fc-band-label { font-size: 12px; }
  .fc-band-range { font-size: 10px; }
  .fc-band { padding-inline: 1px; }
  .fc-hist { gap: 2px; }
}
@container (max-width: 335px) {
  .fc-bands { gap: 4px; }
  .fc-fine .fc-band-label { font-size: 11px; }
  .fc-line, .fc-actions { gap: 4px; }
  .fc-editor .fc-apply { padding-inline: 10px; }
}
@container (max-width: 296px) {
  .fc-hist { padding-inline: 6px; }
  .fc-actions:lang(en) button { font-size: 13px; }
  .fc-bands { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .fc-fine { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fc-editor button { padding-inline: 6px; }
}
@media (pointer: coarse) {
  .fc-line input { font-size: 16px; height: 40px; }
  .fc-editor button, .fc-fold { min-height: 40px; }
  .fc-editor .fc-remove { width: 40px; }
}
html[data-motion='low'] .fc-bar,
html[data-motion='low'] .fc-band {
  transition: none;
}
</style>
