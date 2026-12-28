<template>
  <div ref="row" class="album-sub">
    <p class="excerpt"><span ref="line">{{ firstLine }}</span></p>
    <button v-if="truncated" ref="trigger" type="button" class="read" :aria-label="ui('全文')"
      :aria-expanded="open" :aria-controls="open ? panelId : undefined" @click="expand">
      <span>
        {{ ui('全文') }}
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </span>
    </button>
    <div v-if="open" :id="panelId" class="description-card" :style="{ translate: pull ? '0 ' + pull + 'px' : undefined }">
      <div class="grip" aria-hidden="true" @pointerdown="startPull" @pointermove="movePull"
        @pointerup="endPull" @pointercancel="endPull" @lostpointercapture="endPull"></div>
      <button type="button" class="close" :aria-label="ui('收起说明')" @click="close">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
        {{ ui('收起') }}
      </button>
      <div class="reading" :class="{ more, scrolling }">
        <div ref="body" class="description-body" role="region" :aria-label="ui('相册说明')" tabindex="0"
          @scroll="onScroll">{{ text }}</div>
      </div>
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
const more = ref(false)
const scrolling = ref(false)
let timer: ReturnType<typeof setTimeout>

function updateEnd() {
  const el = body.value
  more.value = !!el && el.scrollHeight - el.clientHeight - el.scrollTop > 1
}

function onScroll() {
  updateEnd()
  scrolling.value = true
  clearTimeout(timer)
  timer = setTimeout(() => { scrolling.value = false }, 700)
}

// 只在手柄上捕获指针，正文保留浏览器的滚动、选字与复制。
const pull = ref(0)
let drag: { id: number; y: number; threshold: number } | undefined

function startPull(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || drag) return
  const grip = e.currentTarget as HTMLElement
  grip.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, y: e.clientY, threshold: Math.min(70, grip.parentElement!.offsetHeight * 0.23) }
}

function movePull(e: PointerEvent) {
  if (drag?.id === e.pointerId) pull.value = Math.max(0, e.clientY - drag.y)
}

function endPull(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return
  if (e.type === 'pointerup' && e.clientY - drag.y > drag.threshold) close()
  drag = undefined
  pull.value = 0
}

// 比较单行原宽和未扣除按钮的整行宽度，否则放宽窗口后按钮本身会让文字继续溢出。
function measure() {
  if (!row.value || !line.value) return
  truncated.value = firstLine.value !== props.text ||
    line.value.getBoundingClientRect().width > row.value.getBoundingClientRect().width
  if (!truncated.value) open.value = false
  updateEnd()
}

let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(measure)
  observer.observe(row.value!)
  document.fonts.addEventListener('loadingdone', measure)
  measure()
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  observer.disconnect()
  document.fonts.removeEventListener('loadingdone', measure)
})
watch(() => props.text, () => {
  if (body.value) body.value.scrollTop = 0
  measure()
}, { flush: 'post' })

watch(body, (el, previous) => {
  if (previous) observer.unobserve(previous)
  if (el) observer.observe(el)
  clearTimeout(timer)
  scrolling.value = false
  drag = undefined
  pull.value = 0
  updateEnd()
}, { flush: 'post' })

function close() {
  if (!open.value) return false
  open.value = false
  nextTick(() => trigger.value?.focus({ preventScroll: true }))
  return true
}

async function expand() {
  open.value = true
  await nextTick()
  body.value?.focus({ preventScroll: true })
}

defineExpose({ close })
</script>

<style scoped>
.album-sub {
  min-width: 0;
  flex: 1 1 0;
  max-width: 460px;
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

.album-sub:has(.description-card) > :is(.excerpt, .read) {
  visibility: hidden;
}

.close:hover,
.read:hover span {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

button:focus-visible,
.description-body:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

/* 阅读层脱离抬头的排版，画布仍用原来的全屏尺寸和视野。左下角留给设置。 */
.description-card {
  --paper: #faf8f3;
  position: fixed;
  inset: var(--album-head-bottom) auto 0 0;
  width: clamp(320px, 24vw, 360px);
  display: flex;
  flex-direction: column;
  padding: 3px 10px 58px 26px;
  border-right: 1px solid var(--p-line);
  background: var(--paper);
  color: var(--p-text);
  box-shadow: 4px 0 16px rgb(0 0 0 / 5%);
  overflow: hidden;
  animation: reveal 0.16s ease-out;
}

html.dark .description-card {
  --paper: #171715;
  color: #dedbd2;
  border-color: rgb(255 255 255 / 8%);
}

.grip {
  display: none;
}

.close {
  position: relative;
  align-self: flex-end;
  gap: 5px;
  min-width: 58px;
  height: 44px;
  padding: 0 8px;
  margin-right: 6px;
  color: #885b1d;
}

html.dark .close {
  color: #dfc599;
}

.close svg {
  transform: rotate(90deg);
}

.reading {
  position: relative;
  flex: 1;
  min-height: 0;
}

.reading.more::after {
  content: '';
  position: absolute;
  inset: auto 6px 0 0;
  height: min(38px, 25%);
  background: linear-gradient(transparent, var(--paper));
  pointer-events: none;
}

.description-body {
  height: 100%;
  padding: 4px 14px 24px 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  user-select: text;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 15px;
  line-height: 1.8;
}

.description-body::-webkit-scrollbar {
  width: 4px;
}

.description-body::-webkit-scrollbar-button {
  display: none;
}

.description-card:hover .description-body::-webkit-scrollbar-thumb,
.scrolling .description-body::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: color-mix(in srgb, var(--p-muted) 70%, transparent);
}

@media (max-width: 900px) {
  .album-sub {
    flex-basis: 100%;
  }

  .read {
    height: 44px;
    margin-block: -14px -9px;
    padding-top: 5px;
  }
}

@media (max-width: 640px) {
  .description-card {
    inset: auto 0 0;
    width: auto;
    height: var(--reading-sheet);
    border-right: none;
    border-top: 1px solid var(--p-line);
    padding: 0 10px 58px 20px;
    box-shadow: 0 -4px 14px rgb(0 0 0 / 6%);
  }

  .close svg {
    transform: none;
  }

  .grip {
    position: absolute;
    inset: 0 0 auto;
    height: 44px;
    display: grid;
    place-items: center;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .grip::before {
    content: '';
    width: 38px;
    height: 4px;
    border-radius: 4px;
    background: var(--p-muted);
    opacity: 0.6;
    pointer-events: none;
  }
}

/* 矮屏把正文放在设置按钮右侧，给末行留足滚动空间。 */
@media (max-height: 480px) {
  .description-card {
    padding-bottom: 6px;
    padding-left: 64px;
  }
}

@media (max-width: 640px) and (max-height: 400px) {
  .grip {
    height: 32px;
  }

  .close {
    position: absolute;
    top: 0;
    right: 4px;
  }

  .reading {
    margin: 32px calc(var(--read-width) + 12px) 0 0;
  }

  .description-body {
    padding-block: 0 12px;
  }
}

@media (prefers-reduced-motion: no-preference) {
  html:not([data-motion='low']) .description-card:not(:has(.grip:active)) {
    transition: translate 0.14s ease-out;
  }
}

@keyframes reveal {
  from { opacity: 0; }
}

html[data-motion='low'] .description-card {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .description-card { animation: none; }
}
</style>
