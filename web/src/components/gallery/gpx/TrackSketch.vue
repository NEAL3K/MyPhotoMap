<template>
  <div class="ts">
    <canvas ref="canvas" class="ts-canvas" role="slider" :tabindex="track ? 0 : -1" :aria-label="ui('轨迹点')" :aria-valuenow="anchor ?? 0" :aria-valuemin="0"
      :aria-valuemax="track ? track.t.length - 1 : 0" :aria-valuetext="anchorLabel || ui('在轨迹上点选')" :aria-disabled="!track"
      @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="drag = null" @keydown="onKey"></canvas>
    <p v-if="!track" class="ts-empty">{{ ui('尚未选择轨迹') }}</p>
    <template v-else>
      <div class="ts-legend">
        <span v-for="k in legend" :key="k.key"><i :class="`is-${k.key}`"></i>{{ k.label }}</span>
      </div>
      <div class="ts-tools">
        <button type="button" class="pe-icon" :aria-label="ui('放大')" @click="zoom(1.6)"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-label="ui('缩小')" @click="zoom(1 / 1.6)"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-label="ui('显示全部轨迹')" v-tooltip="ui('显示全部轨迹')" @click="fit(true)"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg></button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/** GPX 轨迹的示意图：只用画布画线和点，不加载地图，路线所在的区域不会发给地图服务 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ui } from '../../../composables/uiText'
import { useColorMode } from '../../../composables/colorMode'
import { firstAt, linkProblem, type GpxTrack } from '../../../utils/gpx'

export type Spot = { id: string; lat: number; lng: number; kind: 'match' | 'saved' | 'placed' }
const props = defineProps<{
  track: GpxTrack | null
  spots: Spot[]
  /** 照片所在的时间范围（毫秒），默认只看这一段 */
  span: [number, number] | null
  limitMs: number
  /** 点选的轨迹点显示什么时间 */
  anchorLabel: string
}>()
const anchor = defineModel<number | null>('anchor', { required: true })

const canvas = ref<HTMLCanvasElement | null>(null)
const mode = useColorMode()
const METERS = 111195
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180
// 视野：中心经纬度和每米多少像素
let view = { lat: 0, lng: 0, scale: 0.1 }
let touched = false // 手动移动或缩放过，照片变化时不再自动对准
let frame = 0

// 相邻两点之间怎么画：0 不画，1 可估算，2 中断，3 冲突
const links = computed(() => {
  const { track, limitMs } = props
  const out = new Uint8Array(track?.t.length ?? 0)
  for (let i = 1; track && i < out.length; i++) {
    const why = track.t[i] < track.t[i - 1] ? 'conflict' : linkProblem(track, i - 1, i, limitMs)
    out[i] = why === null ? 1 : why === 'conflict' ? (track.run[i] === track.run[i - 1] ? 3 : 0) : why === 'meridian' ? 0 : 2
  }
  return out
})
const legend = computed(() => [
  { key: 'match', label: ui('可填'), on: props.spots.some((s) => s.kind === 'match') },
  { key: 'saved', label: ui('已填'), on: props.spots.some((s) => s.kind === 'saved') },
  { key: 'placed', label: ui('已有地点'), on: props.spots.some((s) => s.kind === 'placed') },
  { key: 'gap', label: ui('中断'), on: links.value.includes(2) },
  { key: 'conflict', label: ui('有冲突'), on: links.value.includes(3) },
].filter((k) => k.on))

function fit(all = false) {
  const { track, span, spots } = props
  const el = canvas.value
  if (!track || !el?.clientWidth) return
  touched = all
  const { order, lat, lng } = track
  let from = 0, to = order.length
  if (!all && span) {
    const a = firstAt(track, span[0] - 300_000), b = firstAt(track, span[1] + 300_000)
    if (b > a) [from, to] = [a, b]
  }
  const base = lng[order[from]]
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity
  const extend = (y: number, x: number) => {
    west = Math.min(west, wrap(x - base)); east = Math.max(east, wrap(x - base))
    south = Math.min(south, y); north = Math.max(north, y)
  }
  for (let i = from; i < to; i++) extend(lat[order[i]], lng[order[i]])
  for (const s of spots) if (s.kind === 'match') extend(s.lat, s.lng)
  const midLat = (south + north) / 2
  const width = Math.max(60, (east - west) * METERS * Math.cos((midLat * Math.PI) / 180)), height = Math.max(60, (north - south) * METERS)
  view = { lat: midLat, lng: wrap(base + (west + east) / 2), scale: Math.min((el.clientWidth - 56) / width, (el.clientHeight - 76) / height) }
  redraw()
}

