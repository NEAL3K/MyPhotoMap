<template>
  <div class="pp">
    <form class="pe-search pp-search" role="search" @submit.prevent="search">
      <input ref="inputRef" v-model="query" type="text" maxlength="60" spellcheck="false" enterkeyhint="search"
        :placeholder="nameOnly ? '搜索或输入地名' : '搜索地名'" aria-label="搜索地名" />
      <button type="submit" class="pp-go" aria-label="搜索" v-tooltip="'用高德或 Google 搜索'" :disabled="!q || searching">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
      </button>
    </form>

    <div class="pe-cands" role="group" aria-label="地点">
      <div v-for="c in rows" :key="c.key" class="pe-cand-row">
        <button type="button" class="pe-cand" :class="{ on: c.key === selected?.key }"
          :aria-pressed="c.key === selected?.key" @click="emit('pick', c)">
          <span class="pe-cand-name">
            <svg v-if="c.kind === 'favorite'" class="pe-cand-star" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" role="img" aria-label="常用地点">
              <path :d="STAR" />
            </svg>
            <span v-if="c.kind === 'name'" class="pe-cand-star" v-tooltip="'没有坐标，不显示在地图上'">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="没有坐标">
                <path d="M7.5 5.6A6.5 6.5 0 0 1 18.5 10.5c0 1.7-.8 3.5-1.9 5.2M14.5 18.3 12 21s-6.5-6-6.5-10.5c0-.7.1-1.4.3-2M3 3l18 18" />
              </svg>
            </span>
            <template v-if="c.kind === 'name'">只写「{{ c.name }}」</template>
            <template v-else>{{ c.name || UNNAMED_PLACE }}</template>
            <span v-if="c.kind === 'suggestion'" class="pe-auto-tag">推荐</span>
          </span>
          <span class="pe-cand-meta">{{ c.meta }}</span>
        </button>
        <button v-if="starrable && c.lat != null && c.name && c.kind !== 'favorite'" type="button" class="pe-star"
          :aria-label="`把「${c.name}」设为常用地点`" v-tooltip="'设为常用地点'" @click="emit('star', c)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
            <path :d="STAR" />
          </svg>
        </button>
      </div>
      <button v-if="!q && hiddenFavorites" type="button" class="pe-link pe-more" @click="expanded = true">更多</button>

      <p v-if="searching" class="pe-hint" role="status">搜索中…</p>
      <p v-else-if="searchError" class="pe-hint pe-err" role="alert">搜索失败：{{ searchError }}</p>
      <template v-else-if="searched">
        <p v-for="w in searched.warnings" :key="w" class="pe-hint pe-err">{{ w }}</p>
        <p v-if="!searched.results.length" class="pe-hint" role="status">没有找到</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 给照片选地点的列表。没输入时：推荐在上，常用地点在下，先列 3 个；
 * 输入时：常用地点和相册里已有的地点随输入匹配，按回车或点搜索才向高德、Google 请求。当前选中的始终可见
 */
import { computed, ref, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import {
  favoriteChoice, matchAlbumPlaces, matchFavorites, nameChoice, searchPlaces, suggestionChoice, UNNAMED_PLACE, webChoice,
  type FavoritePlace, type PlaceChoice, type PlaceSuggestion,
} from '../../../utils/placesApi'
import { STAR } from './star'

const props = defineProps<{
  suggestions: PlaceSuggestion[]
  favorites: FavoritePlace[]
  groups: PlaceGroupSummary[]
  selected: PlaceChoice | null
  /** 可以只写名字 */
  nameOnly?: boolean
  starrable?: boolean
}>()
const emit = defineEmits<{ (e: 'pick', c: PlaceChoice): void; (e: 'star', c: PlaceChoice): void }>()

const FIRST = 3
const query = ref('')
const q = computed(() => query.value.trim())
const inputRef = ref<HTMLInputElement | null>(null)
const expanded = ref(false)
const searching = ref(false)
const searchError = ref('')
const searched = ref<{ results: PlaceChoice[]; warnings: string[] } | null>(null)
let token = 0

watch(q, () => {
  token++
  searching.value = false
  searchError.value = ''
  searched.value = null
})

const hiddenFavorites = computed(() => !expanded.value && props.favorites.length > FIRST)
const rows = computed(() => {
  let list: PlaceChoice[]
  if (!q.value) {
    list = [...props.suggestions.map(suggestionChoice), ...(expanded.value ? props.favorites : props.favorites.slice(0, FIRST)).map(favoriteChoice)]
  } else {
    list = [
      ...matchFavorites(props.favorites, q.value).map(favoriteChoice),
      ...matchAlbumPlaces(props.groups, q.value),
      ...(searched.value?.results ?? []),
      ...(props.nameOnly ? [nameChoice(q.value)] : []),
    ]
  }
  const s = props.selected
  return s && !list.some((c) => c.key === s.key) ? [s, ...list] : list
})

async function search() {
  if (!q.value || searching.value) return
  const mine = ++token
  searching.value = true
  searchError.value = ''
  try {
    const r = await searchPlaces(q.value)
    if (mine === token) searched.value = { results: r.results.map(webChoice), warnings: r.warnings }
  } catch (e: any) {
    if (mine === token) searchError.value = e?.message || String(e)
  } finally {
    if (mine === token) searching.value = false
  }
}

function reset() {
  query.value = ''
  expanded.value = false
}
defineExpose({ reset, focus: () => inputRef.value?.focus() })
</script>

<style scoped>
.pp {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.pp-search {
  padding-right: 0;
  border-color: var(--ui-border-accented);
}

.pp-go {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.pp-go:disabled {
  opacity: 0.4;
  cursor: default;
}

.pp-go:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.pp-go:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}
</style>
