<template>
  <div ref="rootEl" class="layout-menu">
    <button ref="btnEl" type="button" class="tool-btn" :aria-expanded="open" aria-haspopup="menu"
      :aria-label="ui('画布排布：{0}，点击更换', currentLabel)" @click="toggle">
      <span>{{ ui('排布 · {0}', currentLabel) }}</span>
      <svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" class="menu" role="menu" :aria-label="ui('画布排布方式')" @keydown="onMenuKey">
      <button v-for="m in LAYOUT_MODES" :key="m.key" type="button" class="item" role="menuitemradio"
        :aria-checked="m.key === modelValue" @click="pick(m.key)">
        <span class="dot" aria-hidden="true"></span>
        <span>{{ m.label }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册内页抬头的「排布」切换：选一种画布分团方式（按天 / 按时段 / 按地点 / 按镜头 / 按焦段）。
 * 点开后还要再选一项，属于多步操作：用文字按钮，不配快捷键。
 */
import { computed, nextTick, ref } from 'vue'
import { LAYOUT_MODES } from '../../utils/albumDays'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import type { LayoutMode } from './types'

const props = defineProps<{ modelValue: LayoutMode }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: LayoutMode): void }>()

const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)
const btnEl = ref<HTMLElement | null>(null)
usePopoverDismiss(open, rootEl, btnEl)

const currentLabel = computed(() => LAYOUT_MODES.find((m) => m.key === props.modelValue)?.label ?? ui('按天'))

async function toggle() {
  open.value = !open.value
  if (!open.value) return
  await nextTick()
  // 打开后把焦点放到当前项，键盘直接上下选
  rootEl.value?.querySelector<HTMLElement>('.item[aria-checked="true"]')?.focus()
}

function pick(m: LayoutMode) {
  if (m !== props.modelValue) emit('update:modelValue', m)
  open.value = false
  btnEl.value?.focus()
}

function onMenuKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const items = Array.from(rootEl.value?.querySelectorAll<HTMLElement>('.item') ?? [])
  const i = items.indexOf(document.activeElement as HTMLElement)
  const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
  items[next]?.focus()
}
</script>

<style scoped src="../toolbarMenu.css"></style>
<style scoped>
.item {
  height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.item:hover {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: transparent;
}

.item[aria-checked='true'] .dot {
  background: #d49a2a;
}
</style>
