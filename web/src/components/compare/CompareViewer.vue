<template>
  <ToolPage ref="pageRef" class="cv" tabindex="-1" :label="ui('照片对比')" @focusin="keys.remember">
    <template #start>
      <BarButton icon="back" :aria-label="ui('返回')" @click="emit('close')" />
      <h2>{{ title }}</h2>
      <span v-if="members.length > 2" class="quiet">{{ photoCountText(members.length) }}</span>
      <span v-if="ignored || copies" class="quiet">{{ kindText }}</span>
      <HelpTip v-if="rawNote" :text="ui('JPG 逐字节一致，不含 RAW。')" />
    </template>
    <template #center>
      <PageTabs :model-value="layout" :options="LAYOUTS.map((v) => ({ value: v.id, label: ui(v.label) }))" :aria-label="ui('查看方式')" @update:model-value="setLayout" />
    </template>
    <template #end>
      <template v-if="dual">
        <BarButton :icon="state.sync ? 'link' : 'unlink'" v-tooltip.bottom="ui('同步缩放与移动')" :aria-label="ui('同步缩放与移动')" :aria-pressed="state.sync" @click="state.sync = !state.sync" />
        <BarButton icon="swap" v-tooltip.bottom="ui('交换左右')" :aria-label="ui('交换左右')" @click="swap" />
      </template>
      <BarButton :icon="large ? 'zoomOut' : 'zoomIn'" v-tooltip.bottom="zoomLabel" :aria-label="zoomLabel" :aria-pressed="large" @click="toggleZoom()" />
      <BarButton icon="info" v-tooltip.bottom="ui('照片信息')" :aria-label="ui('照片信息')" :aria-expanded="infoOpen" @click="infoOpen = !infoOpen" />
      <button type="button" class="act-btn" :aria-disabled="busy" @click="decide">{{ ignored ? ui('找回') : ui('忽略这一对') }}</button>
      <button v-if="!ignored" type="button" class="act-btn next" :class="{ gone: !hasNext }" @click="emit('next')">{{ ui('下一组') }}</button>
    </template>

    <div class="view">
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
        <div v-for="s in shown" :key="s.side" class="caption">
          <p class="name"><span class="file">{{ fileNameOf(s.photo) }}</span><span class="folder">{{ folderLabel(s.photo) }}</span><span v-if="layout === 'wipe' && badge(s.side)" class="mag">{{ badge(s.side) }}</span></p>
          <p class="nums"><template v-for="(fact, i) in facts[s.side]" :key="i"><template v-if="i"> · </template><span :class="{ differs: !facts[1 - s.side].includes(fact) }">{{ fact }}</span></template></p>
          <p v-for="a in aliasesOf(s.photo.id)" :key="a.id" class="alias">{{ ui('同一文件的另一条路径') }} <span>{{ `${folderLabel(a)} / ${fileNameOf(a)}` }}</span></p>
          <dl v-if="infoOpen" class="info">
            <template v-for="[label, value] in infoOf(s.photo)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></template>
          </dl>
        </div>
      </div>

      <!-- 三张以上时左右各一排，点哪边就换哪边 -->
      <div v-if="members.length > 2" class="strips" :class="{ one: !dual }">
        <div v-for="s in shown" :key="s.side" class="strip" role="group" :aria-label="s.side ? ui('换右图') : ui('换左图')">
          <button v-for="p in members" :key="p.id" type="button" :aria-label="`${folderLabel(p)} / ${fileNameOf(p)}`" :aria-pressed="p.id === s.photo.id"
            :disabled="blocked(p.id, sides[1 - s.side].id)" @click="choose(s.side, p.id)">
            <img :src="p.thumbnailUrl" alt="" loading="lazy" draggable="false" />
          </button>
        </div>
      </div>
    </div>
  </ToolPage>
</template>

