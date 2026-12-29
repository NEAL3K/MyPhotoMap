<template>
  <form ref="form" class="pe-search" :class="{ 'pe-center': center }" role="search" @submit.prevent="search" @keydown.esc="finishCenter">
    <span v-if="center" class="pe-center-title">{{ ui('中心') }}</span>
    <RowMenu v-if="options?.amap && options.google && (!center || editing)" class="pe-provider"
      :choice-label="ui('搜索服务')" :items="providers" />
    <input ref="inputRef" @click="beginCenter" v-model="text" @focus="beginCenter" type="text" maxlength="60" spellcheck="false" enterkeyhint="search"
      :placeholder="coordinates ? ui('地名或坐标') : typed ? ui('搜索或输入地名') : ui('搜索地名')" :aria-label="center ? ui('中心坐标或地名') : ui('搜索地名')" />
    <button type="submit" class="pe-icon" :aria-label="ui('搜索')" v-tooltip.bottom="ui('搜索')" :disabled="(!q && !center) || searching">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
    </button>
  </form>

  <div v-if="!center || searching || searchError || searched" ref="listRef" class="pe-cands" role="group" :aria-label="ui('地名')">
    <div v-for="s in rows" :key="s.kind" class="pe-cand-group" :data-kind="s.kind" role="group" :aria-label="s.title">
      <div class="pe-gsec-title" aria-hidden="true">{{ s.title }}</div>
      <div v-for="{ c, fav, label } in s.items" :key="c.key" class="pe-cand-row" :class="{ on: isOn(c) }">
        <button type="button" class="pe-cand" :aria-pressed="isOn(c)" @click="choose(c)">
          <span class="pe-cand-name">{{ label }}<span v-if="c.auto" class="pe-auto-tag">{{ ui('自动') }}</span></span>
          <span class="pe-cand-meta">{{ c.meta }}</span>
        </button>
        <!-- 实心：已经是常用地点，点开它的设置；空心：设为常用地点；没有坐标的空着，名字和说明仍对齐 -->
        <button v-if="fav" type="button" class="pe-icon pe-star is-on" :aria-label="isEnglish ? `Open favorite “${fav.name}”` : `打开常用地点「${fav.name}」`" v-tooltip="ui('打开常用地点')" @click="emit('open-favorite', fav.id)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path :d="STAR" /></svg>
        </button>
        <button v-else-if="favorites && c.lat != null && c.name" type="button" class="pe-icon pe-star"
          :aria-label="isEnglish ? `Add “${c.name}” to favorites` : `把「${c.name}」设为常用地点`" v-tooltip="ui('设为常用地点')" @click="emit('star', c)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path :d="STAR" /></svg>
        </button>
        <span v-else-if="favorites" class="pe-star-gap"></span>
      </div>
      <button v-if="s.more" type="button" class="pe-link pe-fold" :aria-expanded="s.open"
        :aria-label="(s.open ? ui('收起') : ui('更多')) + (isEnglish ? ' ' : '') + s.title" @click="toggleGroup(s, $event)">{{ s.open ? ui('收起') : ui('更多') }}</button>
    </div>
    <slot v-if="!q" name="after-groups" />

    <p v-if="searching" class="pe-hint" role="status">{{ ui('搜索中…') }}</p>
    <p v-else-if="searchError" class="pe-hint pe-err" role="alert">{{ placeFailure('搜索失败', searchError) }}</p>
    <template v-else-if="searched">
      <p v-for="w in searched.warnings" :key="w" class="pe-hint pe-err">{{ w }}</p>
      <p v-if="!searched.results.length" class="pe-hint" role="status">{{ ui('没有找到') }}</p>
    </template>
    <div v-if="$slots.default && !q && !center" class="pe-links">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
import { placeFailure } from './placeText'
/** 搜索框和地名列表。输入时先在已有的地名里找，按回车或点搜索才向高德、Google 请求。当前选中的始终可见 */
import { computed, nextTick, ref, watch, onBeforeUnmount } from 'vue'
import { foldChoices, pickerGroups, nameChoice, searchOptions, type SearchProvider, searchPlaces, webChoice, type FavoritePlace, type PlaceChoice } from '../../../utils/placesApi'
import { useSearchPoint } from './placeMap'
import { usePlaceWrites } from './placeWrites'
import { parseCenter } from './coordinates'
import RowMenu from '../../library/RowMenu.vue'
import { STAR } from './star'

const props = defineProps<{
  scope: string | number
  coordinates?: boolean
  center?: string
  sections: (q: string) => PlaceChoice[][]
  limits?: Partial<Record<PlaceChoice['kind'], number>>
  selected: PlaceChoice | null
  /** 只用名字、不用坐标：同名的算同一个 */
  byName?: boolean
  /** 可以直接用输入的文字当地名；值是这一项右侧的说明 */
  typed?: { meta: string }
  /** 每行右侧用星标出是不是常用地点；不传就没有星 */
  favorites?: FavoritePlace[]
  originals?: Map<string, string[]>
}>()
const emit = defineEmits<{ (e: 'pick', c: PlaceChoice): void; (e: 'star', c: PlaceChoice): void; (e: 'open-favorite', id: number): void }>()

// 翻页后让当前名字留在可见范围内。窄屏整页滚动时不移动页面。
const listRef = ref<HTMLElement | null>(null)
watch(() => props.selected?.key, () => {
  const list = listRef.value
  const row = list?.querySelector('.pe-cand-row.on')
  if (!list || !row || list.scrollHeight <= list.clientHeight) return
  const box = list.getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  if (rect.top < box.top) list.scrollTop += rect.top - box.top
  else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom
}, { flush: 'post' })

