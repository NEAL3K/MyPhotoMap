<template>
  <div ref="rootEl" class="layout-menu">
    <button ref="btnEl" type="button" class="tool-btn" :aria-expanded="open" aria-haspopup="menu"
      :aria-label="`画布排布：${currentLabel}，点击更换`" v-tooltip.bottom="'更换画布的分团方式'" @click="toggle">
      <span>排布 · {{ currentLabel }}</span>
      <svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" class="menu" role="menu" aria-label="画布排布方式" @keydown="onMenuKey">
      <button v-for="m in LAYOUT_MODES" :key="m.key" type="button" class="item" role="menuitemradio"
        :aria-checked="m.key === modelValue" @click="pick(m.key)">
        <span class="dot" aria-hidden="true"></span>
        <span>{{ m.label }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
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

const currentLabel = computed(() => LAYOUT_MODES.find((m) => m.key === props.modelValue)?.label ?? '按天')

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

<style scoped>
.layout-menu {
  position: relative;
  flex: none;
}

/* 抬头右侧的文字按钮（排布、筛选共用样式，各写一份以保持组件独立） */
.tool-btn {
  height: 32px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.tool-btn:hover,
.tool-btn[aria-expanded='true'] {
  border-color: color-mix(in srgb, var(--p-text) 40%, transparent);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.tool-btn:focus-visible,
.item:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

.chev {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--p-muted);
  transition: transform 0.2s ease;
}

.tool-btn[aria-expanded='true'] .chev {
  transform: rotate(180deg);
}

.menu {
  position: absolute;
  z-index: 20;
  top: calc(100% + 8px);
  right: 0;
  min-width: 132px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 1px solid var(--p-line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--p-bg) 94%, transparent);
  backdrop-filter: blur(14px);
  box-shadow: 0 12px 32px rgba(40, 30, 10, 0.16);
  animation: menu-in 0.16s ease-out both;
}

:global(html.dark) .menu {
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
}

@keyframes menu-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}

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

html[data-motion='low'] .tool-btn,
html[data-motion='low'] .chev {
  transition: none;
}

html[data-motion='low'] .menu {
  animation: none;
  backdrop-filter: none;
}
</style>
