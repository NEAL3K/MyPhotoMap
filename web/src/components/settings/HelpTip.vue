<template>
  <button ref="btnRef" type="button" class="help-tip-btn" :class="{ rich: $slots.default }" :aria-label="label ?? ui('说明')" :aria-describedby="visible ? id : undefined"
    :aria-expanded="clickOnly ? visible : undefined"
    @mouseenter="!clickOnly && onEnter()" @mouseleave="!clickOnly && hide()" @focus="!clickOnly && show()" @blur="hide"
    @pointerdown="shownBefore = visible" @click.prevent="toggle">?</button>
  <Teleport to="body" :disabled="inline">
    <div v-if="visible" :id="id" ref="tipRef" class="help-tip-bubble app-tooltip is-on"
      :class="[pageText, { rich: $slots.default, 'tooltip-dark': localDarkTip(btnRef) }]" role="tooltip" :style="styles">
      <slot><p v-for="(line, i) in lines" :key="i">{{ line }}</p></slot>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, ref, useSlots, watch } from 'vue'
import { usePageText } from '../page/pageText'
import { localDarkTip } from '../../directives/tooltip'
import { computePosition, flip, shift, offset, autoUpdate } from '@floating-ui/dom'

/**
 * 小问号，停上去或键盘选中时显示说明，clickOnly 时只有点按才显示。说明是文字用 text，要放别的内容写在默认插槽里。
 * 气泡默认挂在 body 上，插槽里的内容用不到页面或面板自己定义的颜色变量
 */
const props = defineProps<{ text?: string | string[]; label?: string; inline?: boolean; clickOnly?: boolean }>()
const slots = useSlots()
const pageText = usePageText()
const lines = computed(() => [props.text ?? []].flat())

let uid = 0
const id = `help-tip-${Date.now().toString(36)}-${++uid}-${Math.random().toString(36).slice(2, 6)}`

const btnRef = ref<HTMLElement>()
const tipRef = ref<HTMLElement>()
const visible = ref(false)
const styles = ref<Record<string, string>>({ left: '0px', top: '0px' })
let timer: ReturnType<typeof setTimeout> | undefined
let cleanup: (() => void) | undefined

function onEnter() {
  clearTimeout(timer)
  timer = setTimeout(() => (visible.value = true), 100)
}
function show() {
  clearTimeout(timer)
  visible.value = true
}
function hide() {
  clearTimeout(timer)
  visible.value = false
}
// 点按会先触发聚焦、把提示打开，按下前的状态才决定这次是开还是关；否则触屏点一下就又收起
let shownBefore: boolean | undefined
function toggle() {
  clearTimeout(timer)
  visible.value = !(shownBefore ?? visible.value)
  shownBefore = undefined
}

// 捕获阶段拦截 Esc：只收起提示，不让设置对话框跟着关闭
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    hide()
  }
}

async function update() {
  if (!btnRef.value || !tipRef.value) return
  const { x, y } = await computePosition(btnRef.value, tipRef.value, {
    strategy: 'fixed',
    placement: slots.default ? 'bottom' : 'top',
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  })
  styles.value = { left: `${x}px`, top: `${y}px` }
}

watch(visible, async (v) => {
  cleanup?.()
  cleanup = undefined
  window.removeEventListener('keydown', onKey, true)
  if (!v) return
  window.addEventListener('keydown', onKey, true)
  await nextTick()
  if (btnRef.value && tipRef.value) {
    cleanup = autoUpdate(btnRef.value, tipRef.value, update)
  }
})

onBeforeUnmount(() => {
  clearTimeout(timer)
  cleanup?.()
  window.removeEventListener('keydown', onKey, true)
})
</script>

<style scoped>
.help-tip-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  margin-left: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  background: transparent;
  color: var(--ui-text-muted);
  font-size: 11px;
  line-height: 1;
  cursor: help;
  vertical-align: middle;
  transition: color 0.12s, border-color 0.12s;
}

.help-tip-btn:hover,
.help-tip-btn:focus-visible {
  color: var(--ui-text-highlighted, var(--ui-text));
  border-color: var(--ui-text-muted);
  outline: none;
}

/* 放内容的问号跟在一行统计后面，气泡也按内容放宽 */
.help-tip-btn.rich {
  width: 21px;
  height: 21px;
  border-color: color-mix(in srgb, currentColor 45%, transparent);
  color: inherit;
  font-size: 13px;
}

@media (min-width: 1700px) {
  .page-text .help-tip-btn {
    width: 20px;
    height: 20px;
    margin-left: 9px;
    font-size: 14px;
  }
}

.help-tip-bubble.rich {
  max-width: calc(100vw - 16px);
  padding: 14px 18px;
}

/* 气泡外观（颜色、边框、字体、阴影、层级）由全局的 .app-tooltip 提供，与 v-tooltip 共用 */
.help-tip-bubble p {
  margin: 0;
}

.help-tip-bubble p + p {
  margin-top: 3px;
}

html[data-motion='low'] .help-tip-btn {
  transition: none;
}
</style>
