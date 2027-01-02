<template>
  <!-- 拍摄热力图：一年里每天一格，拍得越多越显眼，超过 500 张的会呼吸。点某一天或月份名跳过去 -->
  <div ref="root" class="heat-box heat-cells" :class="{ entering, resting: covered || !onScreen }">
    <div ref="scroller" class="heat-scroll" @scroll.passive="tip = null">
      <svg class="heat" :viewBox="`0 0 ${grid.width} 115`" role="group" :aria-label="ui('{0} 年拍摄热力图', year.year)"
        @click="onClick" @mouseover="onHover" @mouseleave="tip = null">
        <template v-if="!deferred">
          <text v-for="(name, i) in rowNames" :key="i" x="2" :y="25 + i * 28">{{ name }}</text>
          <text v-for="m in grid.months" :key="m.name" :x="m.x" y="9" :class="{ go: m.day }" :data-day="m.day"
            :role="m.day ? 'button' : undefined" :tabindex="m.day ? 0 : undefined" @keydown.enter="m.day && emit('pick', m.day)">{{ m.name }}</text>
          <template v-for="c in grid.cells" :key="c.day">
            <rect class="heat-cell" :class="`l${heatLevel(c.count)}`" :x="c.x" :y="c.y" width="11" height="11" rx="2.5"
              :data-day="c.count ? c.day : undefined" :data-count="c.count || undefined" />
            <rect v-if="c.breath" class="heat-glow" :style="{ '--s': `${c.breath}s`, '--i': c.row }" :x="c.x" :y="c.y" width="11" height="11" rx="2.5" />
          </template>
          <!-- 原格留在原位接收点击和悬停。只有年度画册入场时才叠加色块。 -->
          <g v-if="entering" class="drops" pointer-events="none">
            <g v-for="group in drops" :key="group.cells[0].day" :style="{ '--fall': group.delay + 'ms' }">
              <rect v-for="c in group.cells" :key="c.day" class="heat-cell" :class="`l${heatLevel(c.count)}`"
                :x="c.x" :y="c.y" width="11" height="11" rx="2.5" />
            </g>
          </g>
          <!-- 单独画在最上面，不跟着格子一起变淡 -->
          <rect v-if="nowCell" class="now" :x="nowCell.x" :y="nowCell.y" width="11" height="11" rx="2.5" />
        </template>
      </svg>
    </div>
    <div v-if="tip" class="tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">{{ tip.text }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { dayText } from '../../utils/yearBook'
import './heatCells.css'
import { breathSeconds, heatLevel } from './heatLevels'
import { calendarDay } from './timeline'
import { useOnScreen } from './useOnScreen'

const props = defineProps<{
  year: YearGroup
  deferred?: boolean
  entering?: boolean
  /** 正在看的那一天，描白边 */
  now?: string | null
  /** 被别的窗口整个盖住了，停下呼吸 */
  covered?: boolean
}>()
const emit = defineEmits<{ pick: [date: string] }>()

const STEP = 14
const LEFT = 20
const TOP = 16

const rowNames = computed(() => isEnglish.value ? ['M', 'W', 'F'] : ['一', '三', '五'])

const pad = (n: number) => String(n).padStart(2, '0')
const grid = computed(() => {
  const year = Number(props.year.year)
  const counts = new Map(props.year.months.flatMap((m) => m.days.map((d) => [d.fullDate, d.photos.length])))
  const cells: { day: string; x: number; y: number; row: number; count: number; breath?: number }[] = []
  const months: { name: string; x: number; day?: string }[] = []
  // 1970-01-01 是星期四，周一算第 0 行
  let at = (calendarDay(`${year}-01-01`) + 3) % 7
  if (at < 0) at += 7
  for (let m = 1; m <= 12; m++) {
    const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
    const month = `${year}-${pad(m)}`
    months.push({
      name: isEnglish.value ? monthName(String(m)) : `${m}月`,
      x: LEFT + Math.floor(at / 7) * STEP,
      day: props.year.months.find((g) => g.fullMonth === month)?.days[0]?.fullDate,
    })
    for (let d = 1; d <= last; d++, at++) {
      const day = `${month}-${pad(d)}`
      const count = counts.get(day) ?? 0
      const row = at % 7
      cells.push({ day, x: LEFT + Math.floor(at / 7) * STEP, y: TOP + row * STEP, row, count, breath: breathSeconds(count) })
    }
  }
  return { cells, months, width: Math.max(762, cells[cells.length - 1].x + 11) }
})

// 密集年份按周合并，避免四年同时启动上千个动画。
const drops = computed(() => {
  const active = grid.value.cells.filter(c => c.count)
  const weekly = active.length > 200
  const groups: { delay: number; cells: typeof active }[] = []
  for (const cell of active) {
    const last = groups[groups.length - 1]
    if (weekly && last?.cells[0].x === cell.x) last.cells.push(cell)
    else groups.push({ delay: (cell.x - LEFT) / STEP * 8 + (weekly ? 0 : cell.row * 7), cells: [cell] })
  }
  return groups
})

const nowCell = computed(() => grid.value.cells.find((c) => c.day === props.now))

function onClick(e: MouseEvent) {
  const day = (e.target as SVGElement).dataset.day
  if (day) emit('pick', day)
}

const root = ref<HTMLElement | null>(null)
const onScreen = useOnScreen(root)
const scroller = ref<HTMLElement | null>(null)
const tip = ref<{ x: number; y: number; text: string } | null>(null)
function onHover(e: MouseEvent) {
  const el = e.target as SVGElement
  const { day, count } = el.dataset
  if (!day || !count || !root.value) {
    tip.value = null
    return
  }
  const cell = el.getBoundingClientRect()
  const box = root.value.getBoundingClientRect()
  // 靠边的格子，提示不伸出窗口
  const x = Math.min(window.innerWidth - 80, Math.max(80, cell.left + cell.width / 2))
  tip.value = { x: x - box.left, y: cell.top - box.top, text: `${dayText(day)} · ${isEnglish.value ? photoCountText(Number(count)) : `${count} 张`}` }
}

// 窄窗口里放不下一整年：先露出正在看的那一天，没有就露出最近有照片的那一天
watch([scroller, () => props.deferred], ([, deferred]) => {
  if (deferred) return
  const el = scroller.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  const cell = nowCell.value ?? [...grid.value.cells].reverse().find((c) => c.count)
  if (cell) el.scrollLeft = ((cell.x + 11 + STEP) / grid.value.width) * el.scrollWidth - el.clientWidth
}, { flush: 'post' })
</script>

<style scoped>
.heat-box {
  position: relative;
  min-width: 0;
  user-select: none;
}

/* 只左右滚动，横向滑到头不触发浏览器的后退 */
.heat-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  margin: 0 -4px;
  padding: 0 4px 4px;
}

