<template>
  <div ref="menuEl" class="am" role="menu" :aria-label="label ?? ui('相册菜单')" :style="pos" @keydown="onKey" @contextmenu.prevent>
    <button v-for="it in items" :key="it.key" type="button" class="am-item" :class="{ danger: it.danger }" role="menuitem"
      @mouseenter="focusItem($event)" @click="emit('select', it.key)">
      {{ it.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 通用的弹出菜单：在一个坐标处（右键点的位置，或某个按钮的下沿）弹出一列选项。
 * 由上层用 v-if 控制出现；点外面、按 Esc、滚动、窗口失焦都会关闭（emit close），选了某项 emit select。
 * 键盘：上下键（Home / End）在项之间移动，回车执行，Esc 关闭；这些是固定的，不进快捷键设置。
 * 关闭后焦点回到打开前的位置（只有键盘操作时才还，鼠标点别处不抢焦点）。
 */
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

export interface AlbumMenuItem {
  key: string
  label: string
  danger?: boolean // 删除这类有破坏性的操作，用警示色
}

const props = withDefaults(defineProps<{
  items: AlbumMenuItem[]
  /** 弹出位置，视口坐标 */
  x: number
  y: number
  /** right：菜单右边缘对齐 x（挂在按钮下方时用）；left：左边缘对齐 x（右键位置） */
  align?: 'left' | 'right'
  label?: string
}>(), { align: 'left' })

const emit = defineEmits<{ (e: 'select', key: string): void; (e: 'close'): void }>()

const menuEl = ref<HTMLElement | null>(null)
const pos = ref<Record<string, string>>({ left: `${props.x}px`, top: `${props.y}px`, visibility: 'hidden' })
let opener: HTMLElement | null = null

const MARGIN = 8

// 量出菜单的实际尺寸后再摆放，保证整个菜单留在窗口里
function place() {
  const el = menuEl.value
  if (!el) return
  const { width, height } = el.getBoundingClientRect()
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  let left = props.align === 'right' ? props.x - width : props.x
  let top = props.y
  left = Math.max(MARGIN, Math.min(left, vw - width - MARGIN))
  top = Math.max(MARGIN, Math.min(top, vh - height - MARGIN))
  pos.value = { left: `${left}px`, top: `${top}px` }
}

function itemEls(): HTMLElement[] {
  return Array.from(menuEl.value?.querySelectorAll<HTMLElement>('.am-item') ?? [])
}

function focusItem(e: Event) {
  ;(e.currentTarget as HTMLElement).focus({ preventScroll: true })
}

function onKey(e: KeyboardEvent) {
  e.stopPropagation() // 菜单打开时，按键只给菜单，不触发页面别处的快捷键
  const list = itemEls()
  if (!list.length) return
  const i = list.indexOf(document.activeElement as HTMLElement)
  let next = -1
  if (e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % list.length
  else if (e.key === 'ArrowUp') next = i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = list.length - 1
  else if (e.key === 'Tab') {
    e.preventDefault()
    close(true)
    return
  } else return // 回车交给按钮本身的点击
  e.preventDefault()
  list[next]?.focus({ preventScroll: true })
}

let closed = false
function close(restoreFocus: boolean) {
  if (closed) return
  closed = true
  if (restoreFocus && opener && opener.isConnected) opener.focus({ preventScroll: true })
  emit('close')
}

// Esc 在捕获阶段处理并拦下，不会顺带触发别处的 Esc（如关闭查看器）
function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  e.preventDefault()
  close(true)
}

function onPointerDown(e: PointerEvent) {
  if (menuEl.value && !menuEl.value.contains(e.target as Node)) close(false)
}

const onDismiss = () => close(false)

onMounted(async () => {
  const a = document.activeElement as HTMLElement | null
  opener = a && a !== document.body ? a : null
  await nextTick()
  place()
  await nextTick() // 摆好位置、不再隐藏之后才能聚焦
  itemEls()[0]?.focus({ preventScroll: true })
  document.addEventListener('keydown', onDocKey, true)
  document.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('wheel', onDismiss, { capture: true, passive: true })
  window.addEventListener('scroll', onDismiss, true)
  window.addEventListener('resize', onDismiss)
  window.addEventListener('blur', onDismiss)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDocKey, true)
  document.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('wheel', onDismiss, true)
  window.removeEventListener('scroll', onDismiss, true)
  window.removeEventListener('resize', onDismiss)
  window.removeEventListener('blur', onDismiss)
})
</script>

<style scoped>
.am {
  position: fixed;
  z-index: 55;
  min-width: 136px;
  box-sizing: border-box;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 1px solid var(--p-line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--p-bg) 94%, transparent);
  backdrop-filter: blur(14px);
  color: var(--p-text);
  box-shadow: 0 12px 32px rgba(40, 30, 10, 0.16);
  animation: am-in 0.16s ease-out both;
}

html.dark .am {
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
}

@keyframes am-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}

.am-item {
  height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.am-item {
  outline: none;
}

.am-item:hover,
.am-item:focus-visible {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.am-item:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: -2px;
}

.am-item.danger {
  color: #b4472c;
}

html.dark .am-item.danger {
  color: #e48a6c;
}

html[data-motion='low'] .am {
  animation: none;
  backdrop-filter: none;
  background: var(--p-bg);
}
</style>
