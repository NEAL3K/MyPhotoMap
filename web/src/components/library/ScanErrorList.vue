<template>
  <div class="se-list">
    <!-- 表头在滚动区域之外，列表滚动时不跟着走。提示放在表头里，免得像又一个文件名 -->
    <div class="se-head">
      <span class="se-head-file">
        {{ isEnglish ? 'File' : '文件' }}
        <span role="status" class="se-note" :class="{ 'is-err': failure }">{{ note }}</span>
      </span>
      <span>{{ ui('原因') }}</span>
      <button type="button" class="se-link" :disabled="!items.length" @click="copy">{{ copyLabel || ui('复制列表') }}</button>
    </div>
    <ul v-if="items.length" class="se-scroll">
      <li v-for="item in items" :key="item.rel" class="se-item">
        <span class="se-file" v-tooltip="display(item.path)">{{ display(item.rel) }}</span>
        <span class="se-why">{{ uiLabel(item.reason) }}</span>
        <button type="button" class="se-link" :aria-label="ui('打开位置：{0}', display(item.rel))" @click="reveal(item.rel)">{{ ui('打开位置') }}</button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { ui, uiLabel, isEnglish } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { LibraryInfo } from './types'

type Item = { rel: string; path: string; reason: string }

const props = defineProps<{ library: LibraryInfo }>()

const items = ref<Item[]>([])
const total = ref(0)
const loading = ref(true)
const failure = ref('')
const copyLabel = ref('')
let failureTimer: ReturnType<typeof setTimeout> | undefined
let copyTimer: ReturnType<typeof setTimeout> | undefined
let seq = 0

const note = computed(() => {
  if (failure.value) return failure.value
  if (loading.value) return ui('读取中…')
  if (total.value > items.value.length) return ui('只列出前 {0} 个', items.value.length.toLocaleString())
  return ''
})

const isWindows = computed(() => /^([A-Za-z]:|\/\/)/.test(props.library.root ?? ''))
const display = (p: string) => (isWindows.value ? p.replace(/\//g, '\\') : p)

function fail(text: string) {
  failure.value = text
  clearTimeout(failureTimer)
  failureTimer = setTimeout(() => (failure.value = ''), 3000)
}

function flashCopy(text: string) {
  copyLabel.value = text
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copyLabel.value = ''), 1500)
}

async function load() {
  const current = ++seq
  try {
    const res = await fetch(`/api/libraries/scan-errors?root=${encodeURIComponent(props.library.root ?? '')}`)
    const data = await res.json()
    if (!res.ok) throw new Error(displayError(data?.error || String(res.status)))
    if (current !== seq) return
    items.value = data.items
    total.value = data.total
    failure.value = ''
  } catch (e) {
    if (current === seq) failure.value = ui('读取失败：{0}', (e as Error).message)
  } finally {
    if (current === seq) loading.value = false
  }
}

async function reveal(rel: string) {
  try {
    const res = await fetch('/api/libraries/scan-errors/reveal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: props.library.root, path: rel }),
    })
    if (!res.ok) fail(ui('打开失败：{0}', displayError((await res.json().catch(() => null))?.error || String(res.status))))
  } catch (e) {
    fail(ui('打开失败：{0}', (e as Error).message))
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(items.value.map((i) => `${display(i.path)}\t${uiLabel(i.reason)}`).join('\n'))
    flashCopy(ui('已复制'))
  } catch {
    flashCopy(ui('复制失败'))
  }
}

// 图库信息每次重新读取都是新对象：扫描结束、搬家之后跟着刷新明细
watch(() => props.library, load, { immediate: true })
onBeforeUnmount(() => {
  clearTimeout(failureTimer)
  clearTimeout(copyTimer)
})
</script>

<style scoped>
.se-list {
  margin: 4px 0 12px 18px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  overflow: hidden;
  font-size: var(--sd-fs-cap);
}

.se-scroll {
  max-height: 220px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  list-style: none;
}

/* 表头与每一行用同一套列和内边距：列对齐，「复制列表」与「打开位置」右边缘对齐 */
.se-head,
.se-item {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 76px;
  gap: 10px;
  align-items: center;
  padding: 2px 6px 2px 10px;
}

/* 和列表一样预留滚动条位置 */
.se-head {
  overflow: hidden;
  scrollbar-gutter: stable;
  background: var(--ui-bg-accented);
  color: var(--ui-text-muted);
}

.se-head-file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.se-note {
  margin-left: 8px;
}

.se-note.is-err {
  color: var(--ui-text-highlighted);
}

.se-item {
  content-visibility: auto;
  contain-intrinsic-size: auto 37px;
}

.se-item + .se-item {
  border-top: 1px solid var(--ui-border);
}

.se-file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-text-highlighted);
}

.se-why {
  color: var(--ui-text-muted);
}

.se-link {
  justify-self: end;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--sd-r-ctl);
  background: transparent;
  color: var(--ui-text-muted);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.se-link:hover:not(:disabled) {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.se-head .se-link:hover:not(:disabled) {
  background: var(--ui-border);
}

.se-link:disabled {
  opacity: 0.5;
  cursor: default;
}

.se-link:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: -2px;
}
</style>
