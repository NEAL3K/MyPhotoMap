<template>
  <Teleport to="body">
    <div ref="rootRef" class="cv" role="dialog" aria-modal="true" tabindex="-1" :aria-label="ui('照片对比')" @focusin="keys.remember">
      <div class="top">
        <div class="views" role="group" :aria-label="ui('查看方式')">
          <button v-for="v in LAYOUTS" :key="v.id" type="button" :aria-pressed="layout === v.id" @click="setLayout(v.id)">{{ ui(v.label) }}</button>
        </div>
        <button v-if="dual" type="button" class="sync" :aria-pressed="state.sync" @click="state.sync = !state.sync">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="state.sync ? ICONS.check : ICONS.unlink" /></svg>
          {{ ui('同步缩放与移动') }}
        </button>
        <button v-if="dual" type="button" class="icon-btn swap" v-tooltip.bottom.dark="ui('交换左右')" :aria-label="ui('交换左右')" @click="swap">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h17l-4-4M21 16H4l4 4" /></svg>
        </button>
        <button type="button" class="icon-btn zoom" :aria-label="zoomLabel" :aria-pressed="large" @click="toggleZoom()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path :d="large ? 'M20 20l-3.5-3.5M8 11h6' : 'M20 20l-3.5-3.5M8 11h6M11 8v6'" /></svg>
        </button>
        <button type="button" class="icon-btn info-btn" :aria-label="ui('照片信息')" :aria-expanded="infoOpen" @click="infoOpen = !infoOpen">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></svg>
        </button>
        <button type="button" class="icon-btn close" :aria-label="ui('关闭')" @click="emit('close')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>

      <div class="body" :class="layout" :style="{ '--cut': `${state.cut}%`, '--ratio': ratio }">
        <div v-for="s in shown" :key="s.photo.id" class="stage" :class="`side-${s.side}`">
          <CompareFrame :ref="(c) => setFrame(s.side, c)" :photo="s.photo" :frame="frames[s.side]" :ratio="ratio" :eased="eased" :badge="layout === 'pair' ? badge(s.side) : ''"
            :class="{ active: independent && active === s.side }" role="img" tabindex="0" :aria-label="frameLabel(s.side)"
            @focus="active = s.side" @dblclick="onDouble(s.side, $event)" @wheel="onWheel(s.side, $event)"
            @pointerdown="onDown(s.side, $event)" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @lostpointercapture="onUp" />
        </div>
        <div v-if="layout === 'wipe'" class="stage divider">
          <div ref="lineBoxRef" class="line-box">
            <div class="line" aria-hidden="true"></div>
            <div ref="railRef" class="rail" role="slider" tabindex="0" :aria-label="ui('左右分割线')" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax="100"
              :aria-valuenow="Math.round(state.cut)" :aria-valuetext="ui('左图 {0}%，右图 {1}%', Math.round(state.cut), 100 - Math.round(state.cut))"
              @pointerdown="onRailDown" @pointermove="onRailMove" @pointerup="railDrag = null" @pointercancel="railDrag = null" @lostpointercapture="railDrag = null"
              @dblclick="state.cut = 50" @keydown="onRailKey" @wheel="onRailWheel">
              <span class="grip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg></span>
            </div>
          </div>
        </div>
        <div v-if="!dual" class="turns">
          <button v-for="p in 2" :key="p" type="button" class="thumb" :aria-pressed="single === p - 1" :aria-label="fileNameOf(sides[p - 1])" @click="single = p - 1">
            <img :src="sides[p - 1].thumbnailUrl" alt="" draggable="false" />
          </button>
        </div>
      </div>

      <div class="captions" :class="{ one: !dual }">
        <div v-for="s in shown" :key="s.photo.id" class="caption" :class="{ active: independent && active === s.side }">
          <p class="name"><span v-if="dual" class="side">{{ s.side ? ui('右') : ui('左') }}</span><span class="file">{{ fileNameOf(s.photo) }}</span><span v-if="layout === 'wipe' && badge(s.side)" class="mag">{{ badge(s.side) }}</span></p>
          <p class="folder">{{ folderLabel(s.photo) }}</p>
          <p class="nums">{{ compareDetails(s.photo) }}</p>
          <p v-for="a in aliasesOf(s.photo.id)" :key="a.id" class="alias">{{ ui('同一文件的另一条路径') }} <span>{{ `${folderLabel(a)} / ${fileNameOf(a)}` }}</span></p>
          <dl v-if="infoOpen" class="info">
            <template v-for="[label, value] in infoOf(s.photo)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></template>
          </dl>
        </div>
      </div>

      <p v-if="rawNote" class="raw-note">{{ ui('JPG 逐字节一致，不含 RAW。') }}</p>
      <div class="bottom">
        <span class="where">{{ kindText }}</span>
        <template v-for="side in SIDES" :key="side">
          <button v-if="candidates[side].length" type="button" class="decide replace" :aria-expanded="replacing === side"
            :disabled="busy" @click="toggleReplace(side)">{{ side ? ui('换右图') : ui('换左图') }}</button>
        </template>
        <button type="button" class="decide" :aria-disabled="busy" @click="decide">{{ ignored ? ui('找回') : ui('忽略这一对') }}</button>
      </div>
      <section v-if="replacing !== null" ref="choices" class="choices" :aria-label="replacing ? ui('换右图') : ui('换左图')">
        <button v-for="p in candidates[replacing]" :key="p.id" type="button" @click="replace(p.id)">
          <img :src="p.thumbnailUrl" alt="" loading="lazy" />
          <span>{{ fileNameOf(p) }}</span><span class="folder">{{ folderLabel(p) }}</span>
        </button>
      </section>
      <AlbumToast :notice="notice" variant="viewer" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 对照两张照片：并排、滑块、单张三种看法，同步或各自缩放移动。
 * 换图前先指定一侧，备选项由当前组提供，键盘操作不切组。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { matches } from '../../composables/shortcuts'
