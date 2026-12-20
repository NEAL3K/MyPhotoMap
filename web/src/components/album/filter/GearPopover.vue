<template>
  <div class="gr">
    <div class="gr-head">
      <span class="gr-title">器材</span>
      <button type="button" class="gr-clear" :style="hasGear ? undefined : { visibility: 'hidden' }" :tabindex="hasGear ? 0 : -1" @click="clearGear">清空</button>
    </div>
    <div class="gr-cols">
      <section class="gr-col" aria-label="相机">
        <h4 class="gr-sub">相机</h4>
        <div class="gr-list">
          <p v-if="!cameras.length" class="gr-empty">没有相机信息。</p>
          <label
            v-for="c in cameras"
            :key="c.value"
            class="gr-item"
            :class="{ dim: c.count === 0 && !isCam(c.value) }"
          >
            <input
              type="checkbox"
              :checked="isCam(c.value)"
              :disabled="c.count === 0 && !isCam(c.value)"
              @change="toggle('cameras', c.value)"
            />
            <span class="gr-name" v-tooltip.overflow="c.label">{{ c.label }}</span>
            <span class="gr-n">{{ c.count }}</span>
          </label>
        </div>
      </section>

      <section class="gr-col" aria-label="镜头">
        <h4 class="gr-sub">镜头</h4>
        <div class="gr-list">
          <p v-if="!lenses.length" class="gr-empty">没有镜头信息。</p>
          <label
            v-for="l in lenses"
            :key="l.value"
            class="gr-item"
            :class="{ dim: l.count === 0 && !isLens(l.value) }"
          >
            <input
              type="checkbox"
              :checked="isLens(l.value)"
              :disabled="l.count === 0 && !isLens(l.value)"
              @change="toggle('lenses', l.value)"
            />
            <span class="gr-name" v-tooltip.overflow="l.label">{{ l.label }}</span>
            <span class="gr-n">{{ l.count }}</span>
          </label>
        </div>
      </section>
    </div>
    <p class="gr-tip">相机与镜头需同时满足；同一列内多选，满足任一即可。</p>
  </div>
</template>

<script setup lang="ts">
/**
 * 器材编辑浮层：相机与镜头双列并排，各自多选，展示与画廊/查看器一致的名称与分面张数。
 * 底层条件仍存原始 EXIF Model / LensModel。
 */
import { computed } from 'vue'
import type { PhotoFilter, ValueLabelFacet } from '../../../utils/suggestionsApi'

const props = defineProps<{
  filter: PhotoFilter
  cameras: ValueLabelFacet[]
  lenses: ValueLabelFacet[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const hasGear = computed(() => !!(props.filter.cameras?.length || props.filter.lenses?.length))
const isCam = (v: string) => !!props.filter.cameras?.includes(v)
const isLens = (v: string) => !!props.filter.lenses?.includes(v)

function toggle(key: 'cameras' | 'lenses', val: string) {
  const cur = props.filter[key] ?? []
  const nextArr = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val]
  const next: PhotoFilter = { ...props.filter }
  if (nextArr.length) next[key] = nextArr
  else delete next[key]
  emit('change', next)
}

function clearGear() {
  const next: PhotoFilter = { ...props.filter }
  delete next.cameras
  delete next.lenses
  emit('change', next)
}
</script>

<style scoped>
.gr {
  width: min(620px, calc(100vw - 48px));
  display: grid;
  gap: 10px;
}

.gr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.gr-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.gr-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.gr-clear:hover {
  color: var(--p-text);
}

.gr-clear:focus-visible,
.gr-item input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.gr-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  gap: 18px;
}

@media (max-width: 520px) {
  .gr-cols {
    grid-template-columns: minmax(0, 1fr);
  }
}

.gr-col {
  min-width: 0;
  display: grid;
  gap: 6px;
  align-content: start;
}

.gr-sub {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--p-muted);
}

.gr-list {
  min-width: 0;
  max-height: 270px;
  overflow-x: hidden;
  overflow-y: auto;
  display: grid;
  gap: 2px;
  padding-right: 4px;
  overscroll-behavior: contain;
}

.gr-item {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 6px;
  font-size: 13px;
  color: var(--p-text);
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
}

.gr-item:hover:not(.dim) {
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.gr-item.dim {
  opacity: 0.42;
  cursor: default;
}

.gr-item input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--sg-accent);
}

html.dark .gr-item input {
  color-scheme: dark;
}

.gr-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gr-n {
  flex: none;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.gr-empty,
.gr-tip {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}
</style>