function projector(el: HTMLCanvasElement) {
  const kx = METERS * Math.cos((view.lat * Math.PI) / 180) * view.scale, ky = METERS * view.scale
  const w = el.clientWidth / 2, h = el.clientHeight / 2
  return { x: (lng: number) => w + wrap(lng - view.lng) * kx, y: (lat: number) => h - (lat - view.lat) * ky, kx, ky }
}

function redraw() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(draw)
}

function draw() {
  const el = canvas.value
  if (!el) return
  const ratio = Math.min(devicePixelRatio || 1, 2), w = el.clientWidth, h = el.clientHeight
  if (!w || !h) return
  el.width = Math.round(w * ratio)
  el.height = Math.round(h * ratio)
  const c = el.getContext('2d')!
  c.scale(ratio, ratio)
  const { track, spots } = props
  if (!track) return
  const style = getComputedStyle(el)
  const ink = (name: string) => style.getPropertyValue(name).trim()
  const { x, y } = projector(el)
  c.lineJoin = c.lineCap = 'round'
  for (const [kind, color, width, dash] of [[2, ink('--ui-text-muted'), 1.4, [2, 6]], [1, ink('--ts-path'), 3, []], [3, ink('--ts-conflict'), 3, [7, 5]]] as const) {
    c.strokeStyle = color
    c.lineWidth = width
    c.setLineDash(dash as unknown as number[])
    c.beginPath()
    let px = NaN, py = NaN, open = false
    for (let i = 1; i < track.t.length; i++) {
      if (links.value[i] !== kind) { open = false; continue }
      if (!open) {
        px = x(track.lng[i - 1]); py = y(track.lat[i - 1])
        c.moveTo(px, py)
        open = true
      }
      const nx = x(track.lng[i]), ny = y(track.lat[i])
      // 不到一个像素的移动合并，长轨迹也能当场重画
      if (Math.abs(nx - px) < 0.8 && Math.abs(ny - py) < 0.8 && links.value[i + 1] === kind) continue
      c.lineTo(nx, ny)
      px = nx; py = ny
    }
    c.stroke()
  }
  c.setLineDash([])
  const dot = (cx: number, cy: number, r: number, color: string) => {
    c.beginPath(); c.arc(cx, cy, r + 2, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill()
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = color; c.fill()
  }
  for (const kind of ['placed', 'saved', 'match'] as const) for (const s of spots) if (s.kind === kind) dot(x(s.lng), y(s.lat), 5, ink(`--ts-${kind}`))
  if (anchor.value !== null) {
    const cx = x(track.lng[anchor.value]), cy = y(track.lat[anchor.value])
    c.beginPath(); c.arc(cx, cy, 11, 0, Math.PI * 2); c.strokeStyle = ink('--ui-text-highlighted'); c.lineWidth = 2.5; c.stroke()
    c.font = `600 13px ${style.fontFamily}`
    const tw = c.measureText(props.anchorLabel).width + 14
    const left = Math.min(Math.max(6, cx - tw / 2), w - tw - 6), top = cy > 46 ? cy - 42 : cy + 18
    c.fillStyle = ink('--ui-text-highlighted'); c.beginPath(); c.roundRect(left, top, tw, 24, 6); c.fill()
    c.fillStyle = ink('--ui-bg'); c.textBaseline = 'middle'; c.fillText(props.anchorLabel, left + 7, top + 12.5)
  }
  // 比例尺：取 1、2、5 开头的整数
  const span = 90 / view.scale, unit = 10 ** Math.floor(Math.log10(span)), meters = unit * (span / unit >= 5 ? 5 : span / unit >= 2 ? 2 : 1)
  const right = w - 12, len = meters * view.scale
  c.strokeStyle = c.fillStyle = ink('--ui-text-muted'); c.lineWidth = 1.5
  c.beginPath(); c.moveTo(right - len, h - 16); c.lineTo(right - len, h - 11); c.lineTo(right, h - 11); c.lineTo(right, h - 16); c.stroke()
  c.font = `12px ${style.fontFamily}`; c.textAlign = 'right'; c.textBaseline = 'alphabetic'
  c.fillText(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, right, h - 20)
}

function zoom(by: number, at?: { x: number; y: number }) {
  const el = canvas.value
  if (!el || !props.track) return
  const old = projector(el)
  const next = Math.min(20, Math.max(0.00001, view.scale * by)), k = 1 - view.scale / next
  const dx = at ? at.x - el.clientWidth / 2 : 0, dy = at ? at.y - el.clientHeight / 2 : 0
  view = { lat: Math.max(-89, Math.min(89, view.lat - (dy / old.ky) * k)), lng: wrap(view.lng + (dx / old.kx) * k), scale: next }
  touched = true
  redraw()
}
function onWheel(e: WheelEvent) {
  if (!props.track) return
  e.preventDefault()
  zoom(Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.002), { x: e.offsetX, y: e.offsetY })
}