import { ui } from '../../composables/uiText'
import type { Notice } from '../../composables/useNotice'
import type { Photo } from '../../stores/photos'
import type { CompareKind } from '../../utils/compareApi'
import { compareDetails, fileNameOf, folderLabel } from '../../utils/compareApi'
import { formatDateTime, localWallTime } from '../../utils/localDay'
import AlbumToast from '../album/AlbumToast.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import CompareFrame from './CompareFrame.vue'
import { FIT, moveFrames, TOGGLE_ZOOM, zoomStep, type Frame, type Move } from './compareFrames'

type Layout = 'pair' | 'wipe' | 'single'
type Side = 0 | 1

const props = defineProps<{
  photos: [Photo, Photo]
  kind: CompareKind
  candidates: Photo[][]
  /** 从「已忽略」里打开的 */
  ignored: boolean
  busy: boolean
  aliases: (id: string) => Photo[]
  notice: Notice | null
}>()
const emit = defineEmits<{ close: []; change: [side: Side, id?: string]; decide: [] }>()

const LAYOUTS = [
  { id: 'pair', label: '并排' },
  { id: 'wipe', label: '滑块' },
  { id: 'single', label: '单张' },
] as const
const ICONS = { check: 'M4 13l5 5L20 6', unlink: 'M8 7H6a5 5 0 0 0 0 10h2M16 7h2a5 5 0 0 1 0 10h-2M11 5l2 14' }

const layout = ref<Layout>('pair')
const infoOpen = ref(false)
const active = ref<Side>(0)
const single = ref(0)
const singleFrame = ref<Frame>(FIT)
const eased = ref(false)
const dual = computed(() => layout.value !== 'single')
const aliasesOf = (id: string) => props.aliases(id)