<script setup lang="ts">
/**
 * 对照两张照片：并排、滑块、单张三种看法，同步或各自缩放移动。
 * 盖住下面那一页的内容，左侧导航照常能点；换图、换组由外面决定，这里只负责看。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { matches } from '../../composables/shortcuts'
import { photoCountText, ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import type { CompareKind } from '../../utils/compareApi'
import { compareFacts, fileNameOf, folderLabel } from '../../utils/compareApi'
import { formatDateTime, localWallTime } from '../../utils/localDay'
import HelpTip from '../settings/HelpTip.vue'
import BarButton from '../page/BarButton.vue'
import PageTabs from '../page/PageTabs.vue'
import ToolPage from '../page/ToolPage.vue'
import CompareFrame from './CompareFrame.vue'
import { FIT, moveFrames, TOGGLE_ZOOM, zoomStep, type Frame, type Move } from './compareFrames'

type Layout = 'pair' | 'wipe' | 'single'
type Side = 0 | 1

const props = defineProps<{
  photos: [Photo, Photo]
  kind: CompareKind
  /** 这一组的日期 */
  title: string
  /** 这一组的全部照片，左右都从这里选 */
  members: Photo[]
  blocked: (a: string, b: string) => boolean
  dayOf: (id: string) => string
  hasNext: boolean
  /** 相近的一组里，这两张其实是同一份文件 */
  copies: boolean
  /** 从「已忽略」里打开的 */
  ignored: boolean
  busy: boolean
  aliases: (id: string) => Photo[]
  /** 从大图里打开的，盖在照片上 */
  windowed?: boolean
}>()
const emit = defineEmits<{ close: []; change: [side: Side, id?: string]; decide: []; next: [] }>()

