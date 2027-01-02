<template>
  <div ref="rootEl" class="filter">
    <button ref="btnEl" type="button" class="tool-btn" :class="{ on: activeN > 0 }" :aria-expanded="open"
      aria-haspopup="dialog" :aria-label="activeN ? ui('筛选照片，已选 {0} 项条件', activeN) : ui('筛选照片')"
      @click="toggle">
      <span>{{ ui('筛选') }}<template v-if="activeN"> · {{ activeN }}</template></span>
    </button>

    <div v-if="open" ref="panelEl" class="panel" role="dialog" :aria-label="ui('筛选照片')" tabindex="-1">
      <div class="panel-head">
        <p class="count" aria-live="polite">{{ ui('符合') }} <b>{{ matched }}</b> {{ ui('/ {0} 张', total) }}</p>
        <button type="button" class="clear" :disabled="!activeN" @click="resetId++; emit('clear')">{{ ui('清空') }}</button>
      </div>

      <div class="panel-body">
        <section class="sec">
          <h3 class="sec-title">{{ ui('范围') }}</h3>
          <div class="chips">
            <button type="button" class="chip" :aria-pressed="modelValue.onlyEdited"
              @click="emit('update:modelValue', { ...modelValue, onlyEdited: !modelValue.onlyEdited })">
              <span>{{ ui('只看成片') }}</span>
            </button>
          </div>
        </section>

        <section class="sec">
          <RatingFilter :value="modelValue.rating" @choose="emit('update:modelValue', { ...modelValue, rating: $event ?? null })" />
        </section>

        <section v-for="s in chipSections" :key="s.id" class="sec">
          <h3 class="sec-title">{{ s.title }}</h3>
          <div class="chips">
            <button v-for="o in s.options" :key="o.key" type="button" class="chip"
              :aria-pressed="s.selected.includes(o.key)" @click="toggleKey(s.id, o.key)">
              <span class="chip-label" v-tooltip.overflow="o.label">{{ o.label }}</span>
              <span class="chip-n">{{ o.count }}</span>
            </button>
          </div>
        </section>

        <section v-if="facets.focalRange || modelValue.focalRanges?.length || modelValue.focalMin != null || modelValue.focalMax != null" class="sec">
          <FocalPopover :key="resetId" :filter="focalFilter" :bands="bands" :super-tele-counts="focalOptions.superTeleCounts"
            @change="setFocal" />
        </section>

        <section v-if="facets.days.length > 1 || facets.slots.length" class="sec">
          <h3 class="sec-title">{{ ui('时间') }}</h3>
          <div v-if="facets.days.length > 1" class="chips">
            <button v-for="o in facets.days" :key="o.key" type="button" class="chip"
              :aria-pressed="modelValue.days.includes(o.key)" @click="toggleKey('days', o.key)">
              <span class="chip-label chip-mono">{{ o.label }}</span>
              <span class="chip-n">{{ o.count }}</span>
            </button>
          </div>
          <div v-if="facets.slots.length" class="chips">
            <button v-for="o in facets.slots" :key="o.key" type="button" class="chip"
              :aria-pressed="modelValue.slots.includes(o.key)" @click="toggleKey('slots', o.key)">
              <span class="chip-label">{{ o.label }}</span>
              <span class="chip-hint">{{ o.hint }}</span>
              <span class="chip-n">{{ o.count }}</span>
            </button>
          </div>
        </section>

        <section v-if="facets.orientations.length" class="sec">
          <h3 class="sec-title">{{ ui('构图') }}</h3>
          <div class="chips">
            <button v-for="o in facets.orientations" :key="o.key" type="button" class="chip"
              :aria-pressed="modelValue.orientations.some((k) => k === o.key)" @click="toggleKey('orientations', o.key)">
              <span class="chip-label">{{ o.label }}</span>
              <span class="chip-n">{{ o.count }}</span>
            </button>
          </div>
        </section>

        <section v-if="facets.raw" class="sec">
          <h3 class="sec-title">{{ ui('格式') }}</h3>
          <div class="chips">
            <button type="button" class="chip" :aria-pressed="modelValue.hasRaw"
              @click="emit('update:modelValue', { ...modelValue, hasRaw: !modelValue.hasRaw })">
              <span class="chip-label">{{ ui('有 RAW') }}</span>
              <span class="chip-n">{{ facets.raw }}</span>
            </button>
          </div>
        </section>

        <p v-if="!hasAnyOption" class="none">{{ ui('这本相册的照片里没有可筛选的信息') }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册内页的「筛选」：纯前端、只影响这次查看，不改相册成员。
 * 维度之间取交集，同一维度内多选取并集；候选项来自本相册实际出现的值，并标出张数。
 * 要点几下才能选完的操作：用文字按钮，不配快捷键。
 */
import { computed, nextTick, ref } from 'vue'
import FocalPopover from './filter/FocalPopover.vue'
import RatingFilter from '../rating/RatingFilter.vue'
import type { Photo } from '../../stores/photos'
import { computeFocalOptions } from '../../utils/albumFilter'
import type { FocalBandKey, PhotoFilter } from '../../utils/suggestionsApi'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import type { AlbumFacets, AlbumFilter, FacetOption } from './types'

const props = defineProps<{
  modelValue: AlbumFilter
  photos: Photo[]
  readFacets: () => AlbumFacets
  activeN: number // 设了条件的维度数（含「只看成片」）
  matched: number
  total: number
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: AlbumFilter): void
  (e: 'clear'): void
}>()

const facets = computed(() => props.readFacets())
const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)
const btnEl = ref<HTMLElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
usePopoverDismiss(open, rootEl, btnEl)

