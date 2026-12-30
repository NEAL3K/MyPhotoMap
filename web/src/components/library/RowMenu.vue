<template>
  <div class="rm-wrap" @keydown="onChoiceKey">
    <button ref="btnRef" type="button" class="rm-btn" :class="{ open }" :disabled="disabled"
      :aria-label="choiceLabel ? choiceLabel + (isEnglish ? ', ' : '，') + current : ui('更多操作')" aria-haspopup="menu" :aria-expanded="open" @click.stop="toggle">
      <slot v-if="$slots.trigger" name="trigger" />
      <template v-else-if="choiceLabel">
        {{ current }}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
      </template>
      <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <circle cx="5.5" cy="12" r="1.6" />
        <circle cx="12" cy="12" r="1.6" />
        <circle cx="18.5" cy="12" r="1.6" />
      </svg>
    </button>
    <!-- 选择菜单在表单内保留焦点关系，用顶层浮窗避开滚动区域的裁切。 -->
    <Teleport to="body" :disabled="!!choiceLabel">
      <div v-if="open" ref="popRef" class="settings-dialog rm-pop" :class="pageText" role="menu" :aria-label="choiceLabel"
        :popover="choiceLabel ? 'manual' : undefined" @click.stop>
        <template v-for="(it, idx) in items" :key="it.id ?? idx">
          <div v-if="it.divider" class="rm-sep" role="separator"></div>
          <div v-else-if="it.heading" class="rm-heading" role="presentation">{{ uiLabel(it.heading) }}</div>
          <div v-else-if="it.hint" class="rm-hint" role="presentation">{{ it.hint }}</div>
          <span v-else class="tip-host rm-item-host" v-tooltip.left="it.disabled ? it.disabledTip : ''">
            <button type="button" :role="choiceLabel ? 'menuitemradio' : 'menuitem'" :aria-checked="choiceLabel ? !!it.checked : undefined"
              :tabindex="choiceLabel ? -1 : undefined" class="rm-item"
              :class="{ danger: it.danger, checked: it.checked, 'rm-start': initialFocusId != null && it.id === initialFocusId }" :disabled="it.disabled"
              :aria-label="it.group ? ui('{0}：{1}{2}', uiLabel(it.group), uiLabel(it.label ?? ''), it.checked ? ui('，当前') : '') : undefined"
              @click="pick(it)">
              <span class="rm-label">{{ uiLabel(it.label ?? '') }}</span>
              <svg v-if="it.checked" viewBox="0 0 16 16" width="13" height="13" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3.5 8.5l3 3 6-6.5" />
              </svg>
            </button>
            <HelpTip v-if="it.help" :text="it.help" inline />
          </span>
        </template>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ui, uiLabel, isEnglish } from '../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HelpTip from '../settings/HelpTip.vue'
import { usePageText } from '../page/pageText'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'

export type RowMenuItem = {
  id?: string
  divider?: boolean
  hint?: string
  help?: string
  /** 小标题：下面几项属于同一组 */
  heading?: string
  /** 所属小标题的文字，读屏时和名称一起念 */
  group?: string
  label?: string
  action?: () => void
  danger?: boolean
  checked?: boolean
  disabled?: boolean
  disabledTip?: string
}

const props = defineProps<{
  items: RowMenuItem[]
  /** 单选时按钮显示当前项，菜单里用方向键移动，确认后再切换。 */
  choiceLabel?: string
  /** 单选时还没有当前项，按钮上显示的文字 */
  placeholder?: string
  /** 未选时菜单打开的位置，只移动焦点，不改变选择。 */
  initialFocusId?: string
  upward?: boolean
  disabled?: boolean
}>()

const pageText = usePageText()
const btnRef = ref<HTMLButtonElement>()
const popRef = ref<HTMLElement>()
const open = ref(false)

const current = computed(() => props.items.find(it => it.checked)?.label ?? props.placeholder ?? '')

