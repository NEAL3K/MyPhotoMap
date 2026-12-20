<template>
  <div class="gr">
    <div class="gr-head">
      <span class="gr-title">器材</span>
      <button type="button" class="gr-clear" :style="hasGear ? undefined : { visibility: 'hidden' }" :tabindex="hasGear ? 0 : -1" @click="clearGear">清空</button>
    </div>
    <div class="gr-cols">
      <section class="gr-col" aria-label="相机">
        <h4 class="gr-sub">相机</h4>
        <CheckList :rows="camRows" list-label="按相机选择" empty-text="没有相机信息。" @toggle="(k) => toggle('cameras', k)" />
      </section>

      <section class="gr-col" aria-label="镜头">
        <h4 class="gr-sub">镜头</h4>
        <CheckList :rows="lensRows" list-label="按镜头选择" empty-text="没有镜头信息。" @toggle="(k) => toggle('lenses', k)" />
      </section>
    </div>
    <FilterTip>相机与镜头需同时满足；同列多选满足任一即可；不选表示不限。</FilterTip>
  </div>
</template>

<script setup lang="ts">
/**
 * 器材编辑浮层：相机与镜头双列并排，各自多选，展示与画廊/查看器一致的名称与分面张数。
 * 底层条件仍存原始 EXIF Model / LensModel。
 */
import { computed } from 'vue'
import type { PhotoFilter, ValueLabelFacet } from '../../../utils/suggestionsApi'
import { zeroLast, type CheckRow } from '../../../utils/checkList'
import CheckList from './CheckList.vue'
import FilterTip from './FilterTip.vue'

const props = defineProps<{
  filter: PhotoFilter
  cameras: ValueLabelFacet[]
  lenses: ValueLabelFacet[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const hasGear = computed(() => !!(props.filter.cameras?.length || props.filter.lenses?.length))

function rowsOf(list: ValueLabelFacet[], picked: string[] | undefined): CheckRow[] {
  const rows = list.map<CheckRow>((it) => ({ key: it.value, label: it.label, count: it.count, state: picked?.includes(it.value) ? 'checked' : 'none' }))
  return zeroLast(rows, (r) => r)
}
const camRows = computed(() => rowsOf(props.cameras, props.filter.cameras))
const lensRows = computed(() => rowsOf(props.lenses, props.filter.lenses))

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

.gr-clear:focus-visible {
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
</style>
