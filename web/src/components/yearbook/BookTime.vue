<template>
  <h2 class="yb-title">{{ first !== null ? ui('最常在 {0} 点拍照，共 {1} 天', first, max) : ui('钟点') }}</h2>
  <p v-if="notes" class="yb-note">{{ notes }}</p>
  <div class="bt" role="img" :aria-label="summary">
    <span v-for="(n, h) in days" :key="h" class="bt-hour" :class="{ on: h === first }">
      <span v-if="n" class="bt-n">{{ n }}</span>
      <span class="bt-bar" :style="{ height: `${(n / max) * 100}%` }"></span>
      <span v-if="h % 3 === 0" class="bt-h">{{ h }}</span>
    </span>
  </div>
  <BookWall :items="prints" row />
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import { ui } from '../../composables/uiText'
import { localWallTime } from '../../utils/localDay'
import { count, dayText, leader, type YearBookData } from '../../utils/yearBook'
import { VIEW } from './view'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const { byId } = inject(VIEW)!

const days = computed(() => props.book.hours.days)
const max = computed(() => Math.max(...days.value))
const first = computed(() => leader([...days.value.keys()], (h) => days.value[h]))
const summary = computed(() => days.value.flatMap((n, h) => (n ? [ui('{0} 点：{1} 天', h, n)] : [])).join(' · '))
const notes = computed(() => {
  const { sunset, hours } = props.book
  return [
    sunset.after ? ui('{0} 张可推算当地日落，其中 {1} 张拍在日落后', count(sunset.known), count(sunset.after)) : '',
    crossesMidnight.value ? ui('比较早晚时，凌晨 4 点前算前一晚') : '',
    hours.fileTime ? ui('另有 {0} 张只有文件时间，未计入', count(hours.fileTime)) : '',
  ].filter(Boolean).join(' · ')
})

function clock(id: string | null) {
  const at = id ? localWallTime(byId.value.get(id)?.dateTaken)?.toISOString() : null
  return at ? { time: at.slice(11, 16), day: dayText(at.slice(0, 10)) } : { time: '', day: '' }
}
const crossesMidnight = computed(() => {
  const { early, late } = props.book.hours
  return clock(late).time < clock(early).time
})
const prints = computed(() => {
  const { early, late } = props.book.hours
  const near = props.book.sunset.near
  const [a, b, c] = [clock(early), clock(near?.id ?? null), clock(late)]
  const list = [{ id: early, caption: [ui('最早 {0}', a.time), a.day] }]
  if (near) {
    const text = near.minutes < 0 ? ui('日落前 {0} 分钟', -near.minutes) : near.minutes > 0 ? ui('日落后 {0} 分钟', near.minutes) : ui('正值日落')
    list.push({ id: near.id, caption: [text, `${b.time} · ${b.day}`] })
  }
  if (late !== early) {
    list.push({ id: late, caption: [ui('最晚 {0}', c.time), c.day] })
  }
  return list
})
</script>

<style scoped>
.bt {
  flex: none;
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: clamp(2px, 0.5vw, 8px);
  height: clamp(100px, 24vh, 250px);
  margin-bottom: 52px;
  padding-top: 26px;
  border-bottom: 1px solid var(--g-border);
}

.bt-hour {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  min-height: 0;
}

.bt-n {
  font-size: 14px;
  line-height: 22px;
  text-align: center;
  color: var(--yb-soft);
  margin-top: -22px;
}

.bt-bar {
  flex: none;
  width: clamp(4px, 0.7vw, 12px);
  margin: 0 auto;
  background: color-mix(in oklab, var(--g-accent) 45%, transparent);
}

.on .bt-bar {
  background: var(--g-accent);
}

.bt-h {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  font-size: 16px;
  line-height: 32px;
  text-align: center;
  color: var(--yb-soft);
}

.yb-flow .bt-n {
  display: none;
}
</style>
