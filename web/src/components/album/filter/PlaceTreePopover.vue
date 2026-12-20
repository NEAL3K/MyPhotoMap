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

    <!-- 行政区划：国家 -> 城市 -> 地名 -->
    <div v-if="tab === 'tree'" class="pl-list" role="group" aria-label="按国家、城市、地名选择">
      <p v-if="!filteredTree.length" class="pl-empty">没有匹配的地点。</p>
      <div v-for="co in filteredTree" :key="co.name" class="pl-node">
        <div class="pl-row">
          <button
            v-if="co.cities?.length"
            type="button"
            class="pl-caret"
            :aria-expanded="isOpen(`c:${co.name}`)"
            :aria-label="`${isOpen(`c:${co.name}`) ? '收起' : '展开'} ${co.name}`"
            @click="toggleOpen(`c:${co.name}`)"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="{ open: isOpen(`c:${co.name}`) }"><path d="M9 6l6 6-6 6" /></svg>
          </button>
          <span v-else class="pl-caret-gap"></span>
          <label class="pl-check" :class="{ dim: co.count === 0 && !isCountryChecked(co.name) }">
            <input
              type="checkbox"
              :checked="isCountryChecked(co.name)"
              :disabled="co.count === 0 && !isCountryChecked(co.name)"
              @change="toggleCountry(co.name)"
            />
            <span class="pl-name" v-tooltip.overflow="co.name">{{ co.name }}</span>
            <span class="pl-n">{{ co.count }}</span>
          </label>
        </div>

        <div v-if="isOpen(`c:${co.name}`) && co.cities?.length" class="pl-children">
          <div v-for="ci in co.cities" :key="`${co.name}:${ci.name}`" class="pl-node">
            <div class="pl-row">
              <button
                v-if="ci.places?.length"
                type="button"
                class="pl-caret"
                :aria-expanded="isOpen(`ci:${co.name}:${ci.name}`)"
                :aria-label="`${isOpen(`ci:${co.name}:${ci.name}`) ? '收起' : '展开'} ${ci.name}`"
                @click="toggleOpen(`ci:${co.name}:${ci.name}`)"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="{ open: isOpen(`ci:${co.name}:${ci.name}`) }"><path d="M9 6l6 6-6 6" /></svg>
              </button>
              <span v-else class="pl-caret-gap"></span>
              <label class="pl-check" :class="{ dim: ci.count === 0 && !isCityChecked(ci.name) }">
                <input
                  type="checkbox"
                  :checked="isCityChecked(ci.name)"
                  :disabled="ci.count === 0 && !isCityChecked(ci.name)"
                  @change="toggleCity(ci.name)"
                />
                <span class="pl-name" v-tooltip.overflow="ci.name">{{ ci.name }}</span>
                <span class="pl-n">{{ ci.count }}</span>
              </label>
            </div>

            <div v-if="isOpen(`ci:${co.name}:${ci.name}`) && ci.places?.length" class="pl-children">
              <div v-for="pl in ci.places" :key="`${ci.name}:${pl.name}`" class="pl-row">
                <span class="pl-caret-gap"></span>
                <label class="pl-check" :class="{ dim: pl.count === 0 && !isPlaceChecked(pl.name) }">
                  <input
                    type="checkbox"
                    :checked="isPlaceChecked(pl.name)"
                    :disabled="pl.count === 0 && !isPlaceChecked(pl.name)"
                    @change="togglePlace(pl.name)"
                  />
                  <span class="pl-name" v-tooltip.overflow="pl.name">{{ pl.name }}</span>
                  <span class="pl-n">{{ pl.count }}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 地点组标签页 -->
    <div v-else class="pl-list" role="group" aria-label="按地点组选择">
      <p v-if="!filteredGroups.length" class="pl-empty">没有匹配的地点组。</p>
      <label
        v-for="g in filteredGroups"
        :key="g.id"
        class="pl-check pl-group-row"
        :class="{ dim: g.count === 0 && !isGroupChecked(g.id) }"
      >
        <input
          type="checkbox"
          :checked="isGroupChecked(g.id)"
          :disabled="g.count === 0 && !isGroupChecked(g.id)"
          @change="toggleGroup(g.id)"
        />
        <span class="pl-group-txt">
          <span class="pl-name" v-tooltip.overflow="g.label">{{ g.label }}</span>
          <span v-if="groupSub(g)" class="pl-sub">{{ groupSub(g) }}</span>
        </span>
        <span class="pl-n">{{ g.count }}</span>
      </label>
    </div>

    <p class="pl-tip">各层级均可勾选；多项之间满足任一即可。</p>
  </div>
