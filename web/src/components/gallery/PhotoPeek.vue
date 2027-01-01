<template>
  <Teleport to="body">
    <Transition name="peek-hint">
      <div v-if="hint" class="peek-hint">{{ hintText[0] }}<kbd>{{ keyLabel(keyOf('gallery.peek')) }}</kbd>{{ hintText[1] }}</div>
    </Transition>
    <div v-if="photo" ref="overlay" class="peek-overlay" :class="{ expanded: !box }"
      role="dialog" aria-modal="true" :aria-label="photo.title || ui('放大')" tabindex="-1"
      @click="close" @wheel.prevent @contextmenu.prevent>
      <div ref="frame" class="peek-frame" :style="frameStyle">
        <div :key="index" class="peek-media">
          <img v-if="photo.thumbnailUrl" :src="photo.thumbnailUrl" alt="" />
          <img v-if="source" :src="source" decoding="async" alt="" class="detail" :class="{ ready }"
            @load="ready = true" @error="failed = true" />
          <LiveVideo v-if="photo.isLivePhoto && !videoFailed" muted loop :src="liveVideoUrl(photo.id)"
            :class="{ ready: playing }" @playing="playing = true" @fail="videoFailed = true" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { keyLabel, keyOf, matches } from '../../composables/shortcuts'
import { ui } from '../../composables/uiText'
import { useMotion } from '../../composables/motion'
import { liveVideoUrl } from '../../utils/liveVideo'
import LiveVideo from './LiveVideo.vue'
import { rawRatio } from './groupMetrics'
import { screenSource } from './useImagePreload'
import { canHint, countHint, peekKey, type PeekItem } from './photoPeek'

const props = defineProps<{
  host?: HTMLElement | null
  items: () => PeekItem[]
  reveal: (item: PeekItem) => HTMLElement | null | Promise<HTMLElement | null>
  blocked?: boolean
}>()

const { isLow } = useMotion()
const overlay = ref<HTMLElement>()
const frame = ref<HTMLElement>()
const box = shallowRef<DOMRect | null>(null)
const index = ref(0)
const list = shallowRef<PeekItem[]>([])
const photo = computed(() => list.value[index.value]?.photo)
const failed = ref(false)
const ready = ref(false)
const playing = ref(false)
const videoFailed = ref(false)
const source = computed(() => screenSource(photo.value, failed.value) ?? undefined)
const frameStyle = computed(() => {
  const r = box.value
  if (!r) return { '--ratio': rawRatio(photo.value!) }
  return { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }
})

let closing = false
let moved = false
function show(at: number) {
  index.value = at
  ready.value = failed.value = playing.value = videoFailed.value = false
}

async function open(el: HTMLElement) {
  const items = props.items()
  const at = items.findIndex(item => item.photo.id === el.dataset.pid && item.part === el.dataset.part)
  if (at < 0) return
  countHint(true)
  moved = false
  box.value = el.getBoundingClientRect()
  list.value = items
  show(at)
  await nextTick()
  overlay.value?.focus({ preventScroll: true })
  frame.value?.getBoundingClientRect() // 先按原位排好，再过渡到窗口中央
  box.value = null
}

async function close() {
  if (closing || !photo.value) return
  closing = true
  const el = await props.reveal(list.value[index.value])
  if (el && frame.value) {
    box.value = el.getBoundingClientRect()
    await nextTick()
    await Promise.allSettled(frame.value?.getAnimations().map(a => a.finished) ?? [])
    if (el.isConnected && overlay.value) {
      el.focus({ preventScroll: true })
      if (moved && !isLow.value) el.animate([
        { outline: '3px solid #e0a63a', outlineOffset: '-3px', offset: 0.12 },
        { outline: '3px solid transparent', outlineOffset: '-3px' },
      ], { duration: 1700, easing: 'ease-out' })
    }
  }
  list.value = []
  closing = false
}

