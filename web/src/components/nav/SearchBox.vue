<template>
  <form class="search" role="search" @submit.prevent="submit">
    <button type="submit" class="icon" :aria-label="ui('搜索')" :disabled="disabled">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 4.5 4.5" /></svg>
    </button>
    <SearchKindMenu :model-value="searchKind" :disabled="locked" @pick="pick" />
    <SearchImage v-if="searchKind === 'image'" ref="picture" :image="image" :disabled="disabled" :locked="locked"
      @pick="emit('image', $event)" @clear="clear" @reject="emit('reject')" />
    <template v-else>
      <div ref="field" class="field" @focusout="onFocusOut">
        <input ref="input" v-model="text" type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" :maxlength="current.max"
          :aria-label="ui(current.name)" :placeholder="current.hint && ui(current.hint)" :disabled="locked"
          @click="showHistory" @input="onInput" @keydown.esc.stop="onEscape" @keydown.down="onDown" />
        <SearchHistory v-if="historyOpen" ref="history" :words="words" :disabled="disabled" @pick="search" @remove="forget(searchKind, $event)"
          @clear="clearHistory(searchKind)" @leave="input?.focus()" />
      </div>
      <button v-if="text" type="button" class="icon small" :aria-label="ui('清空')" :disabled="locked" @click="clear">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
      </button>
    </template>
    <button type="button" class="icon filter" v-tooltip.bottom="ui('筛选')" :aria-label="filterLabel(filterCount)" :aria-expanded="filterOpen"
      :class="{ active: filterCount }" :disabled="filterDisabled" @click="emit('filter')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8" /><circle cx="9" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="11" cy="18" r="2" /></svg>
    </button>
  </form>
</template>

<script setup lang="ts">
/** 顶部栏的搜索框：左边选搜索类型，右边是筛选入口。只收集输入，怎么查由外面决定 */
import { computed, nextTick, ref, watch } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { filterLabel, ui } from '../../composables/uiText'
import { SEARCH_KINDS, searchKind, type SearchKind } from './searchBox'
import { clearHistory, forget, historyOf, reloadHistory, remember } from './searchHistory'
import SearchHistory from './SearchHistory.vue'
import SearchImage from './SearchImage.vue'
import SearchKindMenu from './SearchKindMenu.vue'

withDefaults(defineProps<{
  /** 以图搜图正在用的图片 */
  image: File | null
  /** 暂时不能提交，仍可输入 */
  disabled?: boolean
  /** 正在补齐分析，不能改 */
  locked?: boolean
  filterOpen?: boolean
  filterCount?: number
  filterDisabled?: boolean
}>(), { filterCount: 0 })
const emit = defineEmits<{
  submit: [text: string]; clear: []; kind: [kind: SearchKind]; image: [file: File]
  /** 拿来的文件不是能用的图片 */
  reject: []
  filter: []; escape: []
}>()
const text = defineModel<string>({ required: true })

const current = computed(() => SEARCH_KINDS[searchKind.value])
const input = ref<HTMLInputElement>()
const picture = ref<InstanceType<typeof SearchImage>>()
async function focus() {
  await nextTick()
  if (picture.value) picture.value.focus()
  else input.value?.focus({ preventScroll: true })
}
function submit() {
  if (picture.value) picture.value.open()
  else search(text.value.trim())
}
function search(word: string) {
  historyOpen.value = false
  input.value?.focus({ preventScroll: true })
  remember(searchKind.value, word)
  emit('submit', word)
}
async function pick(kind: SearchKind) {
  const changed = kind !== searchKind.value
  if (changed) emit('kind', kind)
  await focus()
  if (changed && !text.value) showHistory()
}
async function clear() {
  emit('clear')
  await focus()
  showHistory()
}

// 搜索历史：点输入框、把字删空、没有字时换了类型就打开；开始打字、搜索、点别处、按 Esc 收起。没有历史时不打开
const words = computed(() => historyOf(searchKind.value))
const historyOpen = ref(false)
const field = ref<HTMLElement | null>(null)
const history = ref<InstanceType<typeof SearchHistory>>()
usePopoverDismiss(historyOpen, field, computed(() => input.value ?? null))
function showHistory() {
  reloadHistory()
  historyOpen.value = !!input.value && !!words.value.length
}
// 删光了：键盘删的话焦点跟着没了，放回输入框
watch(() => words.value.length, (n) => {
  if (n || !historyOpen.value) return
  historyOpen.value = false
  input.value?.focus({ preventScroll: true })
})
function onInput(e: Event) {
  if ((e.target as HTMLInputElement).value) historyOpen.value = false
  else showHistory()
}
async function onDown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  if (!historyOpen.value) showHistory()
  if (!historyOpen.value) return
  e.preventDefault()
  await nextTick()
  history.value?.focus()
}
function onFocusOut(e: FocusEvent) {
  if (e.relatedTarget && !field.value?.contains(e.relatedTarget as Node)) historyOpen.value = false
}
function onEscape(e: KeyboardEvent) {
  if (e.isComposing || e.repeat) return
  e.preventDefault()
  emit('escape')
}
</script>

<style scoped>
.search {
  position: relative;
  min-width: 0;
  box-sizing: border-box;
  height: 42px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  border: 1px solid var(--gray-line);
  border-radius: 13px;
  background: var(--gray-panel);
  transition: border-color 0.2s, background-color 0.4s;
}

.search:focus-within {
  border-color: color-mix(in srgb, var(--gray-text) 40%, transparent);
}

/* 历史按整个搜索框对齐，这一层只用来判断点的是不是外面 */
.field {
  display: contents;
}

input {
  flex: 1;
  min-width: 0;
  width: 0;
  height: 34px;
  padding: 0;
  border: 0;
  outline: 0;
  background: none;
  color: var(--gray-text);
  font: inherit;
  font-size: 16px;
  text-overflow: ellipsis;
}

input::placeholder {
  color: var(--gray-muted);
  opacity: 1;
}

.icon {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: none;
  color: color-mix(in srgb, var(--gray-text) 93%, var(--gray-bg));
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.icon svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.icon.small svg {
  width: 18px;
  height: 18px;
}

.icon:hover:not(:disabled) {
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
}

.icon:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.icon:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.filter.active {
  background: var(--gold-soft);
  color: var(--gold);
}

@media (max-width: 800px) {
  .icon {
    width: 30px;
  }
}

html[data-motion='low'] .search {
  transition: none;
}
</style>
