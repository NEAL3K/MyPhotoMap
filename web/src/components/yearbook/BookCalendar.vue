<template>
  <h2 class="yb-title">{{ ui('{0} 天拍过照片', count(book.days)) }}</h2>
  <div class="bc">
    <div class="bc-left">
      <div class="bc-months" role="group" :aria-label="ui('月份')">
        <button v-for="m in book.months" :key="m.month" type="button" class="yb-chip" :disabled="!m.photos" :aria-pressed="m.month === month"
          @click="goMonth(m.month)">{{ monthText(m.month) }}</button>
      </div>
      <div class="bc-week" aria-hidden="true"><span v-for="(w, i) in weekdays" :key="i">{{ w }}</span></div>
      <!-- 固定六行，换月时下面的内容不动 -->
      <div ref="gridEl" class="bc-grid" @keydown="onKey">
        <template v-for="(c, i) in cells" :key="i">
          <button v-if="c?.info" type="button" class="bc-day" :class="{ on: c.info.day === day }" :data-day="c.info.day"
            :tabindex="c.info.day === day ? 0 : -1" :aria-pressed="c.info.day === day"
            :aria-label="ui('{0}：{1} 张', dayText(c.info.day), count(c.info.photos))" @click="day = c.info.day">
            <BookImage v-if="byId.get(c.info.picks[0])" :photo="byId.get(c.info.picks[0])!" />
            <span class="bc-num">{{ c.date }}</span>
          </button>
          <span v-else class="bc-day empty"><span v-if="c" class="bc-num">{{ c.date }}</span></span>
        </template>
      </div>
      <button v-if="book.peakOnce" type="button" class="yb-note bc-once" @click="day = book.peakOnce.days[0]">
        {{ peakText[0] }}<span>{{ dayText(book.peakOnce.days[0]) }}</span>{{ peakText[1] }}
      </button>
    </div>

    <div class="bc-right" aria-live="polite">
      <h3 class="bc-date">{{ dayText(picked.day) }}<span v-if="book.peak.days.includes(picked.day)" class="bc-peak">{{ ui(book.peak.days.length > 1 ? '并列最多' : '全年最多') }}</span></h3>
      <p class="yb-note">{{ detail }}</p>
      <p v-tooltip.overflow="picked.places.join(' · ')" class="yb-note bc-places">{{ picked.places.join(' · ') }}</p>
      <BookWall :key="picked.day" :items="picked.picks.map((id) => ({ id }))" :list="dayPhotos" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { isEnglish, photoCountText, ui } from '../../composables/uiText'
import { photoDayKey } from '../../utils/localDay'
import { count, dayText, monthText, type YearBookData } from '../../utils/yearBook'
import { VIEW } from './view'
import BookImage from './BookImage.vue'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const { byId, yearPhotos, calendarMonth } = inject(VIEW)!

const byDay = computed(() => new Map(props.book.calendar.map((d) => [d.day, d])))
const day = ref(props.book.peak.days[0])
const picked = computed(() => byDay.value.get(day.value) ?? byDay.value.get(props.book.peak.days[0])!)
const month = computed(() => Number(picked.value.day.slice(5, 7)))

const detail = computed(() => {
  const d = picked.value
  return [
    photoCountText(d.photos),
    d.once < d.photos ? ui('合并连拍后 {0} 张', count(d.once)) : '',
    d.finals ? ui('成片 {0}', count(d.finals)) : '',
    d.from && d.to && d.from !== d.to ? `${d.from}–${d.to}` : (d.from ?? ''),
  ].filter(Boolean).join(' · ')
})

// 只突出可跳转的日期，保留两种语言各自的语序。
const peakText = computed(() => {
  const peak = props.book.peakOnce
  if (!peak) return []
  const text = peak.days.length > 1
    ? ui('每组连拍只算一张时，{0}等 {1} 天并列最多（{2} 张）', '|', peak.days.length, count(peak.photos))
    : ui('每组连拍只算一张时，最多的是{0}（{1} 张）', '|', count(peak.photos))
  return text.split('|')
})

