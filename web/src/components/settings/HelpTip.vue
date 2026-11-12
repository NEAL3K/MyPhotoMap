<template>
  <button ref="btnRef" type="button" class="help-tip-btn" aria-label="说明" :aria-describedby="visible ? id : undefined"
    @mouseenter="onEnter" @mouseleave="hide" @focus="show" @blur="hide" @click.prevent="toggle">?</button>
  <Teleport to="body">
    <div v-if="visible" :id="id" ref="tipRef" class="help-tip-bubble" role="tooltip" :style="styles">
      <p v-for="(line, i) in lines" :key="i">{{ line }}</p>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { computePosition, flip, shift, offset, autoUpdate } from '@floating-ui/dom'

const props = defineProps<{ text: string | string[] }>()
const lines = computed(() => (Array.isArray(props.text) ? props.text : [props.text]))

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
function toggle() {
  visible.value = !visible.value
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
    placement: 'top',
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

.help-tip-bubble {
  /* 气泡 Teleport 到 body，不在对话框内，字体要单独指定 */
  font-family: var(--font-kaiti);
  position: fixed;
  z-index: 1100;
  max-width: 260px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-bg);
  color: var(--ui-text);
  font-size: 12px;
  line-height: 1.5;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(10px);
  pointer-events: none;
  animation: help-tip-in 0.12s ease;
}

.help-tip-bubble p {
  margin: 0;
}

.help-tip-bubble p + p {
  margin-top: 3px;
}

@keyframes help-tip-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

html[data-motion='low'] .help-tip-bubble {
  animation: none;
  backdrop-filter: none;
}

html[data-motion='low'] .help-tip-btn {
  transition: none;
}
</style>
