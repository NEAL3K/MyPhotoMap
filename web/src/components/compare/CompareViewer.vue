<template>
  <ToolPage ref="pageRef" class="cv dark" :class="{ direct }" tabindex="-1" :label="ui('照片对比')" @focusin="keys.remember">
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
        <BarButton :icon="state.sync ? 'link' : 'unlink'" v-tooltip.bottom.dark="ui('同步缩放与移动')" :aria-label="ui('同步缩放与移动')" :aria-pressed="state.sync" @click="state.sync = !state.sync" />
        <BarButton icon="swap" v-tooltip.bottom.dark="ui('交换左右')" :aria-label="ui('交换左右')" @click="swap" />
      </template>
      <BarButton :icon="large ? 'zoomOut' : 'zoomIn'" v-tooltip.bottom.dark="zoomLabel" :aria-label="zoomLabel" :aria-pressed="large" @click="toggleZoom()" />
      <BarButton icon="info" v-tooltip.bottom.dark="ui('照片信息')" :aria-label="ui('照片信息')" :aria-expanded="infoOpen" @click="infoOpen = !infoOpen" />
      <button v-if="!direct" type="button" class="act-btn" :aria-disabled="busy || end !== null" @click="decide">{{ ignored ? ui('找回') : ui('忽略这一对') }}</button>
      <button v-if="!direct && !ignored" type="button" class="act-btn next" :class="{ gone: !hasNext }" @click="emit('next')">{{ ui('下一组') }}</button>
    </template>

    <div class="view">
      <div class="body" :class="layout" :style="{ '--cut': `${state.cut}%`, '--ratio': ratio }">
        <div v-for="s in shown" :key="s.photo.id" class="stage" :class="[`side-${s.side}`, { trashed: trash.has(s.photo.id), ended: end === s.side }]"
          @pointerenter="hover(s.side)" @pointermove="hover(s.side)">
          <div v-if="end === s.side" class="finished">
            <p>{{ ui('都看完了，留下了这一张') }}</p>
            <button type="button" :aria-label="ui('完成')" @click="emit('close')">{{ ui('完成') }}</button>
          </div>
          <CompareFrame :ref="(c) => setFrame(s.side, c)" :photo="s.photo" :preload="preload" :frame="frames[s.side]" :ratio="ratio" :eased="eased" :badge="layout === 'pair' ? badge(s.side) : ''"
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
            <CompareThumb :photo="sides[p - 1]" />
          </button>
        </div>
      </div>

      <div class="captions" :class="{ one: !dual }">
        <div v-for="s in shown" :key="s.side" class="caption" :class="{ ended: end === s.side }" :inert="end === s.side" @pointerenter="hover(s.side)" @focusin="hover(s.side)">
          <div class="caption-line">
            <p class="name"><span class="file" v-tooltip.overflow.dark="fileNameOf(s.photo)">{{ fileNameOf(s.photo) }}</span><span class="folder" v-tooltip.overflow.dark="folderLabel(s.photo)">{{ folderLabel(s.photo) }}</span><span v-if="layout === 'wipe' && badge(s.side)" class="mag">{{ badge(s.side) }}</span></p>
            <CompareActions :picture="() => views[s.side]?.picture ?? null" :ref="c => setActions(s.side, c)" :photo="s.photo" :active="active === s.side"
              :ended="end === s.side" :read-only="locked || end === s.side" :record="records[s.side]" :messages="messages" @advance="advance(s.side, $event)" />
          </div>
          <p class="nums"><template v-for="(fact, i) in facts[s.side]" :key="i"><template v-if="i"> · </template><span :class="{ differs: !facts[1 - s.side].includes(fact) }">{{ fact }}</span></template></p>
          <p v-for="a in aliasesOf(s.photo.id)" :key="a.id" class="alias">{{ ui('同一文件的另一条路径') }} <span>{{ `${folderLabel(a)} / ${fileNameOf(a)}` }}</span></p>
          <dl v-if="infoOpen" class="info">
            <template v-for="[label, value] in infoOf(s.photo)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></template>
          </dl>
        </div>
      </div>

      <!-- 只有两张也保留两条胶片，最后放进去的仍能从原处取回。 -->
      <div class="strips" :class="{ one: !dual }">
        <CompareStrip v-for="s in shown" :key="s.side" :members="members" :current="s.photo.id" :ended="end === s.side"
          :other="sides[1 - s.side].id" :blocked="blocked" :aria-label="s.side ? ui('换右图') : ui('换左图')"
          @pointerenter="hover(s.side)" @focusin="hover(s.side)" @choose="choose(s.side, $event)" />
      </div>
      <AlbumToast class="feedback" :notice="locked && messages.notice.value?.action ? null : messages.notice.value" variant="viewer" />
    </div>
  </ToolPage>
