<template>
  <!-- 拍摄热力图：一年里每天一格，颜色越深拍得越多。点某一天或月份名跳过去 -->
  <div ref="root" class="heat-box">
    <div ref="scroller" class="heat-scroll" @scroll.passive="tip = null">
      <svg class="heat" :viewBox="`0 0 ${grid.width} 115`" role="group" :aria-label="ui('{0} 年拍摄热力图', year.year)"
        @click="onClick" @mouseover="onHover" @mouseleave="tip = null">
        <text v-for="(name, i) in rowNames" :key="i" x="2" :y="25 + i * 28">{{ name }}</text>
        <text v-for="m in grid.months" :key="m.name" :x="m.x" y="9" :class="{ go: m.day }" :data-day="m.day"
          :role="m.day ? 'button' : undefined" :tabindex="m.day ? 0 : undefined" @keydown.enter="m.day && emit('pick', m.day)">{{ m.name }}</text>
        <rect v-for="c in grid.cells" :key="c.day" :x="c.x" :y="c.y" width="11" height="11" rx="2.5"
          :class="[c.count ? `l${levelOf(c.count)}` : undefined, { now: c.day === now }]" :data-day="c.count ? c.day : undefined" :data-count="c.count || undefined" />
      </svg>
    </div>
    <div v-if="tip" class="tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">{{ tip.text }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { dayText } from '../../utils/yearBook'
import { calendarDay } from './timeline'

const props = defineProps<{
  year: YearGroup
  /** 正在看的那一天，描白边 */
  now?: string | null
}>()
const emit = defineEmits<{ pick: [date: string] }>()

const STEP = 14
const LEFT = 20
const TOP = 16

const rowNames = computed(() => isEnglish.value ? ['M', 'W', 'F'] : ['一', '三', '五'])

/** 颜色分四档：1 张、2 到 3 张、4 张以上，0 张是底色。按张数定，各年之间可以直接比 */
const levelOf = (count: number) => (count > 3 ? 4 : count > 1 ? 3 : 1)

const pad = (n: number) => String(n).padStart(2, '0')
const grid = computed(() => {
  const year = Number(props.year.year)
  const counts = new Map(props.year.months.flatMap((m) => m.days.map((d) => [d.fullDate, d.photos.length])))
  const cells: { day: string; x: number; y: number; count: number }[] = []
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
      cells.push({ day, x: LEFT + Math.floor(at / 7) * STEP, y: TOP + (at % 7) * STEP, count: counts.get(day) ?? 0 })
    }
  }
  return { cells, months, width: Math.max(762, cells[cells.length - 1].x + 11) }
})

function onClick(e: MouseEvent) {
  const day = (e.target as SVGElement).dataset.day
  if (day) emit('pick', day)
}

const root = ref<HTMLElement | null>(null)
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
onMounted(() => {
  const el = scroller.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  const cells = grid.value.cells
  const cell = cells.find((c) => c.day === props.now) ?? [...cells].reverse().find((c) => c.count)
  if (cell) el.scrollLeft = ((cell.x + 11 + STEP) / grid.value.width) * el.scrollWidth - el.clientWidth
})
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

.heat rect {
  fill: var(--g-surface);
}

.heat .l1 { fill: color-mix(in srgb, var(--g-accent) 28%, transparent); }
.heat .l3 { fill: color-mix(in srgb, var(--g-accent) 75%, transparent); }
.heat .l4 { fill: var(--g-accent); }

.heat rect[data-day] {
  cursor: pointer;
}

.heat rect[data-day]:hover {
  stroke: var(--heat-ring);
  stroke-width: 1.4;
}

.heat .now {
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
