<template>
  <div class="lam-wrap">
    <button ref="btnRef" type="button" class="lam-btn" :class="[danger ? 'lib-danger-link' : 'act-btn', { primary: !danger && primary, open, 'is-danger': danger }]"
      :disabled="disabled || !items.length" aria-haspopup="menu" :aria-expanded="open"
      :aria-label="ariaLabel || label" @click.stop="toggle">
      <span>{{ items.length ? label : emptyLabel }}</span>
      <svg v-if="items.length" class="lam-caret" viewBox="0 0 12 12" width="10" height="10" fill="none"
        stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.5 4.5L6 8l3.5-3.5" />
      </svg>
    </button>
    <Teleport to="body">
      <div v-if="open" ref="popRef" class="settings-dialog lam-pop" :class="pageText" role="menu" :aria-label="ariaLabel || label" @click.stop>
        <button v-for="it in items" :key="it.key" type="button" role="menuitem" class="lam-item"
          @click="pick(it.key)">
          <span class="lam-name">{{ it.label }}</span>
          <span class="lam-count">{{ it.sub !== undefined ? it.sub : ui('{0} 张', (it.count ?? 0).toLocaleString()) }}</span>
        </button>
        <template v-if="allLabel && items.length > 1">
          <div class="lam-sep" role="separator"></div>
          <button type="button" role="menuitem" class="lam-item lam-all" :class="{ 'is-danger': danger }" @click="pick('all')">
            <span class="lam-name">{{ allLabel }}</span>
          </button>
        </template>
        <p v-for="n in notes" :key="n" class="lam-note">{{ n }}</p>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePageText } from '../page/pageText'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'

export type ActionMenuItem = { key: string; label: string; count?: number; sub?: string }

const props = defineProps<{
  label: string
  items: ActionMenuItem[]
  /** 列表最下面的「全部…」一行，只有一类时不显示 */
  allLabel?: string
  /** 小字说明，例如「2 个图库为按需，不计入」 */
  notes?: string[]
  /** 没有可选项时按钮上显示的文字（按钮同时禁用） */
  emptyLabel: string
  primary?: boolean
  danger?: boolean
  disabled?: boolean
  ariaLabel?: string
  placement?: 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end'
}>()

const emit = defineEmits<{ (e: 'pick', key: string): void }>()

const pageText = usePageText()
const btnRef = ref<HTMLButtonElement>()
const popRef = ref<HTMLElement>()
const open = ref(false)

function toggle() {
  open.value = !open.value
}
function close() {
  open.value = false
}
function pick(key: string) {
  close()
  emit('pick', key)
}

async function place() {
  const anchor = btnRef.value
  const pop = popRef.value
  if (!anchor || !pop) return
  const { x, y } = await computePosition(anchor, pop, {
    strategy: 'fixed',
    placement: props.placement ?? 'top-start',
    middleware: [offset(6), flip({ padding: 10 }), shift({ padding: 10 })],
  })
  Object.assign(pop.style, { left: `${x}px`, top: `${y}px` })
}

let stopFloat: (() => void) | undefined
watch(open, async (v) => {
  stopFloat?.()
  stopFloat = undefined
  if (!v) return
  await nextTick()
  if (btnRef.value && popRef.value) stopFloat = autoUpdate(btnRef.value, popRef.value, place)
})
// 可选项变空时自动收起
watch(() => props.items.length, (n) => {
  if (n === 0) close()
})

function onDocPointer(e: PointerEvent) {
  if (!open.value) return
  const t = e.target as Node
  if (btnRef.value?.contains(t) || popRef.value?.contains(t)) return
  close()
}
function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !open.value) return
  e.stopImmediatePropagation()
  e.preventDefault()
  close()
  btnRef.value?.focus()
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey, true)
})
onBeforeUnmount(() => {
  stopFloat?.()
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey, true)
})
</script>

<style scoped>
.lam-wrap {
  display: inline-flex;
  flex-shrink: 0;
}

.lam-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.lam-caret {
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.lam-btn.open .lam-caret {
  transform: rotate(180deg);
}

html[data-motion='low'] .lam-caret {
  transition: none;
}
</style>

<style>
.lam-pop {
  position: fixed;
  z-index: 1200;
  min-width: 232px;
  max-width: 320px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid #d6d0c3;
  background: #faf8f3;
  color: var(--ui-text);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08);
  font-family: var(--sd-font, var(--font-kaiti));
}

html.dark .lam-pop {
  border-color: #3d3d42;
  background: #28282c;
  color: #ececee;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
}

.lam-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  min-height: 34px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: var(--pf-btn, 14px);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}

.lam-item:hover {
  background: rgba(127, 127, 127, 0.14);
}

.lam-item:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lam-name {
  flex: 1;
}

.lam-count {
  font-size: var(--pf-sub, 13px);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lam-all .lam-name {
  font-weight: 600;
}

.lam-all.is-danger {
  color: #b4472c;
}

html.dark .lam-all.is-danger {
  color: #e48a6c;
}

.lam-all.is-danger:hover {
  background: rgba(180, 71, 44, 0.1);
}

html.dark .lam-all.is-danger:hover {
  background: rgba(228, 138, 108, 0.14);
}

.lam-sep {
  height: 1px;
  margin: 4px 6px;
  background: rgba(127, 127, 127, 0.22);
}

.lam-note {
  margin: 0;
  padding: 6px 10px 4px;
  font-size: var(--pf-sub, 12px);
  line-height: 1.4;
  color: var(--ui-text-muted);
}
</style>
