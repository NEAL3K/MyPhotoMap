<template>
  <h2 class="yb-title">{{ picked === first ? ui('{0}拍得最多', monthText(picked.month)) : monthText(picked.month) }}</h2>
  <p class="yb-note">{{ detail }}</p>
  <BookWall :key="picked.month" :items="prints" :list="() => photosOf(picked.month)" some middle />

  <!-- 张数看上面的细柱（真实比例），照片在下面对齐成一排。窄屏分两行，只留细柱 -->
  <div class="bm" role="group" :aria-label="ui('月份')">
    <button v-for="m in book.months" :key="m.month" type="button" class="bm-col" :class="{ on: m === picked }"
      :disabled="!m.photos" :aria-pressed="m === picked" :aria-label="ui('{0}：{1} 张', monthText(m.month), count(m.photos))" @click="selectMonth(m.month)">
      <span class="bm-chart">
        <span class="bm-n">{{ count(m.photos) }}</span>
        <span class="bm-bar" :style="{ height: `${(m.photos / busiest.photos) * 100}%` }"></span>
      </span>
      <span v-if="!flow" class="bm-pic"><BookImage v-if="byId.get(m.picks[0])" :photo="byId.get(m.picks[0])!" /></span>
      <span class="bm-m">{{ monthText(m.month) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { photoCountText, ui } from '../../composables/uiText'
import { photoDayKey } from '../../utils/localDay'
import { count, leader, monthText, type YearBookData } from '../../utils/yearBook'
import { VIEW } from './view'
import BookImage from './BookImage.vue'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const { flow, byId, yearPhotos, calendarMonth } = inject(VIEW)!

const busiest = computed(() => props.book.months.reduce((a, b) => (b.photos > a.photos ? b : a)))
const first = computed(() => leader(props.book.months, (m) => m.photos))
const month = ref(busiest.value.month)
function selectMonth(n: number) {
  month.value = n
  calendarMonth.value = { month: n }
}
const picked = computed(() => {
  const m = props.book.months[month.value - 1]
  return m.photos ? m : busiest.value
})
const detail = computed(() => {
  const m = picked.value
  return [
    photoCountText(m.photos),
    m.finals ? ui('成片 {0}', count(m.finals)) : '',
    ui('拍摄 {0} 天', m.days),
  ].filter(Boolean).join(' · ')
})

const photosOf = (n: number) => yearPhotos.value.filter((p) => Number(photoDayKey(p)?.slice(5, 7)) === n)
// 窄屏只放一张大的
const prints = computed(() => picked.value.picks.slice(0, flow.value ? 1 : undefined).map((id) => ({ id })))
</script>

<style scoped>
.bm {
  --range: clamp(44px, 12vh, 130px);
  flex: none;
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: clamp(6px, 0.8vw, 14px);
  margin-top: 14px;
}

.bm-col {
  display: block;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: center;
  cursor: pointer;
}

.bm-col:disabled {
  color: var(--yb-soft);
  cursor: default;
}

.bm-col:disabled .bm-bar {
  display: none;
}

.bm-col:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

/* 上面留出数字的高度，柱子按剩下的高度算比例 */
.bm-chart {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  height: calc(var(--range) + 26px);
  padding-top: 26px;
}

.bm-n {
  margin-top: -26px;
  font-size: 16px;
  line-height: 26px;
}

.bm-bar {
  flex: none;
  width: clamp(7px, 1.1vw, 18px);
  min-height: 1px;
  background: color-mix(in oklab, var(--g-accent) 45%, transparent);
  transition: background-color 0.2s;
}

.bm-col:hover:not(:disabled) .bm-bar,
.bm-col.on .bm-bar {
  background: var(--g-accent);
}

.bm-pic {
  display: block;
  aspect-ratio: 4 / 3;
  margin-top: 6px;
}

.bm-col:disabled .bm-pic {
  box-shadow: inset 0 0 0 1px var(--g-border);
}

.bm-col.on .bm-pic {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.bm-m {
  display: block;
  font-size: 16px;
  line-height: 32px;
}

.bm-col.on .bm-n,
.bm-col.on .bm-m {
  color: var(--g-accent);
}

/* 窄屏：月份在上、照片在下，换月时按钮不动 */
.yb-flow .bm {
  --range: 48px;
  order: 1;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px 0;
  margin: 0 0 20px;
}

.yb-flow .yb-note,
.yb-flow .bw {
  order: 2;
}
</style>
