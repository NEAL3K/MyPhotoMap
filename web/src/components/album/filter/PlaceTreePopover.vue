<template>
  <div class="pl">
    <div class="pl-head">
      <div class="pl-tabs" role="tablist" :aria-label="ui('地点视图')">
        <button
          type="button"
          role="tab"
          class="pl-tab"
          :class="{ active: tab === 'tree' }"
          :aria-selected="tab === 'tree'"
          @click="tab = 'tree'"
        >
          {{ ui('行政区划') }}
        </button>
        <button
          type="button"
          role="tab"
          class="pl-tab"
          :class="{ active: tab === 'groups' }"
          :aria-selected="tab === 'groups'"
          @click="tab = 'groups'"
        >
          {{ ui('地点组') }}
          <span v-if="filter.placeGroupIds?.length" class="pl-badge">{{ filter.placeGroupIds.length }}</span>
        </button>
      </div>
      <button type="button" class="pl-clear" :style="hasPlace ? undefined : { visibility: 'hidden' }" :tabindex="hasPlace ? 0 : -1" @click="clearPlace">{{ ui('清空') }}</button>
    </div>

    <FilterSearch v-model="query" :placeholder="tab === 'tree' ? ui('搜索国家、城市或地名…') : ui('搜索地点组…')" :label="ui('搜索地点')" />

    <!-- 行政区划：左列国家 / 城市，右列城市下的地名；勾选三态联动 -->
    <CheckBrowser
      v-show="tab === 'tree'"
      :tree="tree"
      :states="states"
      :leaf-depth="2"
      :query="query"
      :browse-label="ui('按国家、城市、地名选择')"
      :left-title="ui('国家 / 城市')"
      :right-title="ui('地名')"
      :right-hint="ui('在左侧点选城市后，这里显示其下的地名。')"
      :right-empty-text="ui('这个城市没有地名。')"
      :empty-text="ui('没有地点信息。')"
      :search-empty-text="ui('没有匹配的地点。')"
      @toggle="toggleTreeNode"
    />

    <!-- 地点组：无层级，平铺多选 -->
    <div v-show="tab === 'groups'" class="pl-groups">
      <FilterHeading>{{ ui('地点组') }}</FilterHeading>
      <CheckList fixed :rows="groupRows" :list-label="ui('按地点组选择')" :empty-text="ui('没有匹配的地点组。')" @toggle="toggleGroup" />
    </div>

    <FilterTip>{{ ui('勾选上级即包含其下全部；多项满足任一即可；不选表示不限。') }}</FilterTip>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
/**
 * 地点编辑浮层：顶部一个搜索框；「行政区划」（国家 → 城市 → 地名）为两列分级浏览，与「地点组」双标签页。
 * 行政区划为三态多选：勾上级即其下全选，部分子项勾选时上级半选，勾满自动收拢成上级，
 * 保存和显示的永远是收拢后的最简集合（见 utils/placeSelection.ts）。地点组无层级，为普通多选。
 * 各项之间是「或者」；0 张的选项变灰排后，已勾选的仍可取消。
 */
import { computed, ref } from 'vue'
import type { PhotoFilter, PlaceGroupFacet, PlaceNode } from '../../../utils/suggestionsApi'
import { cleanFilter } from '../../../utils/filterSummary'
import { localWallTime } from '../../../utils/localDay'
import { zeroLast, type CheckRow } from '../../../utils/checkList'
import { applyPlaceSelection, buildPlaceTree, placeGroupLabel, placeStates, togglePlaceNode } from '../../../utils/placeSelection'
import CheckBrowser from './CheckBrowser.vue'
import CheckList from './CheckList.vue'
import FilterHeading from './FilterHeading.vue'
import FilterSearch from './FilterSearch.vue'
import FilterTip from './FilterTip.vue'

