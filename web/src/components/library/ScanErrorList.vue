<template>
  <div class="se-list">
    <ul v-if="items.length" class="se-scroll">
      <li v-for="item in items" :key="item.rel" class="se-item">
        <span class="se-file" v-tooltip="display(item.path)">{{ display(item.rel) }}</span>
        <span class="se-why">{{ item.reason }}</span>
        <button type="button" class="se-link" :aria-label="`打开位置：${display(item.rel)}`" @click="reveal(item.rel)">打开位置</button>
      </li>
    </ul>
    <div class="se-foot">
      <span role="status">{{ message || hint }}</span>
      <button type="button" class="se-link" :disabled="!items.length" @click="copy">复制列表</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { LibraryInfo } from './types'

type Item = { rel: string; path: string; reason: string }

const props = defineProps<{ library: LibraryInfo }>()

const items = ref<Item[]>([])
const total = ref(0)
const loading = ref(true)
const message = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0

const hint = computed(() => {
  if (loading.value) return '读取中…'
  if (total.value > items.value.length) return `只列出前 ${items.value.length.toLocaleString()} 个。重新扫描时会再试一次`
  return '重新扫描时会再试一次'
})

const isWindows = computed(() => /^([A-Za-z]:|\/\/)/.test(props.library.root ?? ''))
const display = (p: string) => (isWindows.value ? p.replace(/\//g, '\\') : p)

function say(text: string) {
  message.value = text
  clearTimeout(timer)
  timer = setTimeout(() => (message.value = ''), 3000)
}

async function load() {
  const current = ++seq
  try {
    const res = await fetch(`/api/libraries/scan-errors?root=${encodeURIComponent(props.library.root ?? '')}`)
    const data = await res.json()
    if (!res.ok) throw new Error(data?.error || String(res.status))
    if (current !== seq) return
    items.value = data.items
    total.value = data.total
    message.value = ''
  } catch (e) {
    if (current === seq) message.value = `读取失败：${(e as Error).message}`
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
    if (!res.ok) say(`打开失败：${(await res.json().catch(() => null))?.error || res.status}`)
  } catch (e) {
    say(`打开失败：${(e as Error).message}`)
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(items.value.map((i) => `${display(i.path)}\t${i.reason}`).join('\n'))
    say(`已复制 ${items.value.length.toLocaleString()} 个文件的路径和原因`)
  } catch {
    say('复制失败')
  }
}

// 图库信息每次重新读取都是新对象：扫描结束、搬家之后跟着刷新明细
watch(() => props.library, load, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))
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

.se-item {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 2px 6px 2px 10px;
  border-bottom: 1px solid var(--ui-border);
  content-visibility: auto;
  contain-intrinsic-size: auto 37px;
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

/* 和列表一样预留滚动条位置，「复制列表」与「打开位置」右边缘对齐 */
.se-foot {
  overflow: hidden;
  scrollbar-gutter: stable;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 2px 6px 2px 10px;
  color: var(--ui-text-muted);
}

.se-link {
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

.se-link:disabled {
  opacity: 0.5;
  cursor: default;
}

.se-link:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: -2px;
}
</style>