let drag: { x: number; y: number; moved: boolean } | null = null
function onDown(e: PointerEvent) {
  if (!props.track || e.button) return
  canvas.value!.setPointerCapture(e.pointerId)
  drag = { x: e.offsetX, y: e.offsetY, moved: false }
}
function onMove(e: PointerEvent) {
  if (!drag) return
  const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  const { kx, ky } = projector(canvas.value!)
  view = { ...view, lat: Math.max(-89, Math.min(89, view.lat + dy / ky)), lng: wrap(view.lng - dx / kx) }
  drag = { x: e.offsetX, y: e.offsetY, moved: true }
  touched = true
  redraw()
}
function onUp(e: PointerEvent) {
  const pressed = drag
  drag = null
  const { track } = props
  if (!pressed || pressed.moved || !track) return
  const { x, y } = projector(canvas.value!)
  let best = -1, near = 16
  for (let i = 0; i < track.t.length; i++) {
    const d = Math.hypot(x(track.lng[i]) - e.offsetX, y(track.lat[i]) - e.offsetY)
    if (d < near) { near = d; best = i }
  }
  if (best >= 0) anchor.value = best
}
function onKey(e: KeyboardEvent) {
  const { track } = props
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 60, PageDown: -60 }[e.key]
  if (!track || (!step && e.key !== 'Home' && e.key !== 'End')) return
  e.preventDefault()
  const last = track.order.length - 1
  let at = anchor.value === null ? (props.span ? firstAt(track, props.span[0]) : 0) : track.order.indexOf(anchor.value) + (step ?? 0)
  if (e.key === 'Home') at = 0
  if (e.key === 'End') at = last
  anchor.value = track.order[Math.min(last, Math.max(0, at))]
}

watch(() => props.track, () => fit(), { flush: 'post' })
watch(() => [props.spots, props.span], () => (touched ? redraw() : fit()), { flush: 'post' })
watch([links, anchor, () => props.anchorLabel, () => mode.value], redraw, { flush: 'post' })

let observer: ResizeObserver | null = null
onMounted(() => {
  canvas.value!.addEventListener('wheel', onWheel, { passive: false })
  observer = new ResizeObserver(() => (touched ? redraw() : fit()))
  observer.observe(canvas.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<style scoped>
.ts { position: relative; height: 100%; --ts-path: #007e79; --ts-conflict: #c2383d; --ts-match: #ff9f0a; --ts-saved: #128460; --ts-placed: #007aff; }
html.dark .ts { --ts-path: #6fcfc7; --ts-conflict: #ff8a80; }
.ts-canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
.ts-canvas:active { cursor: grabbing; }
.ts-canvas[aria-disabled='true'] { cursor: default; }
.ts-canvas:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -2px; border-radius: 10px; }
.ts-empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; pointer-events: none; }
.ts-legend { position: absolute; left: 10px; bottom: 8px; display: flex; flex-wrap: wrap; gap: 2px 12px; max-width: 65%; font-size: var(--sd-fs-cap); color: var(--ui-text); pointer-events: none; }
.ts-legend span { display: flex; align-items: center; gap: 5px; }
.ts-legend i { width: 9px; height: 9px; border-radius: 50%; }
.ts-legend .is-match { background: var(--ts-match); }
.ts-legend .is-saved { background: var(--ts-saved); }
.ts-legend .is-placed { background: var(--ts-placed); }
.ts-legend :is(.is-gap, .is-conflict) { width: 14px; height: 0; border-radius: 0; border-top: 2px dotted var(--ui-text-muted); }
.ts-legend .is-conflict { border-top: 2px dashed var(--ts-conflict); }
.ts-tools { position: absolute; left: 8px; top: 8px; display: flex; gap: 2px; border-radius: 9px; background: var(--pe-panel); box-shadow: 0 1px 6px #0003; }
.ts-tools svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
