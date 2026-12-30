<template>
  <form class="search" role="search" @submit.prevent="emit('submit', text.trim())">
    <button type="submit" class="icon" :aria-label="ui('搜索')" :disabled="disabled">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 4.5 4.5" /></svg>
    </button>
    <input ref="input" v-model="text" type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" :maxlength="current.max"
      :aria-label="ui(current.label)" :placeholder="ui(current.hint)" :disabled="locked" @keydown.esc.stop="onEscape" />
    <button v-if="text" type="button" class="icon small" :aria-label="ui('清空')" :disabled="locked" @click="clear">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
    </button>
    <template v-if="searchKind === 'clip'">
      <input ref="upload" hidden type="file" accept="image/jpeg,image/png,image/webp" @change="choose" />
      <button type="button" class="icon small" v-tooltip.bottom="ui('以图搜图')" :aria-label="ui('以图搜图')" :disabled="disabled" @click="upload?.click()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11V7a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h5M3 16l5-4 3 2.5M9.5 9a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0z" /><circle cx="16.5" cy="16.5" r="3" /><path d="m19 19 2.5 2.5" /></svg>
      </button>
    </template>
    <SegmentedControl v-model="searchKind" class="kinds" :options="options" :disabled="locked" :aria-label="ui('搜索类型')" @change="input?.focus()" />
    <button type="button" class="icon filter" v-tooltip.bottom="ui('筛选')" :aria-label="filterLabel(filterCount)" :aria-expanded="filterOpen"
      :class="{ active: filterCount }" :disabled="filterDisabled" @click="emit('filter')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8" /><circle cx="9" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="11" cy="18" r="2" /></svg>
      <span v-if="filterCount" class="n" aria-hidden="true">{{ filterCount }}</span>
    </button>
  </form>
</template>

<script setup lang="ts">
/** 顶部栏的搜索框：三种搜索类型、以图搜图和筛选入口。只收集输入，怎么查由外面决定 */
import { computed, ref } from 'vue'
import { filterLabel, ui } from '../../composables/uiText'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { searchKind, type SearchKind } from './searchBox'

withDefaults(defineProps<{
  /** 暂时不能提交，仍可输入 */
  disabled?: boolean
  /** 正在补齐分析，不能改 */
  locked?: boolean
  filterOpen?: boolean
  filterCount?: number
  filterDisabled?: boolean
}>(), { filterCount: 0 })
const emit = defineEmits<{ submit: [text: string]; clear: []; image: [file: File]; filter: []; escape: [] }>()
const text = defineModel<string>({ required: true })

// 长度上限与各自的接口一致
const kinds = {
  clip: { name: '画面', label: '按画面找图', hint: '如傍晚在海边散步的人', max: 512 },
  ocr: { name: '照片文字', label: '按字找图', hint: '如茶馆', max: 256 },
  name: { name: '文件名', label: '按文件名找图', hint: '如 IMG_2041', max: 255 },
} as const satisfies Record<SearchKind, object>
const current = computed(() => kinds[searchKind.value])
const options = computed(() => (Object.keys(kinds) as SearchKind[]).map(value => ({ value, label: ui(kinds[value].name) })))

const input = ref<HTMLInputElement>()
const upload = ref<HTMLInputElement>()
function choose() {
  const file = upload.value?.files?.[0]
  if (!file) return
  upload.value!.value = ''
  emit('image', file)
}
function clear() {
  text.value = ''
  emit('clear')
  input.value?.focus({ preventScroll: true })
}
function onEscape(e: KeyboardEvent) {
  if (e.isComposing || e.repeat) return
  e.preventDefault()
  emit('escape')
}
</script>

<style scoped>
.search {
  flex: 1;
  min-width: 0;
  max-width: 1010px;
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
  border-color: var(--gray-muted);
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
  opacity: 0.85;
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
  color: var(--gray-text);
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.icon.small {
  width: 32px;
  color: var(--gray-muted);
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

.filter[aria-expanded='true'],
.filter.active {
  color: var(--sg-accent);
}

.n {
  position: absolute;
  top: 0;
  right: 0;
  min-width: 15px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--sg-accent);
  color: var(--gray-bg);
  font-size: 11px;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 分段按钮的滑块由组件自己量，这里只给顶部栏的配色和尺寸 */
.kinds {
  position: relative;
  flex: none;
  display: inline-flex;
  padding: 2px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--gray-bg) 94%, #000);
}

.kinds :deep(.seg-thumb) {
  position: absolute;
  left: 0;
  border-radius: 7px;
  background: var(--gray-panel);
  box-shadow: 0 1px 3px rgb(0 0 0 / 18%);
  opacity: 0;
}

html.dark .kinds :deep(.seg-thumb) {
  background: var(--gray-hover);
}

.kinds :deep(.seg-thumb.is-on) {
  opacity: 1;
}

.kinds :deep(.seg-thumb.is-anim) {
  transition: transform 0.2s ease, width 0.2s ease;
}

.kinds :deep(.seg-btn) {
  position: relative;
  height: 32px;
  padding: 0 11px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--gray-muted);
  font: inherit;
  font-size: 15px;
  white-space: nowrap;
  cursor: pointer;
}

.kinds :deep(.seg-btn.active),
.kinds :deep(.seg-btn:hover) {
  color: var(--gray-text);
}

.kinds :deep(.seg-btn:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

@media (max-width: 930px) {
  .kinds :deep(.seg-btn) {
    padding: 0 6px;
    font-size: 14px;
  }
}

@media (max-width: 800px) {
  .search {
    flex: none;
    width: 100%;
    max-width: none;
    gap: 1px;
  }
}

@media (max-width: 560px) {
  input {
    font-size: 14px;
  }

  .icon,
  .icon.small {
    width: 32px;
  }

  .kinds :deep(.seg-btn) {
    padding: 0 3px;
    font-size: 13px;
  }
}

html[data-motion='low'] .search,
html[data-motion='low'] .kinds :deep(.seg-thumb) {
  transition: none;
}
</style>