const SIDES = [0, 1] as const
const sides = computed(() => props.photos)
const state = ref<{ frames: Frame[]; cut: number; sync: boolean }>({ frames: [FIT, FIT], cut: 50, sync: true })
const replacing = ref<Side | null>(null)
const choices = ref<HTMLElement>()
let trigger: HTMLElement | null = null
async function toggleReplace(side: Side) {
  if (replacing.value === side) return cancelReplace()
  trigger = document.activeElement as HTMLElement
  replacing.value = side
  await nextTick()
  choices.value?.querySelector('button')?.focus({ preventScroll: true })
}
function cancelReplace() {
  replacing.value = null
  if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  else rootRef.value?.focus({ preventScroll: true })
}
function replace(id: string) {
  const side = replacing.value
  if (side === null || props.busy) return
  emit('change', side, id)
  cancelReplace()
  state.value.frames[side] = state.value.sync ? state.value.frames[1 - side] : FIT
  single.value = side
  active.value = side
  singleFrame.value = FIT
  drag = null
  railDrag.value = null
}
const shown = computed<{ photo: Photo; side: Side }[]>(() =>
  dual.value ? [{ photo: sides.value[0], side: 0 }, { photo: sides.value[1], side: 1 }] : [{ photo: sides.value[single.value], side: single.value as Side }])
const frames = computed<Frame[]>(() => (dual.value ? state.value.frames : [singleFrame.value, singleFrame.value]))
const independent = computed(() => dual.value && !state.value.sync)
const large = computed(() => (independent.value || !dual.value ? frames.value[active.value].z > 1 : frames.value.some((f) => f.z > 1)))

const ratioOf = (p: Photo) => p.aspectRatio || (p.width && p.height ? p.width / p.height : 1.5)
// 两张比例一样时画框就是这个比例；不一样时取中间，两张都完整放进去
const ratio = computed(() => {
  const [a, b] = sides.value.map(ratioOf)
  if (!dual.value) return ratioOf(sides.value[single.value])
  return Math.abs(a / b - 1) < 0.01 ? a : Math.sqrt(a * b)
})

watch(single, (s) => {
  singleFrame.value = FIT
  active.value = s as Side
})

function setLayout(next: Layout) {
  if (next === layout.value) return
  if (next === 'single') single.value = active.value
  singleFrame.value = FIT
  layout.value = next
}
function swap() {
  if (!dual.value) return
  const s = state.value
  if (props.busy) return
  if (replacing.value !== null) cancelReplace()
  emit('change', 0)
  s.frames = [s.frames[1], s.frames[0]]
  active.value = active.value ? 0 : 1
}

// ---- 缩放与平移 ----
type FrameView = { el: HTMLElement | null; maxZoom: number }
const views: (FrameView | null)[] = [null, null]
function setFrame(side: Side, c: Element | ComponentPublicInstance | null) {
  views[side] = c as unknown as FrameView | null
}
const maxOf = (side: number) => views[side]?.maxZoom ?? 4

function move(by: Move, { base = frames.value, ease = false } = {}) {
  eased.value = ease
  const next = moveFrames(base, (i) => (dual.value ? state.value.sync || i === active.value : i === active.value), [maxOf(0), maxOf(1)], by)
  if (dual.value) state.value.frames = next
  else singleFrame.value = next[active.value]
}
function resetZoom() {
  eased.value = true
  if (dual.value) state.value.frames = [FIT, FIT]
  else singleFrame.value = FIT
}
function toggleZoom(px = 0.5, py = 0.5) {
  if (dual.value && state.value.sync && large.value) return resetZoom()
  const { z } = frames.value[active.value]
  move({ factor: z > 1 ? 1 / z : TOGGLE_ZOOM, px, py }, { ease: true })
}
const step = (direction: number, amount = 1) => zoomStep(direction, amount, frames.value[active.value].z, independent.value)

function pointIn(e: { clientX: number; clientY: number }): [number, number] {
  const r = views[active.value]!.el!.getBoundingClientRect()
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
}
function onDouble(side: Side, e: MouseEvent) {
  active.value = side
  toggleZoom(...pointIn(e))
}
const wheelAmount = (e: WheelEvent) => (e.deltaMode ? 1 : Math.min(1, Math.abs(e.deltaY) / 100))
function onWheel(side: Side, e: WheelEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || !e.deltaY) return
  e.preventDefault()
  if (drag || railDrag.value) return
  active.value = side
  const [px, py] = pointIn(e)
  move({ factor: step(-Math.sign(e.deltaY), wheelAmount(e)), px, py })
}