const form = ref<HTMLFormElement | null>(null)
const editing = ref(false)
const point = useSearchPoint()
const options = ref<Awaited<ReturnType<typeof searchOptions>>>()
const manual = ref<SearchProvider>()
const provider = computed(() => manual.value ?? options.value?.provider)
let ready: Promise<void>
let requestId = 0
watch(() => props.scope, () => {
  manual.value = undefined
  options.value = undefined
})
// 只在地图停下后向本机查询默认服务商；改过选择后，本组内保留。
watch([() => props.scope, () => point()?.lat, () => point()?.lng], (_, __, cleanup) => {
  const id = ++requestId
  if (manual.value) return
  const timer = window.setTimeout(() => {
    ready = searchOptions(point()).then(r => {
      if (id === requestId) options.value = r
    }).catch(() => {})
  }, options.value ? 200 : 0)
  cleanup(() => clearTimeout(timer))
}, { immediate: true, flush: 'post' })
const providers = computed(() => (['amap', 'google'] as const).map(id => ({
  id, label: id === 'amap' ? ui('高德') : 'Google', checked: provider.value === id, action: () => switchProvider(id),
})))
function switchProvider(id: SearchProvider) {
  inputRef.value?.focus()
  if (provider.value === id) return
  manual.value = id
  if (q.value) void search()
}
function choose(c: PlaceChoice) {
  emit('pick', c)
  finishCenter()
}
const writeSignal = usePlaceWrites()
function outside(e: Event) {
  // 暂停编辑时，焦点移到重试按钮或点遮罩都不代表结束坐标输入。
  if (writeSignal()?.aborted) return
  const node = e.target as Node
  if (!form.value?.contains(node) && !listRef.value?.contains(node)) finishCenter()
}
function beginCenter() {
  if (!props.center || editing.value) return
  editing.value = true
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside, true)
}
function stopListening() {
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside, true)
}
function finishCenter() {
  if (!editing.value) return
  stopListening()
  editing.value = false
  reset()
  inputRef.value?.blur()
}
onBeforeUnmount(stopListening)

const query = ref('')
const text = computed({
  get: () => props.center && !editing.value ? props.center : query.value,
  set: value => { query.value = value },
})
const q = computed(() => query.value.trim())
const inputRef = ref<HTMLInputElement | null>(null)
const expanded = ref(new Set<PlaceChoice['kind']>())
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

function isOn(c: PlaceChoice) {
  const selected = props.selected
  if (!selected) return false
  // 不同时间的参考组可以同名，各自对应一个光点。
  if (!props.byName || c.kind === 'reference' || selected.kind === 'reference') return c.key === selected.key
  return c.name === selected.name
}
const rows = computed(() => {
  const sections = [...props.sections(q.value), searched.value?.results ?? []]
  const named = sections.some((s) => s.some((c) => c.name === q.value))
  if (props.typed && q.value && !named) sections.push([{ ...nameChoice(q.value), meta: props.typed.meta }])
  // 选中的不在里面时补在最前面；和别的选项算同一个地点时，留下选中的那个
  if (props.selected && !sections.some((s) => s.some(isOn))) sections.unshift([props.selected])
  const groups = pickerGroups(sections, !!props.byName, props.favorites ?? [], props.originals ?? new Map())
  return foldChoices(groups, q.value ? {} : props.limits ?? {}, expanded.value, isOn)
})

async function toggleGroup(group: typeof rows.value[number], event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const section = button.closest('.pe-cand-group')!
  const before = new Set(section.querySelectorAll('.pe-cand'))
  if (group.open) expanded.value.delete(group.kind)
  else expanded.value.add(group.kind)
  await nextTick()
  // 展开后可以直接从第一条新增的地名开始用键盘选，收起后回到原按钮。
  const first = [...section.querySelectorAll<HTMLButtonElement>('.pe-cand')].find(row => !before.has(row))
  if (group.open) section.scrollIntoView({ block: 'nearest' })
  // 唯一多出的地名已选中时，收起后不再需要「更多」。
  const target = first ?? (button.isConnected ? button : section.querySelector<HTMLButtonElement>('.on .pe-cand'))
  if (!target) return
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'nearest' })
}

function revealFar() {
  const section = listRef.value?.querySelector<HTMLElement>('[data-kind="far"]')
  if (!section) return
  section.querySelector<HTMLButtonElement>('.pe-cand')?.focus({ preventScroll: true })
  section.scrollIntoView({ block: 'nearest' })
}

async function search() {
  if (!q.value) {
    beginCenter()
    inputRef.value?.focus()
    return
  }
  if (props.coordinates) {
    const p = parseCenter(q.value)
    if (p === 'invalid') {
      searchError.value = '坐标不正确'
      return
    }
    if (p) return choose({ ...nameChoice(''), ...p })
  }
  const mine = ++token
  searching.value = true
  searchError.value = ''
  try {
    searched.value = null
    await ready
    if (mine !== token) return
    if (!provider.value) throw new Error('无法读取地图服务设置')
    const r = await searchPlaces(q.value, provider.value)
    if (mine === token) searched.value = { results: r.results.map(webChoice), warnings: r.warnings }
  } catch (e: any) {
    if (mine === token) searchError.value = e?.message || String(e)
  } finally {
    if (mine === token) searching.value = false
  }
}

function reset() {
  if (listRef.value) listRef.value.scrollTop = 0
  query.value = ''
  expanded.value.clear()
}
defineExpose({ reset, revealFar, query: q, hasQuery: () => !!q.value, focus: () => inputRef.value?.focus() })
</script>