</template>

<script setup lang="ts">
/**
 * 对照两张照片：并排、滑块、单张三种看法，同步或各自缩放移动。
 * 直接挑片和重复与相似共用。组的来源、顺序、离开后回哪里由打开它的页面管理。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { ignoreViewerKey, matches, matchesUndo } from '../../composables/shortcuts'
import { photoCountText, ui } from '../../composables/uiText'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import { usePicked } from '../../composables/picks'
import { useNotice } from '../../composables/useNotice'
import { settingsOpen } from '../../composables/settingsControl'
import AlbumToast from '../album/AlbumToast.vue'
import { viewerHistory, type RecordEdit, type ViewerHistory, type Side } from '../gallery/viewerHistory'
import { screenSource, useImagePreload } from '../gallery/useImagePreload'
import { nextMember } from './compareSelection'
import CompareActions from './CompareActions.vue'
import CompareThumb from './CompareThumb.vue'
import CompareStrip from './CompareStrip.vue'
import type { CompareKind, PairIds } from '../../utils/compareApi'
import { compareFacts, fileNameOf, folderLabel } from '../../utils/compareApi'
import { formatDateTime, localWallTime } from '../../utils/localDay'
import HelpTip from '../settings/HelpTip.vue'
import BarButton from '../page/BarButton.vue'
import PageTabs from '../page/PageTabs.vue'
import ToolPage from '../page/ToolPage.vue'
import '../gallery/viewerTools.css'
import CompareFrame from './CompareFrame.vue'
import { FIT, moveFrames, TOGGLE_ZOOM, zoomStep, type Frame, type Move } from './compareFrames'

type Layout = 'pair' | 'wipe' | 'single'


const props = defineProps<{
  photos: [Photo, Photo]
  kind?: CompareKind
  direct?: boolean
  session?: number
  history?: ViewerHistory
  readOnly?: boolean
  /** 这一组的日期 */
  title: string
  /** 这一组的全部照片，左右都从这里选 */
  members: Photo[]
  blocked?: (a: string, b: string) => boolean
  dayOf: (id: string) => string
  hasNext?: boolean
  /** 相近的一组里，这两张其实是同一份文件 */
  copies?: boolean
  /** 从「已忽略」里打开的 */
  ignored?: boolean
  busy?: boolean
  aliases?: (id: string) => Photo[]
  /** 从大图里打开的，盖在照片上 */
  windowed?: boolean
}>()
const emit = defineEmits<{ close: [target?: string]; restorePair: [ids: PairIds]; change: [side: Side, id?: string]; decide: []; next: [] }>()

const LAYOUTS = [
  { id: 'pair', label: '并排' },
  { id: 'wipe', label: '滑块' },
  { id: 'single', label: '单张' },
] as const

const chosenLayout = ref<Layout>('pair')
const trash = useTrashStore()
const end = ref<Side | null>(props.direct && trash.has(props.photos[1].id) && !trash.has(props.photos[0].id) ? 1 : null)
// 滑块时两张重叠，结束提示需要自己的半边画面。
const layout = computed(() => end.value !== null && chosenLayout.value === 'wipe' ? 'pair' : chosenLayout.value)
const infoOpen = ref(false)
const active = ref<Side>(0)
const single = ref(0)
const singleFrame = ref<Frame>(FIT)
const eased = ref(false)
const dual = computed(() => layout.value !== 'single')
const aliasesOf = (id: string) => props.aliases?.(id) ?? []

const SIDES = [0, 1] as const
const sides = computed(() => props.photos)
const state = ref<{ frames: Frame[]; cut: number; sync: boolean }>({ frames: [FIT, FIT], cut: 50, sync: true })
const store = usePhotosStore()
const locked = computed(() => !!props.readOnly || !!props.busy || store.writesInvalid || store.refreshing)
const messages = useNotice(undefined, undefined, () => locked.value)
const history = props.history ?? viewerHistory()
const actions: (InstanceType<typeof CompareActions> | null)[] = [null, null]
function setActions(side: Side, child: Element | ComponentPublicInstance | null) {
  actions[side] = child as InstanceType<typeof CompareActions> | null
}
usePicked()
const order = computed(() => props.members.map(p => p.id))
const pairIds = (): PairIds => [sides.value[0].id, sides.value[1].id]
const records = SIDES.map((side): RecordEdit => (at, request, inverse) =>
  history.record({ ...at, comparison: { pair: pairIds(), end: end.value, side } }, request, inverse))