</template>

<script setup lang="ts">
/**
 * 地点编辑浮层：可搜索；「行政区划」（国家 → 城市 → 地名三层树，任意层可勾选）与「地点组」双标签页。
 * 各层级之间是「或者」，0 张的选项变灰不可选（已勾选的仍可取消）。
 */
import { computed, reactive, ref } from 'vue'
import type { PhotoFilter, PlaceGroupFacet, PlaceNode } from '../../../utils/suggestionsApi'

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

function isOpen(key: string): boolean {
  if (query.value.trim()) return true
  if (key in openMap) return openMap[key]
  // 默认展开第一个国家，方便一眼看到结构
  if (key.startsWith('c:') && props.countries[0]?.name === key.slice(2)) return true
  return false
}

function toggleOpen(key: string) {
  openMap[key] = !isOpen(key)
}

const filteredTree = computed<PlaceNode[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.countries
  const out: PlaceNode[] = []
  for (const co of props.countries) {
    const coHit = co.name.toLowerCase().includes(q)
    const cities = (co.cities ?? [])
      .map((ci) => {
        const ciHit = ci.name.toLowerCase().includes(q)
        const places = ci.places.filter((p) => p.name.toLowerCase().includes(q))
        if (coHit || ciHit || places.length) {
          return { ...ci, places: coHit || ciHit ? ci.places : places }
        }
        return null
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
    if (coHit || cities.length) out.push({ ...co, cities: coHit ? co.cities : cities })
  }
  return out
})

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

const isCountryChecked = (v: string) => !!props.filter.countries?.includes(v)
const isCityChecked = (v: string) => !!props.filter.cities?.includes(v)
const isPlaceChecked = (v: string) => !!props.filter.placeNames?.includes(v)
const isGroupChecked = (id: number) => !!props.filter.placeGroupIds?.includes(id)

function toggleList<T extends string | number>(key: 'countries' | 'cities' | 'placeNames' | 'placeGroupIds', val: T) {
  const cur = (props.filter[key] ?? []) as T[]
  const nextArr = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val]
  const next: PhotoFilter = { ...props.filter }
  if (nextArr.length) (next as any)[key] = nextArr
  else delete next[key]
  emit('change', next)
}

const toggleCountry = (v: string) => toggleList('countries', v)
const toggleCity = (v: string) => toggleList('cities', v)
const togglePlace = (v: string) => toggleList('placeNames', v)
const toggleGroup = (id: number) => toggleList('placeGroupIds', id)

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
.pl-clear:focus-visible,
.pl-caret:focus-visible,
.pl-check input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.pl-list {
  max-height: 300px;
  overflow-y: auto;
  display: grid;
  gap: 2px;
  padding-right: 4px;
  overscroll-behavior: contain;
}

.pl-node {
  display: grid;
  gap: 1px;
}

.pl-children {
  padding-left: 20px;
  display: grid;
  gap: 1px;
}

.pl-row {
  display: flex;
  align-items: center;
  gap: 2px;
}

.pl-caret {
  flex: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 5px;
  cursor: pointer;
}

.pl-caret:hover {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.pl-caret svg {
  transition: transform 0.14s ease;
}

.pl-caret svg.open {
  transform: rotate(90deg);
}

.pl-caret-gap {
  flex: none;
  width: 24px;
}

.pl-check {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 6px;
  font-size: 13px;
  color: var(--p-text);
  border-radius: 6px;
  cursor: pointer;
}

.pl-check:hover:not(.dim) {
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.pl-check.dim {
  opacity: 0.42;
  cursor: default;
}

.pl-check input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--sg-accent);
}

html.dark .pl-check input {
  color-scheme: dark;
}

.pl-group-row {
  padding: 4px 8px;
}

.pl-group-txt {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.pl-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pl-sub {
  flex: none;
  font-size: 12px;
  color: var(--p-muted);
}

.pl-n {
  flex: none;
  margin-left: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.pl-empty,
.pl-tip {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--p-muted);
}

html[data-motion='low'] .pl-caret svg {
  transition: none;
}
</style>