// 一根手指或鼠标拖动，两根手指缩放
type Drag = { base: Frame[]; points: Map<number, { x: number; y: number }>; start: Map<number, { x: number; y: number }>; type: string }
let drag: Drag | null = null
function onDown(side: Side, e: PointerEvent) {
  if (e.button !== 0 || railDrag.value) return
  const at = { x: e.clientX, y: e.clientY }
  if (!drag) {
    active.value = side
    drag = { base: frames.value, points: new Map(), start: new Map(), type: e.pointerType }
  } else if (drag.points.size >= 2 || active.value !== side) return
  drag.points.set(e.pointerId, at)
  rebase()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
// 手指增减后从现在的位置重新算起
function rebase() {
  if (!drag) return
  drag.base = frames.value
  drag.start = new Map([...drag.points].map(([id, p]) => [id, { ...p }]))
}
const middle = (points: { x: number; y: number }[]) => ({ x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length })
const spread = ([a, b]: { x: number; y: number }[]) => Math.hypot(a.x - b.x, a.y - b.y)
function onMove(e: PointerEvent) {
  if (!drag?.points.has(e.pointerId)) return
  drag.points.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const from = [...drag.start.values()]
  const to = [...drag.points.values()]
  const pinch = to.length === 2
  if (!pinch && drag.base[active.value].z <= 1) return
  const rect = views[active.value]!.el!.getBoundingClientRect()
  const a = middle(from)
  const b = middle(to)
  move({
    factor: pinch ? spread(to) / Math.max(1, spread(from)) : 1,
    px: (a.x - rect.left) / rect.width, py: (a.y - rect.top) / rect.height,
    dx: (b.x - a.x) / rect.width, dy: (b.y - a.y) / rect.height,
  }, { base: drag.base })
}
function onUp(e: PointerEvent) {
  if (!drag?.points.has(e.pointerId)) return
  const start = drag.start.get(e.pointerId)!
  const solo = drag.points.size === 1
  const touch = drag.type === 'touch'
  drag.points.delete(e.pointerId)
  if (!solo) return rebase()
  drag = null
  // 单张时左右轻扫换另一张
  const dx = e.clientX - start.x
  const dy = e.clientY - start.y
  if (e.type === 'pointerup' && !dual.value && touch && frames.value[active.value].z <= 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) single.value = dx > 0 ? 0 : 1
}

// ---- 分割线 ----
const lineBoxRef = ref<HTMLElement | null>(null)
const railRef = ref<HTMLElement | null>(null)
const railDrag = ref<{ id: number; x: number; cut: number; rect: DOMRect } | null>(null)
const setCut = (v: number) => { state.value.cut = Math.max(0, Math.min(100, v)) }
function onRailDown(e: PointerEvent) {
  if (e.button !== 0 || drag || railDrag.value) return
  e.preventDefault()
  railRef.value!.focus({ preventScroll: true })
  railRef.value!.setPointerCapture(e.pointerId)
  railDrag.value = { id: e.pointerId, x: e.clientX, cut: state.value.cut, rect: lineBoxRef.value!.getBoundingClientRect() }
}
function onRailMove(e: PointerEvent) {
  const d = railDrag.value
  if (!d || d.id !== e.pointerId) return
  setCut(e.clientX <= d.rect.left ? 0 : e.clientX >= d.rect.right ? 100 : d.cut + ((e.clientX - d.x) / d.rect.width) * 100)
}
function onRailKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const s = e.shiftKey ? 10 : 1
  const by = { ArrowLeft: -s, ArrowDown: -s, ArrowRight: s, ArrowUp: s, PageDown: -10, PageUp: 10, Home: -100, End: 100 }[e.key]
  if (by == null) return
  e.preventDefault()
  e.stopPropagation()
  setCut(state.value.cut + by)
}
function onRailWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || !e.deltaY) return
  e.preventDefault()
  if (drag || railDrag.value) return
  const [px, py] = pointIn(e)
  move({ factor: step(-Math.sign(e.deltaY), wheelAmount(e)), px, py })
}

