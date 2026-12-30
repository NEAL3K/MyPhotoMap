<template>
  <div class="dh" @pointerup="endDrag" @pointercancel="endDrag">
    <div class="dh-top">
      <div class="dh-quick">
        <button type="button" class="dh-pill" @click="pickRecent(30)">{{ ui('最近 30 天') }}</button>
        <button type="button" class="dh-pill" @click="pickThisYear">{{ ui('今年') }}</button>
        <button type="button" class="dh-pill" :class="{ active: customMode }" @click="toggleCustom">{{ ui('自定义起止') }}</button>
      </div>
      <button type="button" class="dh-clear" :style="hasAnyDate ? undefined : { visibility: 'hidden' }" :tabindex="hasAnyDate ? 0 : -1" @click="clearDate">{{ ui('清空') }}</button>
    </div>

    <!-- 自定义起止：跨度长时直接填 -->
    <div v-if="customMode" class="dh-custom">
      <label class="dh-date-field">
        <span class="dh-sub">{{ ui('从') }}</span>
        <input
          type="date"
          class="dh-input"
          :value="customFrom"
          :max="customTo || undefined"
          :aria-label="ui('开始日期')"
          @input="onCustomChange('from', $event)"
        />
      </label>
      <label class="dh-date-field">
        <span class="dh-sub">{{ ui('到') }}</span>
        <input
          type="date"
          class="dh-input"
          :value="customTo"
          :min="customFrom || undefined"
          :aria-label="ui('结束日期')"
          @input="onCustomChange('to', $event)"
        />
      </label>
      <p v-if="customFrom && customTo && customFrom > customTo" class="dh-err">{{ ui('开始日期要早于结束日期') }}</p>
      <p v-else class="dh-tip">{{ ui('只填一端表示不设下限或上限。') }}</p>
    </div>

    <!-- 日历热力图：按年分组，每月一个小格 -->
    <div v-else class="dh-scroll" role="group" :aria-label="ui('按日历选择日期')">
      <p v-if="!years.length" class="dh-empty">{{ ui('照片库中没有带日期的照片。') }}</p>
      <section v-for="y in years" :key="y.year" class="dh-year">
        <div class="dh-year-head">
          <button
            type="button"
            class="dh-fold"
            :aria-expanded="isYearOpen(y.year)"
            :aria-label="ui('{0} {1} 年', ui(isYearOpen(y.year) ? '折叠' : '展开'), y.year)"
            @click="toggleYearOpen(y.year)"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="{ open: isYearOpen(y.year) }">
              <path d="M9 6l6 6-6 6" />
            </svg>
            <span class="dh-year-num">{{ y.year }}</span>
          </button>
          <button
            type="button"
            class="dh-year-pick"
            :class="{ all: isAllSelected(y.selectableDays) }"
            :disabled="!y.selectableDays.length"
            @click="toggleYear(y)"
          >
            {{ isAllSelected(y.selectableDays) ? ui('取消全年') : ui('选整年') }}
          </button>
          <span class="dh-year-count">{{ ui('{0} 张', y.totalCount) }}</span>
        </div>

        <div v-if="isYearOpen(y.year)" class="dh-months">
          <div v-for="m in y.months" :key="m.key" class="dh-month">
            <button
              type="button"
              class="dh-month-name"
              :class="{ all: isAllSelected(m.selectableDays) }"
              :disabled="!m.selectableDays.length"
              @click="toggleBatch(m.selectableDays)"
            >
              <span>{{ ui('{0} 月', m.month) }}</span>
              <span class="dh-month-n">{{ m.totalCount }}</span>
            </button>
            <div class="dh-weekdays" aria-hidden="true">
              <span v-for="w in WEEKDAYS" :key="w">{{ w }}</span>
            </div>
            <div class="dh-grid">
              <span v-for="b in m.leadBlanks" :key="`b-${b}`" class="dh-blank" aria-hidden="true"></span>
              <button
                v-for="cell in m.cells"
                :key="cell.day"
                type="button"
                class="dh-cell"
                :class="[`lvl-${cell.level}`, { sel: isSelected(cell.day), zero: cell.count === 0 }]"
                :disabled="cell.count === 0"
                :aria-label="cellTooltip(cell)"
                :aria-pressed="isSelected(cell.day)"
                v-tooltip="cellTooltip(cell)"
                @pointerdown="onCellDown($event, cell)"
                @pointerenter="onCellEnter(cell)"
              >
                <span class="dh-d">{{ cell.dayNum }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div v-if="!customMode" class="dh-foot">
      <span class="dh-tip">{{ ui('单击选日 · Shift+单击选区间 · 拖动连选 · 点月份或年份整选') }}</span>
      <span class="dh-legend" aria-hidden="true">
        <span>{{ ui('少') }}</span>
        <i class="lvl-1"></i><i class="lvl-2"></i><i class="lvl-3"></i><i class="lvl-4"></i>
        <span>{{ ui('多') }}</span>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
/**
 * 日期编辑浮层：按年分组的日历热力图 + 顶部快捷项（最近 30 天、今年、自定义起止）。
 * 每天按照片数分 4 档深浅着色，当前条件下 0 张的日子变灰不可点。
 * 支持单击、Shift+点击区间、按住拖动连续刷选，点月份选整月，点年份选整年。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { DateRange, DayFacet, PhotoFilter } from '../../../utils/suggestionsApi'
import { getFilterDateRanges, isDaySelected, mergeDateRanges, nextIsoDay, setDaysInRanges, toggleDayInRanges } from '../../../utils/filterSummary'

const props = defineProps<{
  filter: PhotoFilter
  dates: DayFacet[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const WEEKDAYS = computed(() => isEnglish.value ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['一', '二', '三', '四', '五', '六', '日'])

const customMode = ref(false)
const customFrom = ref(props.filter.dateFrom ?? '')
const customTo = ref(props.filter.dateTo ?? '')

// 若原本只有单端 dateFrom / dateTo（没有 dateRanges），打开时默认切到自定义起止
watch(
  () => [props.filter.dateFrom, props.filter.dateTo, props.filter.dateRanges?.length],
  () => {
    const onlyOneEnd = (!!props.filter.dateFrom !== !!props.filter.dateTo) && !props.filter.dateRanges?.length
    if (onlyOneEnd) {
      customMode.value = true
      customFrom.value = props.filter.dateFrom ?? ''
      customTo.value = props.filter.dateTo ?? ''
    } else if (props.filter.dateFrom && props.filter.dateTo && !props.filter.dateRanges?.length) {
      customFrom.value = props.filter.dateFrom
      customTo.value = props.filter.dateTo
    }
  },
  { immediate: true },
)

const activeRanges = computed<DateRange[]>(() => getFilterDateRanges(props.filter))
const hasAnyDate = computed(() => !!(props.filter.dateFrom || props.filter.dateTo || props.filter.dateRanges?.length))

const dayMap = computed(() => {
  const m = new Map<string, DayFacet>()
  for (const d of props.dates) m.set(d.day, d)
  return m
})

const maxCount = computed(() => {
  let mx = 0
  for (const d of props.dates) if (d.count > mx) mx = d.count
  return mx
})

function levelOf(count: number): number {
  if (count <= 0) return 0
  const mx = maxCount.value || 1
  const r = Math.log1p(count) / Math.log1p(mx)
  if (r <= 0.25) return 1
  if (r <= 0.5) return 2
  if (r <= 0.75) return 3
  return 4
}

type Cell = { day: string; dayNum: number; count: number; topCity: string | null; level: number }
type MonthBlock = { key: string; month: number; leadBlanks: number; totalCount: number; cells: Cell[]; selectableDays: string[] }
type YearBlock = { year: number; totalCount: number; months: MonthBlock[]; selectableDays: string[] }

const years = computed<YearBlock[]>(() => {
  const byYm = new Map<string, DayFacet[]>()
  for (const d of props.dates) {
    const ym = d.day.slice(0, 7)
    let list = byYm.get(ym)
    if (!list) {
      list = []
      byYm.set(ym, list)
    }
    list.push(d)
  }
  const byYear = new Map<number, MonthBlock[]>()
  for (const [ym, list] of byYm) {
    const [yStr, mStr] = ym.split('-')
    const y = Number(yStr)
    const m = Number(mStr)
    const totalInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const firstWeekday = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7 // 周一为 0
    const cells: Cell[] = []
    const selectableDays: string[] = []
    let sum = 0
    for (let d = 1; d <= totalInMonth; d++) {
      const iso = `${yStr}-${mStr}-${String(d).padStart(2, '0')}`
      const info = dayMap.value.get(iso)
      const count = info?.count ?? 0
      sum += count
      if (count > 0) selectableDays.push(iso)
      cells.push({
        day: iso,
        dayNum: d,
        count,
        topCity: info?.topCity ?? null,
        level: levelOf(count),
      })
    }
    // 只展示该月内排除本维度后有照片（或有已选日期）的月份，避免满屏空白
    const hasSelected = cells.some((c) => isDaySelected(activeRanges.value, c.day))
    if (sum === 0 && !hasSelected && !list.some((x) => x.totalCount > 0)) continue
    let months = byYear.get(y)
    if (!months) {
      months = []
      byYear.set(y, months)
    }
    months.push({ key: ym, month: m, leadBlanks: firstWeekday, totalCount: sum, cells, selectableDays })
  }

  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, months]) => {
      months.sort((a, b) => a.month - b.month)
      return {
        year,
        months,
        totalCount: months.reduce((s, m) => s + m.totalCount, 0),
        selectableDays: months.flatMap((m) => m.selectableDays),
      }
    })
})

// 默认展开最新年份，以及含已选日期的年份
const openYears = reactive<Record<number, boolean>>({})
function isYearOpen(y: number): boolean {
  if (y in openYears) return openYears[y]
  if (years.value[0]?.year === y) return true
  return activeRanges.value.some((r) => y >= Number(r.from.slice(0, 4)) && y <= Number(r.to.slice(0, 4)))
}
function toggleYearOpen(y: number) {
  openYears[y] = !isYearOpen(y)
}

const isSelected = (day: string) => isDaySelected(activeRanges.value, day)

function isAllSelected(days: string[]): boolean {
  return days.length > 0 && days.every((d) => isSelected(d))
}

function cellTooltip(cell: Cell): string {
  const [, m, d] = cell.day.split('-').map(Number)
  if (cell.count === 0) return ui('{0} 月 {1} 日 · 0 张', m, d)
  return cell.topCity ? ui('{0} 月 {1} 日 · {2} · {3} 张', m, d, cell.topCity, cell.count) : ui('{0} 月 {1} 日 · {2} 张', m, d, cell.count)
}

function commitRanges(ranges: DateRange[]) {
  const next: PhotoFilter = { ...props.filter }
  delete next.dateFrom
  delete next.dateTo
  if (ranges.length) next.dateRanges = mergeDateRanges(ranges)
  else delete next.dateRanges
  emit('change', next)
}

function clearDate() {
  customFrom.value = ''
  customTo.value = ''
  const next: PhotoFilter = { ...props.filter }
  delete next.dateFrom
  delete next.dateTo
  delete next.dateRanges
  emit('change', next)
}

function toggleBatch(days: string[]) {
  if (!days.length) return
  commitRanges(setDaysInRanges(activeRanges.value, days, !isAllSelected(days)))
}

/** 选整年记成 1 月 1 日到 12 月 31 日，和「今年」一样，条件里只写年份 */
function toggleYear(y: { year: number; selectableDays: string[] }) {
  const days: string[] = []
  for (let day = `${y.year}-01-01`; day <= `${y.year}-12-31`; day = nextIsoDay(day)) days.push(day)
  commitRanges(setDaysInRanges(activeRanges.value, days, !isAllSelected(y.selectableDays)))
}

// ---- 单击 / Shift+点击 / 拖动刷选 ----
const anchorDay = ref<string | null>(null)
let dragging = false
let dragAdd = true
let dragStartRanges: DateRange[] = []
let dragTouched = new Set<string>()

function onCellDown(e: PointerEvent, cell: Cell) {
  if (cell.count === 0 || e.button !== 0) return
  e.preventDefault()

  if (e.shiftKey && anchorDay.value) {
    const lo = anchorDay.value < cell.day ? anchorDay.value : cell.day
    const hi = anchorDay.value < cell.day ? cell.day : anchorDay.value
    const pick = props.dates.filter((d) => d.count > 0 && d.day >= lo && d.day <= hi).map((d) => d.day)
    commitRanges(setDaysInRanges(activeRanges.value, pick, true))
    return
  }

  dragging = true
  dragAdd = !isSelected(cell.day)
  dragStartRanges = activeRanges.value.map((r) => ({ ...r }))
  dragTouched = new Set([cell.day])
  anchorDay.value = cell.day
  commitRanges(toggleDayInRanges(dragStartRanges, cell.day, dragAdd))
  window.addEventListener('pointerup', endDrag, { once: true })
}

function onCellEnter(cell: Cell) {
  if (!dragging || cell.count === 0 || dragTouched.has(cell.day)) return
  dragTouched.add(cell.day)
  commitRanges(setDaysInRanges(dragStartRanges, [...dragTouched], dragAdd))
}

function endDrag() {
  dragging = false
  dragTouched.clear()
}

onBeforeUnmount(() => {
  window.removeEventListener('pointerup', endDrag)
})

// ---- 快捷项 ----
function pickRecent(days: number) {
  customMode.value = false
  const now = new Date()
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end)
  start.setDate(end.getDate() - (days - 1))
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  commitRanges([{ from: fmt(start), to: fmt(end) }])
}

