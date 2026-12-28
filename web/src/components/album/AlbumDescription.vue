<template>
  <div ref="row" class="album-sub">
    <p class="excerpt"><span ref="line">{{ firstLine }}</span></p>
    <button v-if="truncated" ref="trigger" type="button" class="read"
      :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="toggle">
      <span>
        {{ open ? ui('收起') : ui('全文') }}
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </span>
    </button>
    <div v-if="open" :id="panelId" class="description-card">
      <button type="button" class="close" :aria-label="ui('收起说明')" @click="close">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg>
      </button>
      <div ref="body" class="description-body" role="region" :aria-label="ui('相册说明')" tabindex="0">{{ text }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { ui } from '../../composables/uiText'

const props = defineProps<{ text: string }>()
const firstLine = computed(() => props.text.replace(/[\r\n][\s\S]*/, '…'))
const panelId = useId()
const row = ref<HTMLElement>()
const line = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const body = ref<HTMLElement>()
const truncated = ref(false)
const open = ref(false)

// 比较单行原宽和未扣除按钮的整行宽度，否则放宽窗口后按钮本身会让文字继续溢出。
function measure() {
  if (!row.value || !line.value) return
  truncated.value = firstLine.value !== props.text ||
    line.value.getBoundingClientRect().width > row.value.getBoundingClientRect().width
  if (!truncated.value) open.value = false
}

let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(measure)
  observer.observe(row.value!)
  document.fonts.addEventListener('loadingdone', measure)
  measure()
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.fonts.removeEventListener('loadingdone', measure)
})
watch(() => props.text, () => {
  measure()
  if (body.value) body.value.scrollTop = 0
}, { flush: 'post' })

function close() {
  if (!open.value) return false
  open.value = false
  trigger.value?.focus({ preventScroll: true })
  return true
}

async function toggle() {
  if (close()) return
  open.value = true
  await nextTick()
  body.value?.focus({ preventScroll: true })
}

defineExpose({ close })
</script>

<style scoped>
.album-sub {
  --card-width: 460px;
  min-width: 0;
  flex: 1 1 0;
  max-width: var(--card-width);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  font-size: 14px;
  color: var(--p-muted);
}

.excerpt {
  margin: 0;
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}

button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  cursor: pointer;
}

.excerpt:last-child,
.read {
  margin-right: auto;
}

.read {
  width: var(--read-width);
  height: 32px;
  margin-block: -6px;
  white-space: nowrap;
}

.read span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 30px;
  border-radius: inherit;
  pointer-events: none;
}

svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.read[aria-expanded="true"] svg {
  transform: rotate(180deg);
}

.close:hover,
.read:hover span,
.read[aria-expanded="true"] span {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

button:focus-visible,
.description-body:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

/* 纵向相对抬头下沿，横向随 flex 末端的「全文」对齐。工具弹层仍在上面。 */
.description-card {
  position: absolute;
  top: calc(100% + 8px);
  width: min(var(--card-width), 100%);
  padding: 14px 46px 14px 18px;
  border: 1px solid var(--p-line);
  border-radius: 12px;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-bg) 98%, transparent);
  box-shadow: 0 10px 30px rgba(40, 30, 10, 0.16);
  animation: reveal 0.15s ease-out;
}

html.dark .description-card {
  background: rgba(35, 34, 31, 0.98);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.42);
}

.close {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 34px;
  height: 34px;
  color: var(--p-muted);
}

.close svg {
  width: 18px;
  height: 18px;
}

.description-body {
  max-height: clamp(1lh, 100dvh - var(--album-head-bottom) - 110px, 9lh);
  padding-right: 8px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  overscroll-behavior: contain;
  user-select: text;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 16px;
  line-height: 1.8;
}

@media (max-width: 900px) {
  .album-sub {
    flex-basis: 100%;
  }

  .description-card {
    left: 64px;
    max-width: calc(100% - 64px);
  }

  .read {
    height: 44px;
    margin-block: -14px -9px;
    padding-top: 5px;
  }

  .close {
    top: 2px;
    right: 2px;
    width: 44px;
    height: 44px;
  }
}

@media (max-width: 640px) {
  .description-card {
    left: clamp(0px, 100% - var(--card-width), 64px);
    max-width: 100%;
  }
}

@keyframes reveal {
  from { opacity: 0; transform: translateY(-3px); }
}

html[data-motion='low'] .description-card {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .description-card { animation: none; }
}
</style>