// ---- 文字 ----
const percent = (side: number) => `${Math.round(frames.value[side].z * 100)}%`
const badge = (side: number) => (dual.value && (independent.value || large.value) ? percent(side) : '')
const sideName = (side: number) => (side ? ui('右图') : ui('左图'))
const frameLabel = (side: Side) => {
  const p = sides.value[side]
  return [dual.value ? sideName(side) : '', fileNameOf(p), folderLabel(p), frames.value[side].z > 1 ? percent(side) : ''].filter(Boolean).join(' · ')
}
const zoomLabel = computed(() => {
  const what = large.value ? ui('还原') : ui('放大')
  return independent.value ? `${what} · ${sideName(active.value)}` : what
})
const kindText = computed(() => (props.kind === 'exact' ? ui('文件完全相同') : ui('画面相近')))
const rawNote = computed(() => props.kind === 'exact' && props.photos.some((p) => p.fileKind === 'jpg+raw'))
const infoOf = (p: Photo): [string, string][] => [
  [ui('拍摄时间'), formatDateTime(localWallTime(p.dateTaken), p.dateTaken) || '—'],
  [ui('文件类型'), p.fileKind === 'jpg+raw' ? 'JPG + RAW' : (fileNameOf(p).split('.').pop() ?? '').toUpperCase()],
]

// ---- 忽略 / 移回 ----
// 双击和键盘长按不重复提交
let decidedAt = -Infinity
function decide(e?: MouseEvent) {
  if (props.busy || (e && e.detail > 1) || performance.now() - decidedAt < 650) return
  decidedAt = performance.now()
  emit('decide')
}

// ---- 键盘与焦点 ----
const rootRef = ref<HTMLElement | null>(null)
const keys = dialogKeys(() => rootRef.value, () => {
  if (replacing.value !== null) cancelReplace()
  else if (frames.value.some((f) => f.z > 1)) resetZoom()
  else emit('close')
})
function onKey(e: KeyboardEvent) {
  e.stopPropagation()
  keys.onKey(e)
  if (replacing.value !== null || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
  const zoomed = frames.value.some((f) => f.z > 1)
  const pan = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
  const held = !!drag || !!railDrag.value
  if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
    if (!held) move({ factor: step(e.key === '-' || e.key === '_' ? -1 : 1) })
  } else if (e.key === '0') resetZoom()
  else if (zoomed && pan) {
    const px = e.shiftKey ? 1 : 40
    const rect = views[active.value]!.el!.getBoundingClientRect()
    if (!held) move({ dx: (pan[0] * px) / rect.width, dy: (pan[1] * px) / rect.height })
  } else if (matches(e, 'compare.prev') || matches(e, 'compare.next')) {
    const by = matches(e, 'compare.prev') ? -1 : 1
    if (!dual.value) single.value = by < 0 ? 0 : 1
  } else if (e.repeat) return
  else if (matches(e, 'compare.zoom')) toggleZoom()
  else if (matches(e, 'compare.swap')) swap()
  else if (matches(e, 'compare.info')) infoOpen.value = !infoOpen.value
  else if (matches(e, 'compare.ignore')) decide()
  else return
  e.preventDefault()
}

let unlock = () => {}
onMounted(async () => {
  keys.open()
  unlock = lockPageScroll('padding')
  document.addEventListener('keydown', onKey)
  await nextTick()
  rootRef.value?.focus({ preventScroll: true })
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKey)
  unlock()
  keys.close()
})
</script>

<style scoped>
.cv {
  --v-text: #f5f1eb;
  --v-muted: rgba(235, 226, 214, 0.68);
  --v-btn: rgba(255, 255, 255, 0.1);
  --v-btn-hover: rgba(255, 255, 255, 0.2);
  --v-gold: #f0d48a;
  position: fixed;
  inset: 0;
  z-index: 1020;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: clamp(12px, 0.85vw, 20px) clamp(16px, 1.05vw, 24px);
  background: #141311;
  color: var(--v-text);
  font-family: var(--font-kaiti);
  outline: none;
}