function hover(side: Side) {
  if (!drag && !railDrag.value) active.value = side
}
function choose(side: Side, id: string) {
  if (props.busy || id === sides.value[1 - side].id) return
  if (end.value === side) end.value = null
  if (id !== sides.value[side].id) emit('change', side, id)
  active.value = side
}
function nextFor(side: Side) {
  const other = sides.value[1 - side].id
  return nextMember(order.value, sides.value[side].id,
    id => id === other || trash.has(id) || !!props.blocked?.(id, other))
}
function advance(side: Side, id: string) {
  if (id !== sides.value[side].id) return
  const next = nextFor(side)
  if (next) choose(side, next)
  else end.value = trash.has(sides.value[1 - side].id) ? null : side
}
// 恢复或写入失败时，不再遮住那一张。
watch(() => end.value !== null && trash.has(sides.value[end.value].id), gone => {
  if (!gone) end.value = null
})
// 原图可能不允许浏览器缓存，和大图一样只保留当前两张及下一张的预解码结果。
const preload = useImagePreload()
watch(() => [nextFor(0), nextFor(1), ...pairIds()], ids => {
  const wanted = new Set(ids)
  const keep: string[] = []
  for (const p of props.members) {
    if (!wanted.has(p.id)) continue
    const src = screenSource(p)
    if (src) {
      keep.push(src)
      void preload.load(src)
    }
    if (p.thumbnailUrl) {
      const thumb = new Image()
      thumb.src = p.thumbnailUrl
    }
  }
  preload.keep(keep)
}, { immediate: true, flush: 'post' })
onUnmounted(preload.clear)

function undoBlocked() {
  return locked.value || !!document.querySelector('.help-tip-bubble') || !keys.isTop() || settingsOpen.value || actions.some(a => a?.asking || a?.fileMenu())
}
function undo() {
  actions.forEach(a => a?.closePicker())
  void history.undo(undoBlocked, ({ key, comparison }) => {
    if (comparison && comparison.pair.every(id => order.value.includes(id))) {
      emit('restorePair', comparison.pair)
      end.value = comparison.end
      active.value = comparison.side
      if (!dual.value) single.value = comparison.side
    } else if (order.value.includes(key)) {
      // 在大图做的上一步没有左右两张，保留另一边。
      const shownAt = pairIds().indexOf(key)
      const side = shownAt < 0 ? active.value : shownAt as Side
      choose(side, key)
      if (!dual.value) single.value = side
    } else if (props.history) emit('close', key)
  })
}

// 换片时保留每一边的倍数和位置。换组才重新适配。
watch(() => props.session, () => {
  history.clear()
  messages.clear()
  end.value = null
  state.value.frames = [FIT, FIT]
  state.value.cut = 50
  singleFrame.value = FIT
  single.value = active.value = 0
})
watch(pairIds, () => {
  drag = null
  railDrag.value = null
  eased.value = false
})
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
  chosenLayout.value = next
}
function exchange() {
  const s = state.value
  emit('change', 0)
  s.frames = [s.frames[1], s.frames[0]]
}
function swap() {
  if (!dual.value || props.busy) return
  if (end.value !== null) end.value = end.value ? 0 : 1
  exchange()
  active.value = active.value ? 0 : 1
}