function pickThisYear() {
  customMode.value = false
  const y = new Date().getFullYear()
  commitRanges([{ from: `${y}-01-01`, to: `${y}-12-31` }])
}

function toggleCustom() {
  customMode.value = !customMode.value
  if (customMode.value) {
    if (props.filter.dateRanges?.length) {
      const merged = mergeDateRanges(props.filter.dateRanges)
      customFrom.value = merged[0].from
      customTo.value = merged[merged.length - 1].to
    } else {
      customFrom.value = props.filter.dateFrom ?? ''
      customTo.value = props.filter.dateTo ?? ''
    }
  }
}

function onCustomChange(which: 'from' | 'to', e: Event) {
  const val = (e.target as HTMLInputElement).value
  if (which === 'from') customFrom.value = val
  else customTo.value = val
  if (customFrom.value && customTo.value && customFrom.value > customTo.value) return
  const next: PhotoFilter = { ...props.filter }
  delete next.dateRanges
  if (customFrom.value) next.dateFrom = customFrom.value
  else delete next.dateFrom
  if (customTo.value) next.dateTo = customTo.value
  else delete next.dateTo
  emit('change', next)
}
</script>

<style scoped>
.dh {
  width: min(636px, calc(100vw - 48px));
  display: grid;
  gap: 12px;
  user-select: none;
}

