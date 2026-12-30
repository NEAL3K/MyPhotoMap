<template>
  <div v-if="now" ref="root" class="when">
    <button ref="btn" type="button" class="when-btn" aria-haspopup="dialog" :aria-expanded="open" :aria-label="ui('跳到某一天，现在是{0}', now.text)" @click="toggle">
      <span class="y">{{ yearText(now.year) }}</span>
      <span v-if="now.date" class="d">{{ now.date }}</span>
      <span v-if="now.place" class="c" v-tooltip.bottom.overflow="now.place">· {{ now.place }}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
    </button>
    <span class="n">{{ countText(now.count) }}</span>
    <!-- 这一天单独起行、写在顶部栏时，列表里没有它的标签，在这里全选 -->
    <button v-if="selectMode && now.day" type="button" class="pick-day" :aria-pressed="picked === 'some' ? 'mixed' : picked === 'all'"
      :aria-label="pickLabel" v-tooltip.bottom="ui(picked === 'all' ? '取消全选' : '全选')" @click="emit('select-day', now.day)">
      <SelectionMark class="mark" :selected="picked === 'all'" :partial="picked === 'some'" />
    </button>

    <div v-if="open && shown" class="panel" role="dialog" :aria-label="ui('跳到某一天')">
      <div class="years" role="group" :aria-label="ui('年份')">
        <button v-for="y in groups" :key="y.year" type="button" :aria-pressed="y === shown" @click="pickYear(y)">{{ yearText(y.year) }}</button>
        <span class="n all">{{ ui('全部 {0} 张', total) }}</span>
        <button type="button" class="fold" @click="fold">{{ ui(isCollapsed(`year-${shown.year}`) ? '展开 {0}' : '折叠 {0}', yearText(shown.year)) }}</button>
      </div>
      <template v-if="shown.year !== UNKNOWN_YEAR">
        <PhotoHeatmap :key="shown.year" :year="shown" :now="position.day.value" @pick="pick" />
        <div class="stats">
          <YearStats :year="shown" dated />
          <span class="legend" aria-hidden="true">{{ ui('少') }}<i v-for="n in 5" :key="n"></i>{{ ui('多') }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 顶部栏左边的日期：正在看的年、月、日，地点和当天张数，随滚动变化。
 * 点它展开面板，按年份、月份或某一天跳过去。放不下时画廊页把它挪到顶部栏下面那一行。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { matches } from '../../composables/shortcuts'
import { dayNumber, isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'
import { UNKNOWN_YEAR, type DayGroup, type YearGroup } from '../../utils/groupPhotosByDate'
import PhotoHeatmap from './PhotoHeatmap.vue'
import SelectionMark from './SelectionMark.vue'
import YearStats from './YearStats.vue'
import type { ReadingPosition } from './useReadingPosition'

const props = defineProps<{
  // 传整个对象而不是解开后的值：滚动时只重渲染这里
  position: ReadingPosition
  groups: YearGroup[]
  isCollapsed: (id: string) => boolean
  selectMode: boolean
  daySelectState: (day: DayGroup) => 'none' | 'some' | 'all'
}>()
const emit = defineEmits<{ jump: [date: string]; fold: [year: string]; 'select-day': [day: DayGroup] }>()

const yearText = (year: string) => (year === UNKNOWN_YEAR ? ui('未知日期') : year)
const countText = (n: number) => (isEnglish.value ? photoCountText(n) : `${n} 张`)
const total = computed(() => props.groups.reduce((n, y) => n + y.photoCount, 0))

const now = computed(() => {
  const at = props.position.reading.value
  if (!at) return null
  const year = props.groups.find((y) => (at.month ? y.months.some((m) => m.fullMonth === at.month) : y.year === at.year))
  if (!year) return null
  // 停在折叠起来的年上，或没有拍摄时间：只有年份和张数
  const month = year.year === UNKNOWN_YEAR ? undefined : year.months.find((m) => m.fullMonth === at.month)
  const day = month?.days.find((d) => d.fullDate === at.day)
  const name = !month ? '' : isEnglish.value ? monthName(month.month) : month.label
  const date = !day ? name : isEnglish.value ? `${name} ${dayNumber(day.date)}` : `${name}${dayNumber(day.date)}`
  const place = day ? dayPlaceLabel(day.photos) : ''
  return {
    year: year.year,
    day,
    date,
    place,
    count: day?.photos.length ?? month?.photoCount ?? year.photoCount,
    text: isEnglish.value ? withPlace(`${date} ${yearText(year.year)}`.trim(), place) : withPlace(date ? `${year.year}年${date}` : yearText(year.year), place),
  }
})

const picked = computed(() => (now.value?.day ? props.daySelectState(now.value.day) : 'none'))
const pickLabel = computed(() => {
  const at = now.value
  if (!at) return ''
  return isEnglish.value ? `${ui('全选')} day: ${at.text}, ${countText(at.count)}` : `全选这一天：${at.text}，${countText(at.count)}`
})

const root = ref<HTMLElement | null>(null)
const btn = ref<HTMLElement | null>(null)
const open = ref(false)
const pickedYear = ref('')
usePopoverDismiss(open, root, btn)
watch(now, (at) => { if (!at) open.value = false })
/** 面板里正在看的年份。筛选后没有这一年了就看最前面的 */
const shown = computed(() => props.groups.find((y) => y.year === pickedYear.value) ?? props.groups[0])

function toggle() {
  pickedYear.value = now.value?.year ?? ''
  open.value = !open.value
}
function close() {
  open.value = false
  btn.value?.focus({ preventScroll: true })
}
function pickYear(year: YearGroup) {
  pickedYear.value = year.year
  const day = year.months[0]?.days[0]
  if (day) emit('jump', day.fullDate)
}
function pick(date: string) {
  close()
  emit('jump', date)
}
function fold() {
  close()
  emit('fold', shown.value.year)
}

function onKey(e: KeyboardEvent) {
  if (!matches(e, 'gallery.heatmap') || e.defaultPrevented || e.repeat || e.isComposing || e.shiftKey || !now.value) return
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return
  if (!open.value && document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
  e.preventDefault()
  toggle()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<style scoped>
.when {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

button {
  display: inline-flex;
  align-items: center;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
}

.when-btn {
  gap: 10px;
  min-width: 0;
  height: 40px;
  padding: 0 10px;
  border-radius: 9px;
  font-variant-numeric: tabular-nums;
}

.when-btn:hover,
.when-btn[aria-expanded='true'] {
  background: color-mix(in srgb, var(--gray-text) 7%, transparent);
}

.y {
  color: var(--g-accent);
  font-size: 22px;
}

.d {
  font-size: 18px;
  -webkit-text-stroke: var(--heavy);
}

/* 放不下时只省略地名，日期始终看得全 */
.c {
  min-width: 0;
  max-width: 220px;
  margin-left: -6px;
  overflow: hidden;
  color: var(--gray-muted);
  font-size: 16px;
  text-overflow: ellipsis;
}

.when-btn svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--gray-muted);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s;
}

.when-btn[aria-expanded='true'] svg {
  transform: rotate(180deg);
}

.n {
  flex: none;
  color: var(--gray-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.pick-day {
  flex: none;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 9px;
}

.pick-day:hover {
  background: color-mix(in srgb, var(--gray-text) 7%, transparent);
}

.pick-day .mark {
  position: static;
}

.panel {
  position: fixed;
  top: calc(var(--bar-h) + 6px);
  left: calc(var(--nav-w) + var(--inset));
  z-index: 1;
  box-sizing: border-box;
  width: min(1240px, calc(100vw - var(--nav-w) - 24px));
  max-height: calc(100vh - var(--bar-h) - 18px);
  padding: 14px 20px;
  border: 1px solid color-mix(in srgb, var(--gray-text) 13%, transparent);
  border-radius: 14px;
  background: var(--panel-bg);
  box-shadow: 0 20px 60px rgb(0 0 0 / 28%);
  color: var(--gray-text);
  font-family: var(--font-kaiti);
  line-height: 1.4;
  animation: drop 0.13s ease-out;
}

html.dark .panel {
  box-shadow: 0 20px 60px #000000a6;
}

@keyframes drop {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

.years {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  margin: 0 -8px 10px;
}

.years button {
  height: 36px;
  padding: 0 11px;
  border-radius: 9px;
  color: var(--gray-muted);
  font-size: 18px;
}

.years button:hover {
  background: color-mix(in srgb, var(--gray-text) 7%, transparent);
  color: var(--gray-text);
}

.years button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--g-accent) 12%, transparent);
  color: var(--g-accent);
}

.years .all {
  margin-left: auto;
}

.years .fold {
  margin-left: 6px;
  font-size: 15px;
}

.stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 26px;
  margin-top: 8px;
  color: var(--gray-muted);
  font-size: 15px;
}

.legend {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: 13px;
}

.legend i {
  width: 13px;
  height: 13px;
  border-radius: 3px;
  background: var(--g-surface);
}

.legend i:nth-of-type(2) { background: color-mix(in srgb, var(--g-accent) 28%, transparent); }
.legend i:nth-of-type(3) { background: color-mix(in srgb, var(--g-accent) 50%, transparent); }
.legend i:nth-of-type(4) { background: color-mix(in srgb, var(--g-accent) 75%, transparent); }
.legend i:nth-of-type(5) { background: var(--g-accent); }

html[data-motion='low'] .when-btn svg {
  transition: none;
}

html[data-motion='low'] .panel {
  animation: none;
}

/* 这时日期在顶部栏下面那一行 */
@media (max-width: 1180px) {
  .panel {
    top: calc(var(--bar-h) + 44px);
    max-height: calc(100vh - var(--bar-h) - 56px);
    overflow-y: auto;
  }
}

@media (max-width: 800px) {
  .panel {
    top: calc(var(--bar-h) + 42px);
  }

  .y {
    font-size: 18px;
  }

  .d {
    font-size: 16px;
  }

  .c {
    max-width: 110px;
  }
}
</style>