.top,
.bottom {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}

button {
  color: inherit;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
}

button:focus-visible,
.frame:focus-visible,
.rail:focus-visible .grip {
  outline: 2px solid var(--v-text);
  outline-offset: 2px;
}

.views {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: var(--v-btn);
}

.views button {
  min-width: 56px;
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 999px;
  background: none;
  color: var(--v-muted);
  font-size: 15px;
}

.views button:hover { color: var(--v-text); }

.views button[aria-pressed='true'] {
  background: var(--v-btn-hover);
  color: var(--v-text);
}

.sync,
.decide {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid rgba(255, 245, 230, 0.2);
  border-radius: 999px;
  background: none;
  font-size: 15px;
  white-space: nowrap;
}

.sync { margin-right: auto; color: var(--v-muted); }
.views:not(:has(+ .sync)) { margin-right: auto; }

.sync[aria-pressed='true'] {
  border-color: var(--v-gold);
  color: var(--v-gold);
}

.sync:hover,
.decide:hover { background: var(--v-btn); }

svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.sync svg { width: 16px; height: 16px; }

.icon-btn {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--v-btn);
}

.icon-btn:hover:not(:disabled),
.icon-btn[aria-pressed='true'],
.icon-btn[aria-expanded='true'] { background: var(--v-btn-hover); }

button:disabled { opacity: 0.35; cursor: default; }

/* ---- 画面 ---- */
.body {
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  gap: 16px;
}

.body.pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }

.stage {
  container-type: size;
  min-width: 0;
  min-height: 0;
  display: grid;
  place-items: center;
}

.frame.active {
  outline: 2px solid var(--v-gold);
  outline-offset: 2px;
}

/* 滑块：两张叠在同一个画框里，各露出分割线的一边 */
.body.wipe .stage { grid-area: 1 / 1; }
.body.wipe .side-0 .frame { clip-path: inset(0 calc(100% - var(--cut)) 0 0); }
.body.wipe .side-1 .frame { clip-path: inset(0 0 0 var(--cut)); }
.body.wipe .frame { outline: none; }
.body.wipe .side-1,
.divider { pointer-events: none; }
.body.wipe .side-1 .frame { pointer-events: auto; }

.line-box {
  position: relative;
  width: min(100cqw, 100cqh * var(--ratio));
  aspect-ratio: var(--ratio);
}

.line {
  position: absolute;
  inset: 0 auto;
  left: var(--cut);
  width: 2px;
  transform: translateX(-50%);
  background: #fff;
  box-shadow: 0 0 3px rgba(0, 0, 0, 0.6);
}

.rail {
  position: absolute;
  top: 0;
  bottom: 0;
  left: clamp(22px, var(--cut), calc(100% - 22px));
  width: 44px;
  transform: translateX(-50%);
  outline: none;
  cursor: ew-resize;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
}

.grip {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: rgba(255, 255, 255, 0.95);
  color: #302f2b;
  box-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
}

.body.single { grid-template-rows: minmax(0, 1fr) auto; gap: 10px; }
.turns { display: flex; justify-content: center; gap: 8px; }

.thumb {
  width: 72px;
  height: 48px;
  padding: 0;
  border: none;
  border-radius: 6px;
  overflow: hidden;
  background: none;
  opacity: 0.6;
}

.thumb[aria-pressed='true'] {
  opacity: 1;
  outline: 2px solid var(--v-text);
  outline-offset: 1px;
}

.thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }

/* ---- 说明 ---- */
.captions {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  text-align: center;
}

.captions.one { grid-template-columns: minmax(0, 1fr); }

.caption p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.name { font-size: 16px; }
.side { margin-right: 8px; color: var(--v-gold); font-size: 14px; }

.caption.active .side {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--v-gold);
  color: #222;
}

.mag { margin-left: 8px; color: var(--v-gold); font-size: 14px; font-variant-numeric: tabular-nums; }

.folder,
.nums,
.alias { color: var(--v-muted); font-size: 14px; }

.nums { font-variant-numeric: tabular-nums; }
.alias span { color: var(--v-text); }