.heat {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.heat text {
  fill: var(--g-text-muted);
  font-size: var(--heat-font, 11px);
}

.heat text.go {
  cursor: pointer;
}

.heat text.go:hover {
  fill: var(--g-text);
}

.heat text:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
}

html:not([data-motion='low']) .entering .heat > rect[data-day] {
  fill: var(--g-surface);
}

.drops,
html:not([data-motion='low']) .entering .heat-glow {
  display: none;
}

html:not([data-motion='low']) .playing .drops {
  display: inline;
}

.playing .drops > g {
  animation: fall calc(280ms * var(--speed)) var(--close)
    calc(var(--delay) + (60ms + var(--fall)) * var(--speed)) backwards;
}

@keyframes fall {
  from { opacity: 0; transform: translateY(-18px); }
}

.heat rect[data-day] {
  cursor: pointer;
}

.heat rect[data-day]:hover {
  stroke: var(--heat-ring);
  stroke-width: 1.4;
}

.heat .now {
  fill: none;
  pointer-events: none;
  stroke: var(--heat-ring);
  stroke-width: 1.6;
}

.heat-box {
  --heat-ring: #303030;
}

html.dark .heat-box {
  --heat-ring: #fff;
}

.tip {
  position: absolute;
  z-index: 5;
  transform: translate(-50%, calc(-100% - 12px));
  padding: 6px 11px;
  border: 1px solid var(--g-border);
  border-radius: 8px;
  background: var(--g-panel-solid);
  color: var(--g-text);
  font-size: 15px;
  white-space: nowrap;
  pointer-events: none;
}

html.dark .tip {
  border-color: #ffffff2e;
  background: #0e0e0e;
}

@media (max-width: 800px) {
  .heat {
    width: 760px;
  }
}
</style>