async function toggle() {
  open.value = !open.value
  if (open.value) {
    await nextTick()
    panelEl.value?.focus({ preventScroll: true })
  }
}

type KeyDim = 'tags' | 'cameras' | 'lenses' | 'places' | 'days' | 'slots' | 'orientations'

const chipSections = computed(() => {
  const f = props.modelValue
  const list: { id: KeyDim; title: string; options: FacetOption[]; selected: string[] }[] = [
    { id: 'tags', title: ui('标签'), options: facets.value.tags, selected: f.tags },
    { id: 'cameras', title: ui('相机'), options: facets.value.cameras, selected: f.cameras },
    { id: 'lenses', title: ui('镜头'), options: facets.value.lenses, selected: f.lenses },
    { id: 'places', title: ui('地点'), options: facets.value.places, selected: f.places },
  ]
  return list.filter((s) => s.options.length)
})

const hasAnyOption = computed(() => {
  const x = facets.value
  return !!(x.tags.length || x.cameras.length || x.lenses.length || x.focalBands.length || x.focalRange || x.places.length || x.days.length > 1 || x.slots.length || x.orientations.length || x.raw)
})

function toggleKey(dim: KeyDim, key: string) {
  const cur: string[] = props.modelValue[dim]
  const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
  emit('update:modelValue', { ...props.modelValue, [dim]: next })
}

const resetId = ref(0)
const focalOptions = computed(() => computeFocalOptions(props.photos, props.modelValue))
const bands = computed(() => facets.value.focalBands.map(b => ({
  ...b, key: b.key as FocalBandKey, range: b.hint ?? '', count: focalOptions.value.bandCount.get(b.key) ?? 0,
})))
const focalFilter = computed<PhotoFilter>(() => ({
  focalBands: props.modelValue.focalBands,
  focalRanges: props.modelValue.focalRanges,
  focalMin: props.modelValue.focalMin ?? undefined,
  focalMax: props.modelValue.focalMax ?? undefined,
}))

function setFocal(f: PhotoFilter) {
  emit('update:modelValue', {
    ...props.modelValue,
    focalBands: f.focalBands ?? [], focalMin: f.focalMin ?? null,
    focalMax: f.focalMax ?? null, focalRanges: f.focalRanges,
  })
}
</script>

<style scoped>
.filter {
  position: relative;
  flex: none;
  --amber: #b9791a;
}

html.dark .filter {
  --amber: #e0a63a;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.tool-btn {
  height: 32px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease, color 0.2s ease;
}

.tool-btn:hover,
.tool-btn[aria-expanded='true'] {
  border-color: color-mix(in srgb, var(--p-text) 40%, transparent);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

/* 有条件生效：柔和的琥珀色 */
.tool-btn.on {
  color: var(--amber);
  border-color: color-mix(in srgb, var(--amber) 60%, transparent);
  background: color-mix(in srgb, var(--amber) 10%, transparent);
}

.tool-btn:focus-visible,
.chip:focus-visible,
.clear:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

.panel {
  position: absolute;
  z-index: 20;
  top: calc(100% + 8px);
  right: 0;
  width: 400px;
  max-width: calc(100vw - 32px);
  max-height: min(600px, calc(100vh - 210px));
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--p-bg) 98%, transparent);
  backdrop-filter: blur(16px);
  color: var(--p-text);
  box-shadow: 0 14px 40px rgba(40, 30, 10, 0.18);
  animation: panel-in 0.18s ease-out both;
  outline: none;
}

html.dark .panel {
  box-shadow: 0 16px 44px rgba(0, 0, 0, 0.55);
}

@keyframes panel-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}

.panel-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px 10px 16px;
  border-bottom: 1px solid var(--p-line);
}

.count {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.02em;
  color: var(--p-muted);
}

.count b {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--amber);
}

.clear {
  height: 32px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  cursor: pointer;
}

.clear:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.clear:disabled {
  opacity: 0.35;
  cursor: default;
}

.panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 4px 16px 14px;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--p-muted) 50%, transparent) transparent;
}

.sec {
  padding-top: 12px;
}

.sec-title {
  margin: 0 0 8px;
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--p-muted);
}

.sec-note {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.02em;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chips + .chips {
  margin-top: 6px;
}

.chip {
  min-height: 32px;
  max-width: 100%;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.chip:hover {
  border-color: color-mix(in srgb, var(--p-text) 40%, transparent);
}

.chip[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--amber) 70%, transparent);
  background: color-mix(in srgb, var(--amber) 14%, transparent);
}

.chip-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.chip-hint,
.chip-n {
  flex: none;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--p-muted);
}

.chip[aria-pressed='true'] .chip-n {
  color: var(--amber);
}

.sec :deep(.fc) { width: 100%; }

/* 和这里的小标题、选项一个样子 */
.rating-filter {
  --rf-accent: var(--amber);
}

.rating-filter :deep(.rf-title) {
  font-size: 13px;
  font-weight: 600;
  color: var(--p-muted);
}

.rating-filter :deep(.rf-row) {
  min-height: 34px;
}

.rating-filter :deep(.rf-none) {
  height: 32px;
  padding: 0 12px;
  border-radius: 16px;
  font-size: 13px;
}

.rating-filter :deep(.rf-none[aria-pressed='true']) {
  background: color-mix(in srgb, var(--amber) 14%, transparent);
  color: var(--p-text);
}

.none {
  margin: 16px 0 4px;
  font-size: 13px;
  color: var(--p-muted);
}

html[data-motion='low'] .tool-btn,
html[data-motion='low'] .chip {
  transition: none;
}

html[data-motion='low'] .panel {
  animation: none;
  backdrop-filter: none;
}
</style>