// ---- 缩放与平移 ----
type FrameView = { el: HTMLElement | null; picture: HTMLElement | null; maxZoom: number }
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
const kindText = computed(() => (props.kind === 'exact' ? ui('文件完全相同') : ui('画面相似')))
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
  if (props.direct || end.value !== null || props.busy || (e && e.detail > 1) || performance.now() - decidedAt < 650) return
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
  if (!keys.isTop() || settingsOpen.value || actions.some(a => a?.asking || a?.fileMenu())) return
  // 整页时设置、确认框可能盖在上面；Tab 照常走到左侧导航
  if (!props.windowed && document.querySelector('[aria-modal="true"]')) return
  e.stopPropagation()
  if (props.windowed || e.key !== 'Tab') keys.onKey(e)
  if (ignoreViewerKey(e)) return
  if (matchesUndo(e)) {
    if (!e.repeat && !undoBlocked()) undo()
    e.preventDefault()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (!e.repeat && !locked.value && end.value !== active.value && actions[active.value]?.handleKey(e)) {
    e.preventDefault()
    return
  }
  const zoomed = frames.value.some((f) => f.z > 1)
  const pan = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
  const held = !!drag || !!railDrag.value
  if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
    if (!held) move({ factor: step(e.key === '-' || e.key === '_' ? -1 : 1) })
  } else if (zoomed && pan) {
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
  history.setComparisonNotify(messages.notify)
  keys.open()
  document.addEventListener('keydown', onKey)
  await nextTick()
  root()?.focus({ preventScroll: true })
})
onUnmounted(() => {
  history.setComparisonNotify()
  if (!props.history) history.clear()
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
  --p-stage: var(--v-bg);
  --p-muted: var(--gray-muted);
  --p-text: var(--tool-ink);
  --ui-text: var(--tool-ink);
  --ui-text-highlighted: var(--tool-ink);
  --ui-text-muted: var(--gray-muted);
  --ui-border-accented: #ffffff32;
  --ui-bg-accented: #ffffff14;
  --gold: #e1bf79;
  color-scheme: dark;
  background: var(--v-bg);
}
.cv.tool-page.settings-dialog.direct {
  inset: 0;
  z-index: 1010;
}
.cv :deep(.page-bar) { background: var(--c-surface); border-color: #ffffff12; }
.cv .feedback { top: calc(var(--bar-h) + 12px); bottom: auto; }
.stage.trashed :deep(.picture) { filter: var(--trash-filter); }
.stage.ended .frame, .caption.ended { visibility: hidden; }
.finished {
  position: absolute;
  inset: 0;
  display: grid;
  justify-items: center;
  place-content: center;
  text-align: center;
  font-size: var(--pf-main, 18px);
  gap: 16px;
}
.finished p { margin: 0; }
.view .finished button {
  border: none;
  border-radius: 10px;
  min-height: 38px;
  padding: 0 20px;
  background: var(--tool-ink);
  color: var(--tool-inverse);
  font-size: var(--pf-btn, 16px);
}

.view { position: relative; display: flex; flex-direction: column; height: 100%; color: var(--p-text); }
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
  position: relative;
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
  position: relative;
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


/* ---- 说明与换图 ---- */
.captions,
.strips {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 10px 24px;
  box-shadow: var(--v-row-line);
}

.captions { margin-top: 10px; background: var(--v-upper); }
.caption-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.caption-line .name { min-width: 0; flex: 1; }
.captions:not(.one) .caption:first-child { padding-right: 14px; }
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

.strips { background: var(--c-surface); padding-bottom: 12px; }
@media (max-width: 1230px) {
  .captions:not(.one) .caption-line { flex-direction: column; align-items: stretch; gap: 2px; }
  .caption-line .name { flex: auto; }
  .caption-line :deep(.actions) { justify-content: flex-start; }
}
@media (max-width: 620px) {
  .caption-line { flex-direction: column; align-items: stretch; gap: 2px; }
}
/* 放不下时操作单独一行 */
@media (max-width: 1240px) {
  .cv:not(.direct) { --bar-h: 100px; }
  .cv:not(.direct) :deep(.page-bar) { grid-template: 40px 40px / minmax(0, 1fr) auto; align-content: center; gap: 4px; }
  .cv:not(.direct) :deep(.center) { grid-area: 2 / 1 / 3 / 3; justify-self: center; }
}
@media (max-width: 800px) {
  .cv.tool-page.settings-dialog { --bar-h: 142px; }
  .cv.tool-page :deep(.page-bar) { grid-template: 40px 40px 44px / minmax(0, 1fr); }
  .cv.tool-page :deep(.center) { grid-area: 2 / 1; }
  .cv :deep(.end) { grid-area: 3 / 1; justify-content: center; gap: 2px; }
  .cv :deep(.start) { overflow: hidden; }
}
@media (max-width: 490px) {
  .cv.tool-page.settings-dialog:not(.direct) { --bar-h: 182px; }
  .cv.tool-page:not(.direct) :deep(.page-bar) { grid-template-rows: 40px 40px 84px; }
  .cv :deep(.end) { flex-wrap: wrap; }
}

@media (max-width: 620px) {
  .body { margin-inline: 12px; }
  .captions, .strips { padding-inline: 12px; }
  .name { display: block; font-size: 14px; }
  .name span { display: block; }
  .folder, .nums, .alias, .info { font-size: 13px; }
}

/* 手机横过来：说明收起，画面尽量高 */
@media (max-height: 540px) and (orientation: landscape) {
  .captions { padding-bottom: 6px; margin-top: 4px; }
  .nums, .alias { display: none; }
  .strips { padding-block: 2px; }
}
</style>
