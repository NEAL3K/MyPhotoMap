<template>
  <form class="pe-search" role="search" @submit.prevent="search">
    <input ref="inputRef" v-model="query" type="text" maxlength="60" spellcheck="false" enterkeyhint="search"
      :placeholder="typed ? '搜索或输入地名' : '搜索地名'" aria-label="搜索地名" />
    <button type="submit" class="pe-icon" aria-label="搜索" v-tooltip.bottom="'用高德或 Google 搜索'" :disabled="!q || searching">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
    </button>
  </form>

  <div class="pe-cands" role="group" aria-label="地名">
    <div v-for="s in rows" :key="s[0].key" class="pe-cand-group">
      <div v-for="c in s" :key="c.key" class="pe-cand-row">
        <button type="button" class="pe-cand" :class="{ on: isOn(c) }" :aria-pressed="isOn(c)" @click="emit('pick', c)">
          <span class="pe-cand-name">
            <svg v-if="c.kind === 'favorite'" class="pe-cand-star" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" role="img" aria-label="常用地点"><path :d="STAR" /></svg>{{ c.name || UNNAMED_PLACE }}<span v-if="c.auto" class="pe-auto-tag">自动</span>
          </span>
          <span class="pe-cand-meta">{{ c.meta }}</span>
        </button>
        <button v-if="starrable && c.lat != null && c.name && c.kind !== 'favorite'" type="button" class="pe-icon pe-star"
          :aria-label="`把「${c.name}」设为常用地点`" v-tooltip="'设为常用地点'" @click="emit('star', c)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path :d="STAR" /></svg>
        </button>
      </div>
    </div>

    <p v-if="searching" class="pe-hint" role="status">搜索中…</p>
    <p v-else-if="searchError" class="pe-hint pe-err" role="alert">搜索失败：{{ searchError }}</p>
    <template v-else-if="searched">
      <p v-for="w in searched.warnings" :key="w" class="pe-hint pe-err">{{ w }}</p>
      <p v-if="!searched.results.length" class="pe-hint" role="status">没有找到</p>
    </template>
    <div v-if="!q" class="pe-links">
      <button v-if="more && !expanded" type="button" class="pe-link" @click="expanded = true">更多</button>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 搜索框和地名列表。输入时先在已有的地名里找，按回车或点搜索才向高德、Google 请求。当前选中的始终可见 */
import { computed, ref, watch } from 'vue'
import { nameChoice, searchPlaces, uniqueChoices, UNNAMED_PLACE, webChoice, type PlaceChoice } from '../../../utils/placesApi'
import { STAR } from './star'

const props = defineProps<{
  /** 按输入的文字和是否展开，给出几段选项 */
  sections: (q: string, expanded: boolean) => PlaceChoice[][]
  /** 有收起来的选项 */
  more?: boolean
  selected: PlaceChoice | null
  /** 只用名字、不用坐标：同名的算同一个 */
  byName?: boolean
  /** 可以直接用输入的文字当地名；值是这一项右侧的说明 */
  typed?: { meta: string }
  starrable?: boolean
}>()
const emit = defineEmits<{ (e: 'pick', c: PlaceChoice): void; (e: 'star', c: PlaceChoice): void }>()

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

const isOn = (c: PlaceChoice) => !!props.selected && (props.byName ? c.name === props.selected.name : c.key === props.selected.key)
const rows = computed(() => {
  const sections = [...props.sections(q.value, expanded.value), searched.value?.results ?? []]
  const named = sections.some((s) => s.some((c) => c.name === q.value))
  if (props.typed && q.value && !named) sections.push([{ ...nameChoice(q.value), meta: props.typed.meta }])
  // 选中的不在里面时补在最前面；和别的选项算同一个地点时，留下选中的那个
  if (props.selected && !sections.some((s) => s.some(isOn))) sections.unshift([props.selected])
  return uniqueChoices(sections, !!props.byName)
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
