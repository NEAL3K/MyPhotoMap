<template>
  <h2 class="yb-title">{{ title }}</h2>
  <p class="yb-note">{{ ui('全年 {0} 组连拍，共 {1} 张。每组只算一张，全年是 {2} 张', count(book.bursts.groups), count(book.bursts.photos), count(book.once)) }}</p>
  <div class="yb-split bb-layout">
    <BookWall :items="[{ id: longest.ids[at] }]" :list="() => frames" :on-return="resume" middle />
    <!-- 从头到尾均匀取几帧，一眼看出动作怎么变；点一下大图换到那一帧 -->
    <div v-if="!flow" class="bb-sheet">
      <button v-for="i in sheet" :key="i" type="button" :class="{ on: i === nearest }" :aria-pressed="i === at" :aria-label="ui('第 {0} 张', i + 1)" @click="at = i">
        <BookImage v-if="byId.get(longest.ids[i])" :photo="byId.get(longest.ids[i])!" />
      </button>
    </div>
  </div>
  <label class="bb">
    <input v-model.number="at" type="range" min="0" :max="longest.ids.length - 1" step="1" :aria-label="ui('第几张')"
      :aria-valuetext="`${at + 1} / ${longest.ids.length}`" @pointerenter.once="preload" @focus.once="preload" />
    <span class="bb-n">{{ at + 1 }} / {{ longest.ids.length }}</span>
  </label>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { burstIndex, count, type YearBookData } from '../../utils/yearBook'
import { VIEW } from './view'
import BookImage from './BookImage.vue'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const { byId, flow } = inject(VIEW)!

const longest = computed(() => props.book.bursts.longest!)
const title = computed(() => {
  const { photos, ids, seconds } = longest.value
  const text = ui('最长一组连拍有 {0} 张，用时 {1} 秒', count(photos), seconds)
  return photos > ids.length ? text + ui('（其中 {0} 张在垃圾桶里）', count(photos - ids.length)) : text
})
const at = ref(0)
const frames = computed(() => longest.value.ids.flatMap((id) => byId.value.get(id) ?? []))
watch(() => longest.value.ids, (ids, previous) => {
  at.value = burstIndex(ids, previous, at.value)
})

function resume(id: string) {
  const index = longest.value.ids.indexOf(id)
  if (index >= 0) at.value = index
}

const sheet = computed(() => {
  const n = longest.value.ids.length
  const k = Math.min(n, 12)
  return Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / (k - 1)))
})
const nearest = computed(() => sheet.value.reduce((a, b) => (Math.abs(b - at.value) < Math.abs(a - at.value) ? b : a)))

// 要拖动了再读这一组的缩略图，拖起来才连贯；停下的那张另读高像素预览
function preload() {
  for (const p of frames.value) if (p.thumbnailUrl) new Image().src = p.thumbnailUrl
}
</script>

<style scoped>
.bb-layout {
  gap: clamp(16px, 2.5vw, 40px);
}

.bb-sheet {
  flex: none;
  width: 31%;
  align-self: center;
  aspect-ratio: 1;
  max-height: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.bb-sheet button {
  min-width: 0;
  min-height: 0;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.bb-sheet :deep(.bi) {
  background: none !important;
}

.bb-sheet :deep(.bi img) {
  object-fit: contain;
}

.bb-sheet .on {
  outline: 3px solid var(--g-accent);
  outline-offset: 1px;
}

.bb-sheet button:focus-visible {
  outline: 2px solid var(--g-text);
  outline-offset: 2px;
}

.bb {
  flex: none;
  display: flex;
  align-items: center;
  gap: 18px;
  height: 44px;
  margin-top: 14px;
}

.bb input {
  flex: 1;
  min-width: 0;
  height: 32px;
  accent-color: var(--g-accent);
  cursor: pointer;
}

.bb input:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.bb-n {
  min-width: 5em;
  text-align: right;
  font-size: 17px;
}
</style>