function onChoiceKey(e: KeyboardEvent) {
  if (!props.choiceLabel || props.disabled) return
  const active = document.activeElement
  const row = active?.closest('.rm-item-host')
  if (row && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    const target = row.querySelector<HTMLButtonElement>(e.key === 'ArrowRight' ? '.help-tip-btn' : '.rm-item')
    if (target && target !== active) {
      e.preventDefault()
      target.focus()
      return
    }
  }
  if (e.key === 'Tab' && open.value) {
    close()
    btnRef.value?.focus({ preventScroll: true })
    return
  }
  const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0
  if (!step && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  if (!open.value) {
    open.value = true
    return
  }
  const buttons = [...(popRef.value?.querySelectorAll<HTMLButtonElement>('.rm-item:enabled') ?? [])]
  if (!buttons.length) return
  const i = buttons.findIndex(b => b === active || b.parentElement === row)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (i + step + buttons.length) % buttons.length
  buttons[next]?.focus({ preventScroll: true })
  buttons[next]?.scrollIntoView({ block: 'nearest' })
}

function toggle() {
  if (props.disabled) return
  open.value = !open.value
}

function close() {
  open.value = false
}

function pick(it: RowMenuItem) {
  if (it.disabled || !it.action) return
  close()
  btnRef.value?.focus({ preventScroll: true })
  it.action()
}

async function place() {
  const anchor = btnRef.value
  const pop = popRef.value
  if (!anchor || !pop) return
  const { x, y } = await computePosition(anchor, pop, {
    strategy: 'fixed',
    placement: props.upward ? 'top-end' : props.choiceLabel ? 'bottom-start' : 'bottom-end',
    middleware: [offset(4), flip({ padding: 10 }), shift({ padding: 10 })],
  })
  Object.assign(pop.style, { left: `${x}px`, top: `${y}px` })
}

let stopFloat: (() => void) | undefined
watch(open, async (v) => {
  stopFloat?.()
  stopFloat = undefined
  if (!v) return
  await nextTick()
  if (!open.value) return
  if (props.choiceLabel && popRef.value) {
    popRef.value.showPopover?.()
    const pop = popRef.value
    const target = pop.querySelector<HTMLButtonElement>('.checked') ?? pop.querySelector<HTMLButtonElement>('.rm-start:enabled')
    target?.focus({ preventScroll: true })
    if (props.initialFocusId != null && target) pop.scrollTop = target.offsetTop - (pop.clientHeight - target.offsetHeight) / 2
  }
  if (btnRef.value && popRef.value) stopFloat = autoUpdate(btnRef.value, popRef.value, place)
  if (props.choiceLabel) popRef.value?.querySelector('.checked')?.scrollIntoView({ block: 'nearest' })
})

function onDocPointer(e: PointerEvent) {
  if (!open.value) return
  const t = e.target as Node
  if (btnRef.value?.contains(t) || popRef.value?.contains(t)) return
  close()
}

function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !open.value || popRef.value?.querySelector('.help-tip-bubble')) return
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
.rm-wrap {
  display: inline-flex;
  flex-shrink: 0;
}

.rm-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--sd-r-ctl);
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.rm-btn:hover:not(:disabled),
.rm-btn.open {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.rm-btn.open {
  border-color: var(--ui-border-accented);
}

.rm-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.rm-btn:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

html[data-motion='low'] .rm-btn {
  transition: none;
}
</style>

<style>
.rm-pop {
  position: fixed;
  z-index: 1200;
  min-width: 176px;
  max-width: 320px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid #d6d0c3;
  background: #faf8f3;
  color: var(--ui-text);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08);
  font-family: var(--sd-font, var(--font-kaiti));
}

html.dark .rm-pop {
  border-color: #3d3d42;
  background: #28282c;
  color: #ececee;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
}

.rm-pop[popover] {
  inset: auto;
  margin: 0;
  min-width: 124px;
}

/* 选项多时在菜单里滚动；带说明的菜单不滚，否则说明会被裁掉 */
.rm-pop[popover]:not(:has(.help-tip-btn)) {
  max-height: min(320px, calc(100vh - 20px));
  overflow-y: auto;
  scrollbar-width: thin;
}

.rm-item-host {
  display: flex;
  align-items: center;
  width: 100%;
}

.rm-item-host:has(.help-tip-btn) .rm-item {
  min-width: 0;
  white-space: normal;
  line-height: 1.4;
}

.rm-item-host .help-tip-btn {
  flex: none;
  margin: 0 8px 0 4px;
}

.rm-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: calc(var(--pf-btn, 13px) + 19px);
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: var(--pf-btn, 13px);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}

.rm-item:hover:not(:disabled) {
  background: rgba(127, 127, 127, 0.14);
}

.rm-item:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.rm-item:disabled {
  opacity: 0.45;
  cursor: default;
}

.rm-item.danger {
  color: #b4472c;
}

html.dark .rm-item.danger {
  color: #e48a6c;
}

.rm-item.danger:hover:not(:disabled) {
  background: rgba(180, 71, 44, 0.1);
}

html.dark .rm-item.danger:hover:not(:disabled) {
  background: rgba(228, 138, 108, 0.14);
}

.rm-label {
  flex: 1;
}

.rm-sep {
  height: 1px;
  margin: 4px 6px;
  background: rgba(127, 127, 127, 0.22);
}

.rm-heading {
  padding: 6px 10px 2px;
  font-size: var(--pf-sub, 12px);
  line-height: 1.4;
  color: var(--ui-text-muted);
}

.rm-hint {
  padding: 2px 10px 6px;
  font-size: var(--pf-sub, 12px);
  line-height: 1.4;
  color: var(--ui-text-muted);
}
</style>