.info {
  display: grid;
  grid-template-columns: auto auto;
  justify-content: center;
  gap: 2px 14px;
  margin: 6px 0 0;
  font-size: 14px;
  text-align: left;
}

.info dt { color: var(--v-muted); }
.info dd { margin: 0; font-variant-numeric: tabular-nums; }

.raw-note { margin: -4px 0; color: var(--v-muted); font-size: 14px; text-align: center; }

.bottom { justify-content: center; }
.where { min-width: 11em; color: var(--v-muted); font-size: 15px; font-variant-numeric: tabular-nums; text-align: center; }
.decide { margin-left: 12px; }

.replace[aria-expanded=true] { color: var(--v-gold); border-color: currentColor; }
.choices {
  display: flex;
  gap: 10px;
  padding: 4px;
  overflow-x: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  flex: none;
}
.choices button {
  display: grid;
  gap: 3px;
  background: none;
  border: 0;
  padding: 0;
  text-align: left;
  flex: 0 0 132px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  font-size: 14px;
}
.choices button:hover { color: var(--v-gold); }
.choices span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.choices img { display: block; width: 100%; height: 78px; object-fit: contain; border-radius: 6px; background: var(--v-btn); }
.choices button:first-child { margin-left: auto; }
.choices button:last-child { margin-right: auto; }
@media (max-width: 620px) {
  .bottom { flex-wrap: wrap; }
  .bottom .where { flex-basis: 100%; }
  .bottom .decide { padding: 0 9px; }
  .choices button { flex-basis: 106px; }
  .choices img { height: 60px; }
}
@media (max-height: 540px) and (orientation: landscape) {
  .choices { grid-area: 4 / 1 / 5 / -1; }
  .choices img { height: 44px; }
}

/* ---- 触屏与小屏：可点区至少 44 像素，间隔 8 像素 ---- */
@media (max-width: 1024px), (pointer: coarse) {
  .views { padding: 0; }
  .views button,
  .sync,
  .decide { min-width: 44px; height: 44px; }
  .icon-btn { width: 44px; height: 44px; }
  .thumb { height: 48px; }
}

@media (max-width: 620px) {
  .cv { gap: 10px; padding: 10px 12px; }

  /* 第一行：看法、信息、关闭；第二行：同步、交换、放大 */
  .top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 44px 44px;
  }

  .views,
  .views:not(:has(+ .sync)) { grid-area: 1 / 1; margin: 0; }
  .views { justify-self: start; }
  .views button { padding: 0 10px; }
  .info-btn { grid-area: 1 / 2; }
  .close { grid-area: 1 / 3; }
  .sync { grid-area: 2 / 1; justify-self: start; margin: 0; padding: 0 12px; }
  .swap { grid-area: 2 / 2; }
  .zoom { grid-area: 2 / 3; }

  .body,
  .captions { gap: 10px; }
  .name { font-size: 14px; }
  .folder, .nums, .alias, .info { font-size: 13px; }
  .info { grid-template-columns: minmax(0, 1fr); text-align: center; gap: 0; }
  .where { min-width: 0; font-size: 14px; }
  .decide { margin-left: 0; }
}

/* 手机横过来：说明放到画面右边，画面尽量高 */
@media (max-height: 540px) and (orientation: landscape) {
  .cv {
    display: grid;
    grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr) minmax(170px, 24%);
    gap: 8px 14px;
    padding: 8px 14px;
  }

  .top { grid-area: 1 / 1 / 2 / 3; }
  .body { grid-area: 2 / 1 / 4 / 2; }

  .captions,
  .captions.one {
    grid-area: 2 / 2;
    grid-template-columns: minmax(0, 1fr);
    align-content: safe center;
    gap: 10px;
    overflow-y: auto;
  }

  .raw-note { display: none; }
  .bottom { grid-area: 3 / 2; flex-wrap: wrap; }
  .where { min-width: 0; font-size: 13px; }
  .bottom .where { order: -1; width: 100%; }
  .name { font-size: 14px; }
  .folder, .nums, .alias, .info { font-size: 12px; }
}
</style>
