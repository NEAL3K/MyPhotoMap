<template>
  <div ref="root" class="kind-menu">
    <button ref="btn" type="button" class="kind" aria-haspopup="menu" :aria-expanded="open" :disabled="disabled"
      :aria-label="ui('搜索类型：{0}', ui(SEARCH_KINDS[modelValue].name))" @click="toggle" @keydown.down.prevent="show">
      <span>{{ ui(SEARCH_KINDS[modelValue].name) }}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <div v-if="open" ref="list" class="list" role="menu" :aria-label="ui('搜索类型')" @keydown="onKey">
      <template v-for="k in KINDS" :key="k">
        <hr v-if="k === 'clip'" />
        <button type="button" role="menuitemradio" :aria-checked="k === modelValue" @click="pick(k)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="k === modelValue" d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          <span>{{ ui(SEARCH_KINDS[k].name) }}</span>
          <em>{{ blockedReason(k) || ui(SEARCH_KINDS[k].note) }}</em>
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 搜索框左边的类型下拉。用不了的写明原因，点它打开能处理的地方，不切换过去 */
import { nextTick, ref } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { refreshAi, useAi } from '../../composables/ai'
import { openRecognition } from '../../composables/settingsControl'
import { ui } from '../../composables/uiText'
import { SEARCH_KINDS, type SearchKind } from './searchBox'
import { blockedReason } from './searchBlocked'

defineProps<{ modelValue: SearchKind; disabled?: boolean }>()
const emit = defineEmits<{ pick: [kind: SearchKind] }>()
useAi()
const KINDS = Object.keys(SEARCH_KINDS) as SearchKind[]

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const btn = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
usePopoverDismiss(open, root, btn)

const items = () => Array.from(list.value?.querySelectorAll('button') ?? [])
async function show() {
  open.value = true
  void refreshAi()
  await nextTick()
  items().find((b) => b.ariaChecked === 'true')?.focus()
}
function toggle() {
  if (open.value) open.value = false
  else void show()
}
function pick(kind: SearchKind) {
  open.value = false
  if (blockedReason(kind)) {
    btn.value?.focus()
    openRecognition(kind === 'ocr' ? 'ocr' : 'clip')
  } else emit('pick', kind)
}
function onKey(e: KeyboardEvent) {
  const all = items()
  const i = all.indexOf(document.activeElement as HTMLButtonElement)
  const next = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]
  if (e.key === 'Tab') open.value = false
  if (next === undefined) return
  e.preventDefault()
  all[next].focus()
}
</script>

<style scoped>
.kind-menu {
  position: relative;
  flex: none;
  margin-right: 8px;
}

button {
  border: 0;
  border-radius: 9px;
  color: var(--gray-text);
  font: inherit;
  cursor: pointer;
}

svg {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.kind {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px 0 11px;
  background: color-mix(in srgb, var(--gray-text) 9%, transparent);
  font-size: 16px;
  white-space: nowrap;
  transition: background-color 0.2s;
}

.kind:hover:not(:disabled),
.kind[aria-expanded='true'] {
  background: color-mix(in srgb, var(--gray-text) 15%, transparent);
}

.kind:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.list {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 1;
  display: grid;
  gap: 2px;
  box-sizing: border-box;
  width: max-content;
  min-width: 380px;
  padding: 8px;
  border: 1px solid var(--gray-line);
  border-radius: 13px;
  background: var(--gray-panel);
  font-size: 17px;
  box-shadow: 0 14px 40px rgb(0 0 0 / 22%);
}

html.dark .list {
  box-shadow: 0 14px 40px #0008;
}

.list button {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  padding: 0 14px 0 10px;
  background: none;
  text-align: left;
  white-space: nowrap;
}

.list button:hover,
.list button:focus {
  outline: none;
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.list button:focus-visible {
  outline: 2px solid var(--sg-accent);
}

em {
  margin-left: auto;
  padding-left: 28px;
  color: var(--gray-muted);
  font-size: 15px;
  font-style: normal;
}

hr {
  width: calc(100% - 20px);
  margin: 5px 10px;
  border: 0;
  border-top: 1px solid var(--gray-line);
}

@media (max-width: 800px) {
  .kind-menu {
    margin-right: 4px;
  }

  .kind {
    padding: 0 5px 0 8px;
    font-size: 15px;
  }

  .list {
    left: -36px;
    min-width: 0;
    width: calc(100vw - 24px);
    max-width: 420px;
  }

  em {
    overflow: hidden;
    padding-left: 10px;
    text-overflow: ellipsis;
  }
}

html[data-motion='low'] .kind {
  transition: none;
}
</style>
