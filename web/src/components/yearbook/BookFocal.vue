<template>
  <h2 class="yb-title">{{ first ? ui('{0}mm 用得最多，{1} 张', first.mm, count(first.photos)) : ui('焦距') }}</h2>
  <p v-if="topOnce && topOnce !== first" class="yb-note">{{ ui('每组连拍只算一张时，{0}mm 最多', topOnce.mm) }}</p>
  <!-- 横向按焦距的倍数排（24 到 48 和 200 到 400 一样宽），高度是张数 -->
  <div ref="chart" class="bf" role="img" :aria-label="summary">
    <span v-for="c in bars" :key="c.mm" v-tooltip="c.label" class="bf-bar" :class="{ on: c.mm === first?.mm }" :style="{ left: `${c.x}%`, height: `${c.share * 100}%` }">
      <span v-if="ticks.has(c.mm)" class="bf-count">{{ count(c.photos) }}</span>
    </span>
    <span v-for="t in bars.filter((b) => ticks.has(b.mm))" :key="t.mm" class="bf-tick" :class="{ on: t.mm === first?.mm }" :style="{ left: `${t.x}%` }">{{ t.mm }}</span>
  </div>
  <BookWall :items="prints" row />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { count, leader, type YearBookData } from '../../utils/yearBook'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const chart = ref<HTMLElement | null>(null)
const width = ref(0)
const observer = new ResizeObserver(([entry]) => { width.value = entry.contentRect.width })
onMounted(() => observer.observe(chart.value!))
onBeforeUnmount(() => observer.disconnect())
const focal = computed(() => props.book.focal)
const first = computed(() => leader(focal.value.counts, (c) => c.photos))
const topOnce = computed(() => leader(focal.value.counts, (c) => c.once))
const top = computed(() => first.value ?? focal.value.counts.reduce((a, b) => (b.photos > a.photos ? b : a)))

const min = computed(() => focal.value.counts[0].mm)
const max = computed(() => focal.value.counts[focal.value.counts.length - 1].mm)
const at = (mm: number) => 2 + 96 * (Math.log(mm / min.value) / Math.log(max.value / min.value))
const bars = computed(() => focal.value.counts.map((c) => ({
  ...c, x: at(c.mm), share: c.photos / top.value.photos,
  label: ui('{0}：{1} 张', `${c.mm}mm`, count(c.photos)),
})))
const summary = computed(() => bars.value.map((c) => c.label).join(' · '))
// 刻度只用实际拍过的焦距。相邻太密时，保留峰值和边界，再按张数补其余刻度。
const ticks = computed(() => {
  const sorted = [...bars.value].sort((a, b) => b.photos - a.photos)
  const kept: { x: number; radius: number; mm: number }[] = []
  for (const bar of [sorted[0], bars.value[0], bars.value[bars.value.length - 1], ...sorted]) {
    const x = bar.x * width.value / 100
    const radius = 6 + 5 * Math.max(String(bar.mm).length, count(bar.photos).length)
    if (kept.every((t) => Math.abs(t.x - x) >= t.radius + radius)) kept.push({ x, radius, mm: bar.mm })
  }
  return new Set(kept.map((t) => t.mm))
})
const prints = computed(() => {
  const { short, long, most: used } = focal.value
  const list = [
    { id: short, caption: [ui('最短 {0}mm', min.value)] },
    { id: used, caption: [ui('最多 {0}mm', top.value.mm)] },
    { id: long, caption: [ui('最长 {0}mm', max.value)] },
  ]
  // 最多的正好是最短或最长时不重复放
  if (!first.value) return [list[0], list[2]]
  return top.value.mm === min.value ? list.slice(1) : top.value.mm === max.value ? list.slice(0, 2) : list
})
</script>

<style scoped>
.bf {
  position: relative;
  flex: none;
  height: clamp(90px, 22vh, 230px);
  margin: 32px 1.5% 52px;
  border-bottom: 1px solid var(--g-border);
}

.bf-bar {
  position: absolute;
  bottom: 0;
  width: clamp(3px, 0.45vw, 8px);
  min-height: 2px;
  translate: -50% 0;
  background: color-mix(in oklab, var(--g-accent) 45%, transparent);
}

.bf-count {
  position: absolute;
  bottom: 100%;
  left: 50%;
  translate: -50% 0;
  font-size: 15px;
  line-height: 24px;
  color: var(--yb-soft);
}
.bf-bar.on .bf-count {
  color: var(--g-accent);
}

.bf-bar.on {
  background: var(--g-accent);
}

.bf-tick {
  position: absolute;
  top: 100%;
  translate: -50% 0;
  font-size: 16px;
  line-height: 32px;
  color: var(--yb-soft);
}

.bf-tick.on {
  color: var(--g-accent);
}
</style>