const weekdays = computed(() => [...(isEnglish.value ? 'MTWTFSS' : '一二三四五六日')])
const cells = computed(() => {
  const { year } = props.book
  const first = (new Date(Date.UTC(year, month.value - 1, 1)).getUTCDay() + 6) % 7 // 周一为 0
  const length = new Date(Date.UTC(year, month.value, 0)).getUTCDate()
  const prefix = props.book.firstDay.slice(0, 5) + String(month.value).padStart(2, '0')
  return Array.from({ length: 42 }, (_, i) => {
    const date = i - first + 1
    return date < 1 || date > length ? null : { date, info: byDay.value.get(`${prefix}-${String(date).padStart(2, '0')}`) }
  })
})

const dayPhotos = () => yearPhotos.value.filter((p) => photoDayKey(p) === picked.value.day)

/** 换月时停在那个月拍得最多的一天 */
function goMonth(m: number) {
  if (m === month.value) return
  day.value = props.book.calendar.filter((d) => Number(d.day.slice(5, 7)) === m).reduce((a, b) => (b.photos > a.photos ? b : a)).day
}

watch(calendarMonth, (choice) => {
  if (choice) goMonth(choice.month)
})

// 焦点在日历里时，左右键到前后一个有照片的日子，上下键到上下最近一周的同一星期
const gridEl = ref<HTMLElement | null>(null)
function onKey(e: KeyboardEvent) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
  if (!step || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
  e.preventDefault()
  const list = props.book.calendar
  const at = list.findIndex((d) => d.day === picked.value.day)
  const now = Date.parse(picked.value.day)
  const next = Math.abs(step) === 1
    ? list[at + step]
    : (step < 0 ? list.slice(0, at).reverse() : list.slice(at + 1)).find((d) => (Date.parse(d.day) - now) % (7 * 86_400_000) === 0)
  if (!next) return
  day.value = next.day
  void nextTick(() => gridEl.value?.querySelector<HTMLElement>(`[data-day="${next.day}"]`)?.focus({ preventScroll: true }))
}
</script>

<style scoped>
.bc {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 11fr) minmax(0, 10fr);
  gap: clamp(28px, 4vw, 72px);
}

.bc-left,
.bc-right {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.bc-months {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
}

.bc-months button {
  padding: 0;
}

.bc-week {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin-top: 14px;
  font-size: 15px;
  line-height: 30px;
  text-align: center;
  color: var(--yb-soft);
}

.bc-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template: repeat(6, minmax(0, 1fr)) / repeat(7, minmax(0, 1fr));
  gap: 6px;
}

.bc-day {
  position: relative;
  display: block;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.bc-day.empty {
  cursor: default;
}

.bc-day.empty:has(.bc-num) {
  box-shadow: inset 0 0 0 1px var(--g-border);
}

/* 日期垫在左下角的暗角上，亮底的照片也看得清 */
.bc-num {
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 14px 18px 3px 7px;
  background: radial-gradient(ellipse at 0 100%, rgba(0, 0, 0, 0.72), rgba(0, 0, 0, 0.4) 45%, transparent 71%);
  font-size: 16px;
  font-weight: 600;
  line-height: 22px;
  color: #fff;
}

.empty .bc-num {
  background: none;
  font-weight: 400;
  color: var(--yb-soft);
}

.bc-day.on {
  outline: 3px solid var(--g-accent);
  outline-offset: 1px;
}

.bc-day:focus-visible,
.bc-once:focus-visible {
  outline: 2px solid var(--g-text);
  outline-offset: 2px;
}

.bc-once {
  align-self: flex-start;
  min-height: 32px;
  margin-top: 10px;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

.bc-once span {
  text-decoration: underline;
  color: var(--g-accent);
  text-decoration-color: color-mix(in oklab, var(--g-accent) 55%, transparent);
  text-underline-offset: 4px;
}

.bc-date {
  margin: 0;
  font-size: clamp(26px, 2.4vw, 36px);
  font-weight: 500;
  line-height: 36px;
}

.bc-peak {
  margin-left: 14px;
  font-size: 17px;
  color: var(--g-accent);
}

/* 没有地名也留一行，换日子时照片不上下跳 */
.bc-places {
  min-height: 26px;
  margin-bottom: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.yb-flow .bc {
  display: block;
}

.yb-flow .bc-months {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}

.yb-flow .bc-grid {
  flex: none;
  gap: 4px;
  grid-template-rows: repeat(6, 13vw);
}

.yb-flow .bc-right {
  margin-top: 20px;
}
</style>
