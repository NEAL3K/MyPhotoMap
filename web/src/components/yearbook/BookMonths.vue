<template>
  <h2 class="yb-title">{{ first ? ui('{0}拍得最多', monthText(first.month)) : ui('月份') }}</h2>
  <template v-if="!flow">
    <p class="yb-note">{{ detail }}</p>
    <BookWall :key="picked.month" :items="picked.picks.map((id) => ({ id }))" :list="() => photosOf(picked.month)" some />
  </template>

  <!-- 每个月一张同样大小的照片，照片停的高度（窄屏是横条的长度）按张数的真实比例：多少看位置，照片不用压扁 -->
  <div class="bm" :class="{ rows: flow }">
    <button v-for="m in book.months" :key="m.month" type="button" class="bm-col" :class="{ on: !flow && m === picked }"
      :style="{ '--share': m.photos / busiest.photos }" :disabled="!m.photos" :aria-pressed="flow ? undefined : m === picked"
      :aria-label="ui('{0}：{1} 张', monthText(m.month), count(m.photos))" @click="choose(m, $event)">
      <span class="bm-n">{{ count(m.photos) }}</span>
      <span class="bm-pic"><BookImage v-if="byId.get(m.picks[0])" :photo="byId.get(m.picks[0])!" /></span>
      <span class="bm-bar"></span>
      <span class="bm-m">{{ monthText(m.month) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { photoDayKey } from '../../utils/localDay'
import { count, leader, monthText, type YearBookData } from '../../utils/yearBook'
import { VIEW } from './view'
import BookImage from './BookImage.vue'
import BookWall from './BookWall.vue'

type Month = YearBookData['months'][number]
const props = defineProps<{ book: YearBookData }>()
const { flow, byId, yearPhotos, open } = inject(VIEW)!

const busiest = computed(() => props.book.months.reduce((a, b) => (b.photos > a.photos ? b : a)))
const first = computed(() => leader(props.book.months, (m) => m.photos))
const month = ref(busiest.value.month)
const picked = computed(() => {
  const m = props.book.months[month.value - 1]
  return m.photos ? m : busiest.value
})
const detail = computed(() => {
  const m = picked.value
  return [
    ui('{0}：{1} 张', monthText(m.month), count(m.photos)),
    m.finals ? ui('成片 {0}', count(m.finals)) : '',
    ui('拍摄 {0} 天', m.days),
  ].filter(Boolean).join(' · ')
})

const photosOf = (n: number) => yearPhotos.value.filter((p) => Number(photoDayKey(p)?.slice(5, 7)) === n)

function choose(m: Month, e: MouseEvent) {
  // 窄屏一屏放不下大图和十二个月，点月份直接看照片
  if (flow.value) {
    if (m.picks[0]) open(m.picks[0], photosOf(m.month), e.currentTarget as HTMLElement)
  } else month.value = m.month
}
</script>

<style scoped>
.bm {
  --pic: min(6.4vw, 10.5vh);
  --range: clamp(48px, 15vh, 150px);
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 0 clamp(4px, 0.8vw, 14px);
  margin-top: 14px;
  flex: none;
}

.bm-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  height: calc(var(--pic) + var(--range) + 58px);
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.bm-col:disabled {
  color: var(--yb-soft);
  cursor: default;
}

.bm-col:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.bm-n {
  font-size: 15px;
  line-height: 26px;
  font-variant-numeric: tabular-nums;
}

.bm-pic {
  width: var(--pic);
  height: var(--pic);
  flex: none;
}

.bm-col:disabled .bm-pic {
  display: none;
}

.bm-bar {
  width: var(--pic);
  height: calc(var(--share) * var(--range));
  flex: none;
  background: color-mix(in oklab, var(--g-month) 42%, transparent);
  transition: background-color 0.2s ease;
}

.bm-col:hover:not(:disabled) .bm-bar {
  background: color-mix(in oklab, var(--g-month) 70%, transparent);
}

.bm-col.on .bm-bar {
  background: var(--g-month);
}

html.dark .bm-col.on .bm-bar {
  background: color-mix(in oklab, var(--g-month) 72%, var(--g-bg));
}

.bm-m {
  width: 100%;
  border-top: 1px solid var(--g-border);
  font-size: 16px;
  line-height: 32px;
  text-align: center;
}

.bm-col.on .bm-m {
  color: var(--g-accent);
}

/* 窄屏：一月一行 */
.bm.rows {
  --pic: 68px;
  display: block;
}

.rows .bm-col {
  display: grid;
  grid-template-columns: 3em var(--pic) minmax(0, 1fr) 3.6em;
  align-items: center;
  gap: 12px;
  width: 100%;
  height: calc(var(--pic) + 8px);
}

.rows .bm-col:disabled {
  height: 36px;
}

.rows .bm-m {
  order: -1;
  border: 0;
  text-align: left;
}

.rows .bm-pic {
  order: 0;
}

.rows .bm-bar {
  order: 1;
  grid-column: 3;
  width: calc(var(--share) * 100%);
  height: 16px;
}

.rows .bm-n {
  order: 2;
  grid-column: 4;
  text-align: right;
}
</style>
