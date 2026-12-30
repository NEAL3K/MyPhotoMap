<template>
  <section class="picker" :aria-label="ui('换封面')">
    <header>
      <div class="layouts" role="radiogroup" :aria-label="ui('封面排法')">
        <button v-for="l in LAYOUTS" :key="l.value" type="button" role="radio" :aria-checked="layout === l.value" @click="emit('layout', l.value)">
          <svg viewBox="0 0 40 20" aria-hidden="true"><path :d="l.icon" /></svg>{{ l.label }}
        </button>
      </div>
      <span class="hint">{{ ui('点一张照片，换到框住的那一格') }}</span>
      <button v-if="covers.some((c) => c.pinned)" type="button" class="act-btn quiet" @click="emit('reset')">{{ ui('改回自动挑选') }}</button>
      <SegmentedControl v-model="scope" class="scope" :options="scopes" :aria-label="ui('照片范围')" />
      <button type="button" class="act-btn primary" @click="emit('done')">{{ ui('完成') }}</button>
    </header>
    <div ref="scroller" class="scroll">
      <p v-if="!photos.length" class="none">{{ store.loading || !store.items.length ? ui('加载中…') : ui('没有照片') }}</p>
      <PhotoRows :rows="rows">
        <template #part="{ row }"><h3>{{ monthText(row.part.key) }}</h3></template>
        <template #cell="{ cell }">
          <button type="button" class="photo" :class="{ used: used.has(cell.card.photo.id), here: here === cell.card.photo.id }"
            :style="{ left: `${cell.left}px`, top: `${cell.top}px`, width: `${cell.width}px`, height: `${cell.height}px`, ...placeholderStyle(cell.card.photo) }"
            :aria-label="ui('用「{0}」做封面', cell.card.photo.title ?? '')" :aria-pressed="here === cell.card.photo.id"
            @click="emit('pick', cell.card.photo.id)">
            <img :src="cell.card.photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
          </button>
        </template>
      </PhotoRows>
    </div>
  </section>
</template>

<script setup lang="ts">
/** 换封面：在封面下面挑这个图库的照片。点一张就换到框住的那一格，不用保存 */
import { computed, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import { localWallTime } from '../../utils/localDay'
import { placeholderStyle } from '../../utils/thumbhash'
import PhotoRows from '../gallery/PhotoRows.vue'
import type { Part } from '../gallery/galleryRows'
import { useScrollRows } from '../gallery/useScrollRows'
import SegmentedControl from '../settings/SegmentedControl.vue'
import type { CoverLayout } from './libraryCover'
import { keyOf, type LibraryCover, type LibraryInfo } from './types'

const props = defineProps<{
  library: LibraryInfo
  layout: CoverLayout
  /** 上面正露出来的那几张 */
  covers: LibraryCover[]
  slotOn: number
}>()
const emit = defineEmits<{ pick: [photoId: string]; layout: [layout: CoverLayout]; reset: []; done: [] }>()

const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}z`
const LAYOUTS: { value: CoverLayout; label: string; icon: string }[] = [
  { value: 'mix', get label() { return ui('一大几小') }, icon: box(1, 1, 17, 18) + [20, 30].flatMap((x) => [1, 11].map((y) => box(x, y, 8, 8))).join('') },
  { value: 'eight', get label() { return ui('八格') }, icon: [1, 11, 21, 31].flatMap((x) => [1, 11].map((y) => box(x, y, 8, 8))).join('') },
  { value: 'four', get label() { return ui('四张') }, icon: [1, 11, 21, 31].map((x) => box(x, 1, 8, 18)).join('') },
]

const store = usePhotosStore()
const trash = useTrashStore()
if (!store.items.length && !store.loading) void store.fetchAll()

const all = computed(() => {
  const key = keyOf(props.library)
  // 同一个文件夹的写法几乎总是一样，不用每张都换算
  const same = new Map<string | null, boolean>()
  return store.items.filter((p) => {
    const root = p.scanRoot ?? null
    if (!same.has(root)) same.set(root, keyOf({ root }) === key)
    return same.get(root) && p.thumbnailUrl && !trash.has(p.id)
  })
})
const finals = computed(() => all.value.filter((p) => p.isFinal === 1))
const scope = ref<'all' | 'final'>('all')
const scopes = computed(() => [
  { value: 'all' as const, label: ui('全部 {0}', all.value.length.toLocaleString()) },
  { value: 'final' as const, label: ui('成片 {0}', finals.value.length.toLocaleString()), disabled: !finals.value.length },
])
const photos = computed(() => (scope.value === 'final' && finals.value.length ? finals.value : all.value))

const NO_DATE = 'none'
const monthOf = (p: Photo) => (localWallTime(p.dateTaken) ? p.dateTaken!.slice(0, 7) : NO_DATE)
function monthText(key: string) {
  if (key === NO_DATE) return ui('没有日期')
  const [y, m] = key.split('-').map(Number)
  return ui('{0} 年 {1} 月', y, m)
}
/** 按月分段，新的在前，没有日期的排最后 */
const parts = computed<Part[]>(() => {
  const months = new Map<string, Photo[]>()
  for (const p of photos.value) {
    const list = months.get(monthOf(p))
    if (list) list.push(p)
    else months.set(monthOf(p), [p])
  }
  const order = (key: string) => (key === NO_DATE ? '' : key)
  return [...months].sort(([a], [b]) => (order(a) < order(b) ? 1 : -1)).map(([key, list]) => ({
    key,
    cards: list.sort((a, b) => ((a.dateTaken ?? '') < (b.dateTaken ?? '') ? 1 : -1)).map((photo) => ({ photo, seq: null })),
  }))
})

const scroller = ref<HTMLElement | null>(null)
const rows = useScrollRows({ scroller, parts, target: 168, head: 40 })

const used = computed(() => new Set(props.covers.map((c) => c.id)))
const here = computed(() => props.covers[props.slotOn]?.id)
</script>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  font-family: var(--sd-font);
}

header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 22px;
  min-height: 44px;
  margin-bottom: 8px;
}

.layouts {
  display: flex;
  gap: 6px;
}

.layouts button {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  height: 42px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: none;
  color: var(--ui-text-muted);
  font: inherit;
  font-size: var(--pf-btn, 14px);
  cursor: pointer;
  white-space: nowrap;
}

.layouts svg {
  width: 40px;
  height: 20px;
  fill: currentColor;
  opacity: 0.75;
}

.layouts button:hover {
  background: color-mix(in srgb, var(--ui-text) 7%, transparent);
  color: var(--ui-text-highlighted);
}

.layouts button[aria-checked='true'] {
  border-color: color-mix(in srgb, var(--sg-accent) 70%, transparent);
  background: color-mix(in srgb, var(--sg-accent) 14%, transparent);
  color: var(--ui-text-highlighted);
}

.layouts button[aria-checked='true'] svg {
  color: var(--sg-accent);
  opacity: 1;
}

.layouts button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.hint {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.scope {
  margin-left: auto;
}

.scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

h3 {
  margin: 0;
  font-size: var(--sd-fs-cap);
  font-weight: 400;
  color: var(--ui-text-muted);
}

.photo {
  position: absolute;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 3px;
  background-color: var(--ui-bg-accented);
  cursor: pointer;
}

.photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.photo:hover img {
  filter: brightness(1.1);
}

.photo:is(.used, .here)::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--sg-accent) 65%, transparent);
}

.photo.here::after {
  box-shadow: inset 0 0 0 4px var(--sg-accent);
}

.photo:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: -2px;
}

.none {
  margin: 24px 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}
</style>