.dh-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dh-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dh-pill {
  min-height: 30px;
  padding: 0 11px;
  font-size: 13px;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
  border: none;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.dh-pill:hover {
  background: color-mix(in srgb, var(--p-text) 10%, transparent);
}

.dh-pill.active {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
}

.dh-pill:focus-visible,
.dh-clear:focus-visible,
.dh-fold:focus-visible,
.dh-year-pick:focus-visible,
.dh-month-name:focus-visible,
.dh-cell:focus-visible,
.dh-input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.dh-clear {
  min-height: 30px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.dh-clear:hover {
  color: var(--p-text);
}

.dh-custom {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 6px 0 4px;
}

.dh-date-field {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.dh-sub {
  font-size: 13px;
  color: var(--p-muted);
}

.dh-input {
  box-sizing: border-box;
  height: 34px;
  padding: 0 10px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 8px;
}

html.dark .dh-input {
  color-scheme: dark;
}

.dh-err {
  width: 100%;
  margin: 0;
  font-size: 12px;
  color: #b4472c;
}

html.dark .dh-err {
  color: #e48a6c;
}

.dh-scroll {
  max-height: 280px;
  overflow-x: hidden;
  overflow-y: auto;
  display: grid;
  gap: 18px;
  padding-right: 6px;
  overscroll-behavior: contain;
}

.dh-empty {
  margin: 12px 0;
  font-size: 13px;
  color: var(--p-muted);
}

.dh-year {
  display: grid;
  gap: 8px;
}

.dh-year-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dh-fold {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  font-size: 15px;
  font-weight: 600;
  color: var(--p-text);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.dh-fold svg {
  transition: transform 0.16s ease;
}

.dh-fold svg.open {
  transform: rotate(90deg);
}

.dh-year-num {
  font-variant-numeric: tabular-nums;
}

.dh-year-pick {
  padding: 2px 8px;
  font-size: 12px;
  color: var(--p-muted);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
  border: none;
  border-radius: 999px;
  cursor: pointer;
}

.dh-year-pick.all {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
}

.dh-year-pick:disabled {
  opacity: 0.4;
  cursor: default;
}

.dh-year-count {
  margin-left: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.dh-months {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px 22px;
}

@media (max-width: 560px) {
  .dh-months {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.dh-month {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.dh-month-name {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 5px;
  cursor: pointer;
}

.dh-month-name:hover:not(:disabled) {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.dh-month-name.all {
  color: var(--sg-accent);
}

.dh-month-name:disabled {
  opacity: 0.4;
  cursor: default;
}

.dh-month-n {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.dh-weekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 3px;
  font-size: 10px;
  color: color-mix(in srgb, var(--p-muted) 78%, transparent);
  text-align: center;
}

.dh-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 3px;
}

.dh-blank {
  min-width: 0;
  aspect-ratio: 1;
}

.dh-cell {
  position: relative;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  aspect-ratio: 1;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 4%, transparent);
  border: none;
  border-radius: 4px;
  cursor: pointer;
  overflow: hidden;
  transition: transform 0.1s, background-color 0.12s;
}

.dh-cell.zero {
  color: color-mix(in srgb, var(--p-muted) 45%, transparent);
  background: transparent;
  cursor: default;
}

.dh-cell.lvl-1,
.dh-legend i.lvl-1 {
  background: color-mix(in srgb, var(--sg-accent) 12%, transparent);
}

.dh-cell.lvl-2,
.dh-legend i.lvl-2 {
  background: color-mix(in srgb, var(--sg-accent) 24%, transparent);
}

.dh-cell.lvl-3,
.dh-legend i.lvl-3 {
  background: color-mix(in srgb, var(--sg-accent) 38%, transparent);
}

.dh-cell.lvl-4,
.dh-legend i.lvl-4 {
  background: color-mix(in srgb, var(--sg-accent) 52%, transparent);
}

/* 选中态：实心强调色 + 反白字，与“照片多（半透明同色）”一眼分开 */
.dh-cell.sel {
  background: color-mix(in srgb, var(--sg-accent) 78%, #1a1610);
  color: #fffaf0;
  box-shadow: 0 1px 3px color-mix(in srgb, var(--sg-accent) 45%, transparent);
}

html.dark .dh-cell.sel {
  background: var(--sg-accent);
  color: #1a1610;
}

.dh-cell:hover:not(:disabled) {
  transform: scale(1.08);
  z-index: 1;
}

.dh-d {
  line-height: 1;
}

.dh-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dh-tip {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

.dh-legend {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--p-muted);
}

.dh-legend i {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

html[data-motion='low'] .dh-pill,
html[data-motion='low'] .dh-fold svg,
html[data-motion='low'] .dh-cell {
  transition: none;
}
</style>
