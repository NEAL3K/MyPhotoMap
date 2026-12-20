<template>
  <div class="pl">
    <div class="pl-head">
      <div class="pl-tabs" role="tablist" aria-label="地点视图">
        <button
          type="button"
          role="tab"
          class="pl-tab"
          :class="{ active: tab === 'tree' }"
          :aria-selected="tab === 'tree'"
          @click="tab = 'tree'"
        >
          行政区划
        </button>
        <button
          type="button"
          role="tab"
          class="pl-tab"
          :class="{ active: tab === 'groups' }"
          :aria-selected="tab === 'groups'"
          @click="tab = 'groups'"
        >
          地点组
          <span v-if="filter.placeGroupIds?.length" class="pl-badge">{{ filter.placeGroupIds.length }}</span>
        </button>
      </div>
      <button type="button" class="pl-clear" :style="hasPlace ? undefined : { visibility: 'hidden' }" :tabindex="hasPlace ? 0 : -1" @click="clearPlace">清空</button>
    </div>

    <input
      v-model="query"
      type="text"
      class="pl-search"
      placeholder="搜索国家、城市或地名…"
      aria-label="搜索地点"
      spellcheck="false"
    />

    <!-- 行政区划：国家 -> 城市 -> 地名，三态联动 -->
    <CheckList
      v-if="tab === 'tree'"
      tree
      :rows="treeRows"
      list-label="按国家、城市、地名选择"
      empty-text="没有匹配的地点。"
      @toggle="toggleTreeNode"
      @toggle-open="toggleOpen"
    />

    <!-- 地点组：平铺多选 -->
    <CheckList
      v-else
      :rows="groupRows"
      list-label="按地点组选择"
      empty-text="没有匹配的地点组。"
      @toggle="toggleGroup"
    />

    <FilterTip>勾选上级即包含其下全部；多项满足任一即可；不选表示不限。</FilterTip>
  </div>
</template>

<script setup lang="ts">
/**
 * 地点编辑浮层：可搜索；「行政区划」（国家 → 城市 → 地名三层树）与「地点组」双标签页。
 * 树为三态多选：勾上级即其下全选，部分子项勾选时上级半选，勾满自动收拢成上级，
 * 保存和显示的永远是收拢后的最简集合（见 utils/placeSelection.ts）。地点组无层级，为普通多选。
 * 各项之间是「或者」；0 张的选项变灰排后，已勾选的仍可取消。
 */
import { computed, reactive, ref } from 'vue'
import type { PhotoFilter, PlaceGroupFacet, PlaceNode } from '../../../utils/suggestionsApi'
import { zeroLast, type CheckRow } from '../../../utils/checkList'
import {
  applyPlaceSelection,
  buildPlaceTree,
  computeStates,
  markedFromFilter,
  toggleNode,
  type PlaceTreeNode,
} from '../../../utils/placeSelection'
import CheckList from './CheckList.vue'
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
const openMap = reactive<Record<string, boolean>>({})

const hasPlace = computed(() => !!(props.filter.countries?.length || props.filter.cities?.length || props.filter.placeNames?.length || props.filter.placeGroupIds?.length))

// ---------- 行政区划（三态树） ----------

const tree = computed(() => buildPlaceTree(props.countries))
const states = computed(() => computeStates(tree.value, markedFromFilter(tree.value, props.filter)))

function isOpen(node: PlaceTreeNode): boolean {
  if (query.value.trim()) return true
  if (node.key in openMap) return openMap[node.key]
  // 默认展开第一个国家，方便一眼看到结构
  return node.parent === null && tree.value.roots[0] === node
}

function toggleOpen(key: string) {
  const node = tree.value.byKey.get(key)
  if (node) openMap[key] = !isOpen(node)
}

const treeRows = computed<CheckRow[]>(() => {
  const q = query.value.trim().toLowerCase()
  const rows: CheckRow[] = []
  const stateOf = (n: PlaceTreeNode) => states.value.get(n.key) ?? 'none'
  // 搜索：名称命中的节点连同其下全部保留；子孙命中则保留路径。树状态始终按完整树算
  const visit = (nodes: PlaceTreeNode[], depth: number, allShown: boolean): CheckRow[][] => {
    const sorted = zeroLast(nodes, (n) => ({ count: n.count, state: stateOf(n) }))
    const out: CheckRow[][] = []
    for (const n of sorted) {
      const hit = !q || allShown || n.value.toLowerCase().includes(q)
      const open = isOpen(n)
      const sub = n.children.length ? visit(n.children, depth + 1, hit) : []
      if (!hit && !sub.length) continue
      const self: CheckRow = {
        key: n.key,
        label: n.value,
        count: n.count,
        state: stateOf(n),
        depth,
        hasChildren: n.children.length > 0,
        open,
      }
      out.push([self, ...(open ? sub.flat() : [])])
    }
    return out
  }
  for (const group of visit(tree.value.roots, 0, false)) rows.push(...group)
  return rows
})

function toggleTreeNode(key: string) {
  emit('change', applyPlaceSelection(props.filter, toggleNode(tree.value, props.filter, key)))
}

// ---------- 地点组（平铺多选） ----------

const filteredGroups = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.placeGroups
  return props.placeGroups.filter(
    (g) => g.label.toLowerCase().includes(q) || (g.city ?? '').toLowerCase().includes(q) || (g.country ?? '').toLowerCase().includes(q),
  )
})

// 同名地点组（同一场馆分在不同时段）靠拍摄时间区分：「城市 · 7 月 10 日 12:26–14:34」
const dupLabels = computed(() => {
  const seen = new Map<string, number>()
  for (const g of props.placeGroups) seen.set(g.label, (seen.get(g.label) ?? 0) + 1)
  return new Set([...seen].filter(([, n]) => n > 1).map(([l]) => l))
})

/** 拍摄地当地时间：有时区偏移按偏移算，没有按本机时区（与「一天」的规则一致） */
function localParts(iso: string, offsetMinutes: number | null) {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  if (offsetMinutes == null) {
    return { m: d.getMonth() + 1, day: d.getDate(), hh: d.getHours(), mm: d.getMinutes() }
  }
  const t = new Date(d.getTime() + offsetMinutes * 60_000)
  return { m: t.getUTCMonth() + 1, day: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes() }
}

const clock = (p: { hh: number; mm: number }) => `${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`

function groupSub(g: PlaceGroupFacet): string {
  const parts: string[] = []
  if (g.city && g.city !== g.label) parts.push(g.city)
  if (dupLabels.value.has(g.label) && g.startTime) {
    const a = localParts(g.startTime, g.offsetMinutes)
    const b = g.endTime ? localParts(g.endTime, g.offsetMinutes) : null
    if (a) {
      let t = `${a.m} 月 ${a.day} 日 ${clock(a)}`
      if (b) t += b.m === a.m && b.day === a.day ? `–${clock(b)}` : `–${b.m} 月 ${b.day} 日 ${clock(b)}`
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
  emit('change', next)
}

function clearPlace() {
  const next: PhotoFilter = { ...props.filter }
  delete next.countries
  delete next.cities
  delete next.placeNames
  delete next.placeGroupIds
  emit('change', next)
}
</script>

<style scoped>
.pl {
  width: min(380px, calc(100vw - 48px));
  display: grid;
  gap: 10px;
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

.pl-search {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 11px;
  font-size: 13px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 8px;
  outline: none;
}

.pl-search:focus-visible,
.pl-tab:focus-visible,
.pl-clear:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}
</style>