// 按键时重新命中鼠标下的卡片：滚轮滚动或虚拟列表换行时，鼠标可能一直没动。
let x = -1
let y = -1
let tabbing = false
function underPointer() {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-pid]')
  return el && props.host?.contains(el) ? el : null
}
function blocked() {
  return !!props.blocked || !!document.querySelector('[role=dialog], [role=menu], [role=listbox], dialog[open]')
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Tab') {
    tabbing = true
    hideHint()
  }
  const openNow = !!photo.value
  if (!openNow && e.key !== ' ' && !matches(e, 'gallery.peek')) return
  const el = openNow ? null : underPointer()
  const action = peekKey(e, { open: openNow, blocked: !openNow && blocked(), tabbing, overPhoto: !!el })
  if (action === 'pass') return
  hideHint()
  if (closing) return
  if (action === 'open' && el) void open(el)
  else if (action === 'close') void close()
  else if (typeof action === 'number' && list.value[index.value + action]) {
    moved = true
    show(index.value + action)
  }
}

const hint = ref(false)
const hintText = computed(() => ui('按{0}放大').split('{0}'))
let restTimer = 0
let hideTimer = 0
function hideHint() {
  clearTimeout(restTimer)
  clearTimeout(hideTimer)
  hint.value = false
}
function onMove(e: PointerEvent) {
  tabbing = false
  x = e.clientX
  y = e.clientY
  if (photo.value || (!hint.value && !canHint())) return
  clearTimeout(restTimer)
  if (e.buttons || e.pointerType === 'touch' || !props.host?.contains(e.target as Node)
    || !(e.target as Element).closest('[data-pid]')) return hideHint()
  if (hint.value) return
  restTimer = window.setTimeout(() => {
    if (!canHint() || !underPointer() || blocked() || tabbing) return
    countHint()
    hint.value = true
    hideTimer = window.setTimeout(hideHint, 2600)
  }, 700)
}
function leave() {
  x = y = -1
  hideHint()
}
onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerdown', hideHint, true)
  window.addEventListener('blur', leave)
  document.documentElement.addEventListener('pointerleave', leave)
})
onBeforeUnmount(() => {
  hideHint()
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('pointermove', onMove, true)
  window.removeEventListener('pointerdown', hideHint, true)
  window.removeEventListener('blur', leave)
  document.documentElement.removeEventListener('pointerleave', leave)
})
</script>

<style scoped>
.peek-overlay {
  position: fixed;
  inset: 0;
  z-index: 800;
  outline: none;
  cursor: zoom-out;
  background-color: transparent;
  transition: background-color .2s;
}
.peek-overlay.expanded { background-color: rgb(0 0 0 / 62%); }
.peek-frame {
  --w: min(84vw, 88vh * var(--ratio));
  --h: calc(var(--w) / var(--ratio));
  position: absolute;
  left: calc((100% - var(--w)) / 2);
  top: calc((100% - var(--h)) / 2);
  width: var(--w);
  height: var(--h);
  overflow: hidden;
  border-radius: 4px;
  background: #111;
  box-shadow: 0 20px 80px #000a;
  pointer-events: none;
  transition-property: left, top, width, height;
  transition-duration: .24s;
  transition-timing-function: cubic-bezier(.2, .8, .25, 1);
}
.peek-media > * {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.detail:not(.ready), video:not(.ready) { opacity: 0; }
.peek-hint {
  position: fixed;
  z-index: 70;
  bottom: 84px;
  left: 50%;
  transform: translateX(-50%);
  padding: 11px 18px;
  border-radius: 999px;
  background: #1b1b19f2;
  color: #e9e6df;
  border: 1px solid #ffffff26;
  font-size: 15px;
  pointer-events: none;
  box-shadow: 0 8px 26px #0007;
}
kbd {
  margin: 0 4px;
  padding: 2px 9px;
  border-radius: 5px;
  border: 1px solid #ffffff3d;
  font: inherit;
  font-size: 14px;
}
.peek-hint-enter-active, .peek-hint-leave-active { transition: opacity .25s; }
.peek-hint-enter-from, .peek-hint-leave-to { opacity: 0; }
html[data-motion='low'] .peek-overlay,
html[data-motion='low'] .peek-frame,
html[data-motion='low'] .peek-hint { transition: none; }
</style>