const props = defineProps<{
  filter: PhotoFilter
  countries: PlaceNode[]
  placeGroups: PlaceGroupFacet[]
  /** 建议确认等场景默认切到地点组页签 */
  defaultTab?: 'tree' | 'groups'
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const tab = ref<'tree' | 'groups'>(props.defaultTab ?? (props.filter.placeGroupIds?.length && !props.filter.countries?.length && !props.filter.cities?.length && !props.filter.placeNames?.length ? 'groups' : 'tree'))
const query = ref('')

const hasPlace = computed(() => !!(props.filter.countries?.length || props.filter.cities?.length || props.filter.placeNames?.length || props.filter.placeGroupIds?.length))

// ---------- 行政区划（两列三态树） ----------

const tree = computed(() => buildPlaceTree(props.countries))
const states = computed(() => placeStates(tree.value, props.filter))

function toggleTreeNode(key: string) {
  emit('change', applyPlaceSelection(props.filter, togglePlaceNode(tree.value, props.filter, key)))
}

// ---------- 地点组（平铺多选） ----------

const groups = computed(() => props.placeGroups.map((g) => g.unnamed ? { ...g, label: placeGroupLabel(g) } : g))

const filteredGroups = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return groups.value
  return groups.value.filter(
    (g) => g.label.toLowerCase().includes(q) || (g.city ?? '').toLowerCase().includes(q) || (g.country ?? '').toLowerCase().includes(q),
  )
})

// 同名地点组（同一场馆分在不同时段）靠拍摄时间区分：「城市 · 7 月 10 日 12:26–14:34」
const dupLabels = computed(() => {
  const seen = new Map<string, number>()
  for (const g of groups.value) seen.set(g.label, (seen.get(g.label) ?? 0) + 1)
  return new Set([...seen].filter(([, n]) => n > 1).map(([l]) => l))
})

/** 钟点的月、日、时、分（规则见 utils/localDay.ts） */
function localParts(wall: string) {
  const t = localWallTime(wall)
  return t ? { m: t.getUTCMonth() + 1, day: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes() } : null
}

const clock = (p: { hh: number; mm: number }) => `${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`

function groupSub(g: PlaceGroupFacet): string {
  const parts: string[] = []
  if (g.city && g.city !== g.label) parts.push(g.city)
  if (dupLabels.value.has(g.label) && g.startTime) {
    const a = localParts(g.startTime)
    const b = g.endTime ? localParts(g.endTime) : null
    if (a) {
      let t = ui('{0} 月 {1} 日 {2}', a.m, a.day, clock(a))
      if (b) t += b.m === a.m && b.day === a.day ? `–${clock(b)}` : ui('–{0} 月 {1} 日 {2}', b.m, b.day, clock(b))
      parts.push(t)
    }
  }
  return parts.join(' · ')
}

const groupRows = computed<CheckRow[]>(() => {
  const rows = filteredGroups.value.map<CheckRow>((g) => ({
    key: String(g.id),
    label: g.label,
    sub: groupSub(g),
    count: g.count,
    state: props.filter.placeGroupIds?.includes(g.id) ? 'checked' : 'none',
  }))
  return zeroLast(rows, (r) => r)
})

function toggleGroup(key: string) {
  const id = Number(key)
  const cur = props.filter.placeGroupIds ?? []
  const nextArr = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
  const next: PhotoFilter = { ...props.filter }
  if (nextArr.length) next.placeGroupIds = nextArr
  else delete next.placeGroupIds
  emit('change', cleanFilter(next, { pruneRemovedGroups: true }))
}

function clearPlace() {
  const next: PhotoFilter = { ...props.filter }
  delete next.countries
  delete next.cities
  delete next.placeNames
  delete next.placeGroupIds
  delete next.placeGroupScopes
  emit('change', next)
}
</script>

<style scoped>
.pl {
  --cl-h: clamp(160px, calc(var(--fp-avail, 9999px) - 220px), 300px);

  width: 620px;
  max-width: 100%;
  display: grid;
  gap: 10px;
}

.pl-groups {
  display: grid;
  gap: 6px;
  align-content: start;
}

.pl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pl-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 2px;
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
  border-radius: 999px;
}

.pl-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 12px;
  font-size: 13px;
  color: var(--p-muted);
  background: transparent;
  border: none;
  border-radius: 999px;
  cursor: pointer;
}

.pl-tab.active {
  color: var(--p-text);
  background: var(--sg-panel);
}

.pl-badge {
  min-width: 16px;
  padding: 0 4px;
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
  border-radius: 999px;
}

.pl-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.pl-clear:hover {
  color: var(--p-text);
}

.pl-tab:focus-visible,
.pl-clear:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}
</style>