const LAYOUTS = [
  { id: 'pair', label: '并排' },
  { id: 'wipe', label: '滑块' },
  { id: 'single', label: '单张' },
] as const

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
// 只换一边时跟上另一边正在看的位置；两边都换了（换组）从头看起
watch(() => sides.value.map((p) => p.id), (now, old) => {
  const kept = SIDES.filter((i) => now[i] === old[i])
  if (kept.length === 2 || (now[0] === old[1] && now[1] === old[0])) return
  singleFrame.value = FIT
  drag = null
  railDrag.value = null
  if (kept.length) {
    const side = kept[0] ? 0 : 1
    state.value.frames[side] = state.value.sync ? state.value.frames[1 - side] : FIT
  } else {
    state.value.frames = [FIT, FIT]
    state.value.cut = 50
    single.value = active.value = 0
  }
})
function choose(side: Side, id: string) {
  if (props.busy || id === sides.value[side].id) return
  if (id === sides.value[1 - side].id) exchange()
  else emit('change', side, id)
  active.value = side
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
function exchange() {
  const s = state.value
  emit('change', 0)
  s.frames = [s.frames[1], s.frames[0]]
}
function swap() {
  if (!dual.value || props.busy) return
  exchange()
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
const facts = computed(() => sides.value.map((p) => [...compareFacts(p), props.dayOf(p.id)]))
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
const pageRef = ref<InstanceType<typeof ToolPage> | null>(null)
const root = () => pageRef.value?.$el as HTMLElement | undefined
watch(() => props.hasNext, (on) => { if (!on && document.activeElement?.closest('.next')) root()?.focus({ preventScroll: true }) }, { flush: 'pre' })
const keys = dialogKeys(root, () => {
  if (frames.value.some((f) => f.z > 1)) resetZoom()
  else emit('close')
})
function onKey(e: KeyboardEvent) {
  // 整页时设置、确认框可能盖在上面；Tab 照常走到左侧导航
  if (!props.windowed && document.querySelector('[aria-modal="true"]')) return
  e.stopPropagation()
  if (props.windowed || e.key !== 'Tab') keys.onKey(e)
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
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

onMounted(async () => {
  keys.open()
  document.addEventListener('keydown', onKey)
  await nextTick()
  root()?.focus({ preventScroll: true })
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKey)
  keys.close()
})
</script>

<style scoped>
/* 盖在缩略图那一页上，位置和它完全一样 */
.cv.tool-page.settings-dialog {
  position: fixed;
  inset: 0 0 0 var(--nav-w);
  z-index: 3;
  height: auto;
  margin-left: 0;
  outline: none;
}

.view { display: flex; flex-direction: column; height: 100%; color: var(--p-text); }
h2 { margin: 0; overflow: hidden; color: var(--p-text); font-size: var(--pf-main, 17px); font-weight: 400; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.quiet { flex: none; color: var(--p-muted); font-size: var(--pf-sub, 15px); font-variant-numeric: tabular-nums; }
.act-btn { flex: none; white-space: nowrap; }
.gone { visibility: hidden; }

.view button {
  color: inherit;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
}

.view button:focus-visible,
.frame:focus-visible,
.rail:focus-visible .grip {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.grip svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* ---- 画面 ---- */
.body {
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  gap: 4px;
  margin: 12px 24px 0;
  border-radius: 6px;
  overflow: hidden;
  background: var(--p-stage);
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
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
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
.turns { display: flex; justify-content: center; gap: 8px; padding: 2px 0 10px; }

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
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }

/* ---- 说明与换图 ---- */
.captions,
.strips {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  margin: 10px 24px 0;
}

.captions { padding-bottom: 14px; }
.captions.one,
.strips.one { grid-template-columns: minmax(0, 1fr); }

.caption { min-width: 0; padding: 0 2px; }
.caption p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.name { display: flex; align-items: baseline; gap: 10px; font-size: var(--pf-btn, 16px); }
.name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file { flex: 0 1 auto; font-weight: 600; }
.mag { flex: none; color: var(--sg-accent); font-size: var(--pf-sub, 14px); font-variant-numeric: tabular-nums; }

.folder,
.nums,
.alias { color: var(--p-muted); font-size: var(--pf-sub, 14px); }
.folder { flex: 0 1 auto; }
.nums { font-variant-numeric: tabular-nums; }
.nums .differs { color: var(--gold); }
.alias span { color: var(--p-text); }

.info {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 14px;
  margin: 6px 0 0;
  font-size: var(--pf-sub, 14px);
}

.info dt { color: var(--p-muted); }
.info dd { margin: 0; font-variant-numeric: tabular-nums; }

.strips { margin-top: 0; padding-bottom: 12px; }
.strip {
  display: flex;
  gap: 6px;
  min-width: 0;
  padding: 3px;
  overflow-x: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.strip button {
  flex: none;
  width: 92px;
  height: 58px;
  padding: 0;
  border: none;
  border-radius: 4px;
  overflow: hidden;
  background: var(--p-stage);
  opacity: 0.62;
}
.strip img { display: block; width: 100%; height: 100%; object-fit: cover; }
.strip button:hover { opacity: 1; }
.strip button[aria-pressed='true'] { opacity: 1; box-shadow: 0 0 0 2.5px var(--sg-accent); }
.strip button:disabled { opacity: 0.18; cursor: default; }

@media (min-width: 1700px) {
  .strip button { width: 122px; height: 76px; }
}

/* 放不下时操作单独一行 */
@media (max-width: 800px) {
  .cv { --bar-h: 142px; }
  .cv :deep(.page-bar) { grid-template: 40px 40px 44px / minmax(0, 1fr); }
  .cv :deep(.end) { grid-area: 3 / 1; justify-content: center; gap: 2px; }
}

@media (max-width: 620px) {
  .body,
  .captions,
  .strips { margin-inline: 12px; }
  .name { display: block; font-size: 14px; }
  .name span { display: block; }
  .folder, .nums, .alias, .info { font-size: 13px; }
}

/* 手机横过来：说明收起，画面尽量高 */
@media (max-height: 540px) and (orientation: landscape) {
  .captions { padding-bottom: 6px; margin-top: 4px; }
  .nums, .alias { display: none; }
  .strip button { width: 64px; height: 40px; }
}
</style>
