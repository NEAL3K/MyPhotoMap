<template>
  <div class="ds-root">
    <Transition name="ds-fade" appear>
      <div class="ds-backdrop" aria-hidden="true" v-on="overlay"></div>
    </Transition>
    <Transition name="ds-pop" appear>
      <div ref="panelEl" class="ds-panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1" :style="{ width: `min(${width}px, calc(100vw - 32px))` }">
        <h2 :id="titleId" class="ds-title">{{ title }}</h2>
        <div class="ds-body"><slot /></div>
        <div class="ds-foot"><slot name="footer" /></div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
/**
 * 通用的模态对话框外壳：遮罩、居中的面板、标题、正文和底部按钮区（具名插槽 footer）。
 * 相册设置、确认删除共用。打开时焦点进面板（initialFocus 指定先落在哪个元素上），Tab 只在面板里循环；
 * Esc 或点遮罩关闭（busy 时不关）；关闭后焦点回到打开前的元素。固定键，不进快捷键设置。
 */
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'

import { useOverlayDismiss } from '../../composables/overlayDismiss'

const overlay = useOverlayDismiss(onBackdrop)
const props = withDefaults(defineProps<{
  title: string
  width?: number
  busy?: boolean
  /** 打开后先聚焦的元素的选择器；没写或没找到时聚焦面板里第一个可聚焦的元素 */
  initialFocus?: string
}>(), { width: 520, busy: false })

const emit = defineEmits<{ (e: 'close'): void }>()

const titleId = `ds-title-${useId()}`
const panelEl = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'

function focusables(): HTMLElement[] {
  return Array.from(panelEl.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    .filter((el) => el.offsetParent !== null && el.tabIndex >= 0 && !el.closest('[inert]'))
}

function onBackdrop() {
  if (!props.busy) emit('close')
}

function onKey(e: KeyboardEvent) {
  // 上层确认框打开时，底下的窗口仍挂着全局监听，不能再拦截 Tab 或 Esc。
  if (panelEl.value?.closest('[inert]')) return
  if (e.key === 'Escape') {
    // 对话框在最上层：Esc 只关它，不顺带关掉下面的东西
    e.stopPropagation()
    e.preventDefault()
    if (!props.busy) emit('close')
    return
  }
  if (e.key !== 'Tab') return
  const list = focusables()
  if (!list.length) {
    e.preventDefault()
    return
  }
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (!panelEl.value?.contains(active)) {
    e.preventDefault()
    first.focus()
  } else if (e.shiftKey && (active === first || active === panelEl.value)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

onMounted(async () => {
  const a = document.activeElement as HTMLElement | null
  opener = a && a !== document.body ? a : null
  window.addEventListener('keydown', onKey, true)
  await nextTick()
  const target = (props.initialFocus && panelEl.value?.querySelector<HTMLElement>(props.initialFocus)) || focusables()[0] || panelEl.value
  target?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  if (opener && opener.isConnected) opener.focus({ preventScroll: true })
})
</script>

<style scoped>
.ds-backdrop {
  position: fixed;
  inset: 0;
  z-index: 62;
  background: rgba(20, 16, 10, 0.3);
}

:global(.dark .ds-backdrop) {
  background: rgba(0, 0, 0, 0.55);
}

.ds-panel {
  position: fixed;
  z-index: 63;
  top: 50%;
  left: 50%;
  translate: -50% -50%;
  box-sizing: border-box;
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--p-line);
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(40, 30, 10, 0.22);
  outline: none;
}

:global(.dark .ds-panel) {
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
}

.ds-title {
  margin: 0;
  padding: 22px 28px 0;
  font-size: 20px;
  font-weight: 600;
}

.ds-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 28px 4px;
  overscroll-behavior: contain;
}

.ds-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px 28px 22px;
}

/* 底部按钮：插槽里的按钮用 .ds-btn（可加 primary / danger） */
.ds-foot :deep(.ds-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 16px;
  font-size: 14px;
  color: var(--p-text);
  background: transparent;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.ds-foot :deep(.ds-btn:hover:not(:disabled)) {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.ds-foot :deep(.ds-btn.primary) {
  color: #fffaf0;
  background: var(--sg-accent);
  border-color: var(--sg-accent);
}

:global(.dark .ds-foot .ds-btn.primary) {
  color: #1a1610;
}

.ds-foot :deep(.ds-btn.primary:hover:not(:disabled)) {
  filter: brightness(1.06);
}

.ds-foot :deep(.ds-btn.danger) {
  color: #fff8f5;
  background: #b4472c;
  border-color: #b4472c;
}

:global(.dark .ds-foot .ds-btn.danger) {
  color: #1a100c;
  background: #e48a6c;
  border-color: #e48a6c;
}

.ds-foot :deep(.ds-btn.danger:hover:not(:disabled)) {
  filter: brightness(1.06);
}

.ds-foot :deep(.ds-btn:disabled) {
  opacity: 0.45;
  cursor: default;
}

.ds-foot :deep(.ds-btn:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.ds-fade-enter-active,
.ds-fade-leave-active {
  transition: opacity 0.2s ease;
}

.ds-fade-enter-from,
.ds-fade-leave-to {
  opacity: 0;
}

.ds-pop-enter-active,
.ds-pop-leave-active {
  transition: opacity 0.2s ease, transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.ds-pop-enter-from,
.ds-pop-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

html[data-motion='low'] .ds-fade-enter-active,
html[data-motion='low'] .ds-fade-leave-active,
html[data-motion='low'] .ds-pop-enter-active,
html[data-motion='low'] .ds-pop-leave-active,
html[data-motion='low'] .ds-foot :deep(.ds-btn) {
  transition: none;
}
</style>
