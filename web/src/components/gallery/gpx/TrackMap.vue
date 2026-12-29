<template>
  <div class="ts">
    <div ref="host" class="ts-host"></div>
    <template v-if="map">
      <canvas ref="canvas" class="ts-canvas" role="slider" tabindex="0" :aria-label="ui('轨迹点')" :aria-valuenow="anchor ?? 0" :aria-valuemin="0"
        :aria-valuemax="track.t.length - 1" :aria-valuetext="anchorLabel || ui('在轨迹上点选')" @keydown="onKey"></canvas>
      <button v-for="pin in pins" :key="pin.spot.id" type="button" class="ts-pin" :class="['is-' + pin.spot.kind, { 'is-picked': picked.has(pin.spot.id) }]"
        :style="{ left: pin.x + 'px', top: pin.y + 'px' }" :aria-label="ui('定位照片 {0}', pin.spot.label)"
        :aria-description="picked.has(pin.spot.id) ? ui('已选') : undefined" v-tooltip="pin.spot.label" @click="locate(pin.spot.id)">
        <img v-if="pin.spot.thumbnail" :src="pin.spot.thumbnail" alt="" draggable="false" />
        <CameraMark v-if="cameraIds.has(pin.spot.id)" class="ts-camera" />
        <span v-if="picked.has(pin.spot.id)" class="ts-check" aria-hidden="true">✓</span>
      </button>
      <span v-if="bubble && anchorLabel" class="ts-time" :style="bubble" aria-hidden="true">{{ anchorLabel }}</span>
      <div class="ts-legend">
        <span v-for="k in legend" :key="k.key"><i :class="`is-${k.key}`"></i>{{ k.label }}</span>
      </div>
      <div class="ts-tools">
        <button type="button" class="pe-icon" :aria-label="ui('放大')" @click="map.zoomIn()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-label="ui('缩小')" @click="map.zoomOut()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-label="ui('显示全部轨迹')" v-tooltip="ui('显示全部轨迹')" @click="fit()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg></button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ui } from '../../../composables/uiText'
import { useColorMode } from '../../../composables/colorMode'
import type { Map as MapboxMap, MapMouseEvent } from 'mapbox-gl'
import { usePlaceMap } from '../place/placeMap'
import { trackGeometry, showTrack, hideTrack } from './trackLayers'
import type { GpxTrack } from '../../../utils/gpx'
import CameraMark from './CameraMark.vue'

export type Spot = { id: string; label: string; thumbnail?: string; lat: number; lng: number; kind: 'match' | 'saved' | 'placed' }
const props = defineProps<{
  track: GpxTrack
  spots: Spot[]
  picked: Set<string>
  cameraIds: Set<string>
  limitMs: number
  /** 点选的轨迹点显示什么时间 */
  anchorLabel: string
}>()
const emit = defineEmits<{ (e: 'locate', id: string): void }>()
type Pin = { spot: Spot; x: number; y: number }
const pins = shallowRef<Pin[]>([])
const bubble = shallowRef<{ left: string; top: string } | null>(null)
const anchor = defineModel<number | null>('anchor', { required: true })

const canvas = ref<HTMLCanvasElement | null>(null)
const mode = useColorMode()
const host = ref<HTMLElement | null>(null)
const map = shallowRef<MapboxMap | null>(null)
const geometry = computed(() => trackGeometry(props.track, props.limitMs))
const focused = ref('')
let frame = 0

usePlaceMap(host, () => ({
  key: 'gpx', point: { lng: props.track.lng[0], lat: props.track.lat[0] },
  draggable: false, pin: false, onMap: bind,
}))

const legend = computed(() => [
  { key: 'picked', label: ui('已选'), on: !!props.picked.size },
  { key: 'match', label: ui('可推算'), on: props.spots.some((s) => s.kind === 'match' && !props.picked.has(s.id)) },
  { key: 'saved', label: ui('已填'), on: props.spots.some((s) => s.kind === 'saved') },
  { key: 'placed', label: ui('已有地点'), on: props.spots.some((s) => s.kind === 'placed') },
].filter((k) => k.on))

// 缩略图先占位，圆点最后画，重叠时优先看到勾选的照片。只重画，不重置视野。
const groups = computed(() => {
  const out: Record<Spot['kind'] | 'picked', Spot[]> = { picked: [], match: [], saved: [], placed: [] }
  for (const s of props.spots) out[props.picked.has(s.id) ? 'picked' : s.kind].push(s)
  return out
})

function fit() {
  const m = map.value
  if (!m) return
  const { lat, lng } = props.track
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity
  for (let i = 0; i < lat.length; i++) {
    west = Math.min(west, lng[i]); east = Math.max(east, lng[i])
    south = Math.min(south, lat[i]); north = Math.max(north, lat[i])
  }
  focused.value = ''
  m.stop()
  m.resize()
  m.fitBounds([[west, south], [east, north]], { duration: 0, maxZoom: 17, padding: Math.min(64, m.getContainer().clientHeight / 4) })
}

function locate(id: string) {
  focused.value = id
  redraw()
  emit('locate', id)
}

function focusPhoto(id: string) {
  const spot = props.spots.find(s => s.id === id)
  focused.value = spot?.id ?? ''
  const m = map.value
  if (spot && m) {
    m.easeTo({ center: [spot.lng, spot.lat], zoom: Math.max(15, m.getZoom()), duration: document.documentElement.dataset.motion === 'low' ? 0 : 350 })
  }
  redraw()
}
defineExpose({ focusPhoto })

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
  const m = map.value
  if (!m) return
  const project = (lng: number, lat: number) => m.project([lng, lat])
  const dot = (cx: number, cy: number, r: number, color: string) => {
    c.beginPath(); c.arc(cx, cy, r + 2, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill()
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = color; c.fill()
  }
  // 密集处只画放得下的缩略图，其余保留圆点；平移、放大后按新的可见区域重排。
  const labels: Pin[] = []
  const occupied = new Set<number>()
  const cell = 46
  const cols = Math.floor(w / cell), rows = Math.floor((h - 114) / cell)
  // 先给圆点和对准点留位，避免缩略图截住对准轨迹的点击。
  const reserve = (cx: number, cy: number) => {
    const i = Math.floor(cx / cell), j = Math.floor((cy - 44) / cell)
    if (i >= 0 && i < cols && j >= 0 && j < rows) occupied.add(j * cols + i)
  }
  for (const s of spots) {
    const p = project(s.lng, s.lat)
    reserve(p.x, p.y)
  }
  // 气泡在缩略图上层，夹在工具栏与图例之间。排缩略图时也给它留位。
  const pos = anchor.value === null ? null : project(track.lng[anchor.value], track.lat[anchor.value])
  const point = pos && pos.x >= 0 && pos.y >= 0 && pos.x <= w && pos.y <= h ? { cx: pos.x, cy: pos.y } : null
  if (point) reserve(point.cx, point.cy)
  const edge = props.anchorLabel.includes(' ') ? 70 : 46
  const left = point ? Math.max(edge, Math.min(w - edge, point.cx)) : 0
  const top = point ? Math.max(46, Math.min(h - 88, point.cy > 90 ? point.cy - 44 : point.cy + 18)) : 0
  bubble.value = point ? { left: left + 'px', top: top + 'px' } : null
  const { picked, match, saved, placed } = groups.value
  const gold = ink('--ts-picked'), muted = ink('--ui-text-muted')
  const active = spots.find(s => s.id === focused.value)
  const sequence = [...picked, ...match, ...saved, ...placed]
  if (active) sequence.unshift(...sequence.splice(sequence.indexOf(active), 1))
  for (const spot of sequence) {
    const { x: cx, y: cy } = project(spot.lng, spot.lat)
    if (labels.length >= 40) break
    if (cx < 0 || cy < 0 || cx > w || cy > h || !spot.thumbnail) continue
    const col = Math.floor(cx / cell), row = Math.floor((cy - 44) / cell)
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1], [2, 0], [-2, 0], [2, -1], [-2, -1], [2, 1], [-2, 1]]) {
      const i = col + dx, j = row + dy, key = j * cols + i
      if (i < 0 || i >= cols || j < 0 || j >= rows || occupied.has(key)) continue
      const px = (i + .5) * cell, py = (j + .5) * cell + 44
      if (Math.hypot(px - cx, py - cy) < 32) continue
      if (point && Math.abs(px - left) < edge + 22 && Math.abs(py - top - 12) < 35) continue
      labels.push({ spot, x: px, y: py })
      occupied.add(key)
      const selected = props.picked.has(spot.id)
      c.lineWidth = selected ? 2 : 1
      c.strokeStyle = selected ? gold : muted
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(px, py); c.stroke()
      break
    }
  }
  pins.value = labels
  for (const kind of ['placed', 'saved', 'match'] as const) {
    const color = ink(`--ts-${kind}`)
    for (const s of groups.value[kind]) {
      const p = project(s.lng, s.lat)
      dot(p.x, p.y, 5, color)
    }
  }
  for (const s of picked) {
    const { x: cx, y: cy } = project(s.lng, s.lat)
    dot(cx, cy, 8, gold)
    c.beginPath(); c.moveTo(cx - 4, cy); c.lineTo(cx - 1, cy + 3); c.lineTo(cx + 4, cy - 3)
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke()
  }
  if (active) {
    const p = project(active.lng, active.lat)
    c.beginPath(); c.arc(p.x, p.y, 13, 0, Math.PI * 2); c.lineWidth = 3; c.strokeStyle = '#222'; c.stroke()
  }
  if (point) {
    const { cx, cy } = point
    c.beginPath(); c.arc(cx, cy, 12, 0, Math.PI * 2); c.strokeStyle = ink('--ui-text-highlighted'); c.lineWidth = 2.5; c.stroke()
  }
}

function pickPoint(e: MapMouseEvent) {
  const m = map.value
  if (!m) return
  const { track } = props
  let best = -1, near = 16
  for (let i = 0; i < track.t.length; i++) {
    const d = m.project([track.lng[i], track.lat[i]]).dist(e.point)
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
  let at = anchor.value === null ? 0 : track.order.indexOf(anchor.value) + (step ?? 0)
  if (e.key === 'Home') at = 0
  if (e.key === 'End') at = last
  anchor.value = track.order[Math.min(last, Math.max(0, at))]
}

function updateRoute() {
  if (map.value) showTrack(map.value, geometry.value)
}

function bind(next: MapboxMap | null) {
  const m = map.value
  if (m === next) return
  if (m) {
    m.off('idle', ensureRoute)
    m.off('style.load', updateRoute)
    m.off('move', redraw)
    m.off('resize', redraw)
    m.off('click', pickPoint)
    hideTrack(m)
  }
  map.value = next
  if (!next) return
  next.on('style.load', updateRoute)
  next.on('move', redraw)
  next.on('resize', redraw)
  next.on('click', pickPoint)
  fit()
  if (next.isStyleLoaded()) updateRoute()
  else next.once('idle', ensureRoute)
  redraw()
}

function ensureRoute() {
  const m = map.value
  if (m && !m.getSource('pm-gpx') && m.isStyleLoaded()) updateRoute()
}
watch(geometry, () => { if (map.value?.getSource('pm-gpx')) updateRoute() })
watch([anchor, () => props.spots, () => props.picked, () => props.anchorLabel, () => mode.value], redraw, { flush: 'post' })
onBeforeUnmount(() => {
  bind(null)
  cancelAnimationFrame(frame)
})
</script>

<style scoped>
.ts { position: relative; height: 100%; --ts-match: #ff9f0a; --ts-saved: #128460; --ts-placed: #007aff; --ts-picked: #926916; }
.ts-host, .ts-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.ts-canvas { pointer-events: none; }
.ts-canvas:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -2px; border-radius: 10px; }
.ts-pin { position: absolute; transform: translate(-50%, -50%); width: 38px; height: 38px; border: 2px solid var(--ts-match); padding: 0; overflow: hidden; border-radius: 8px; box-shadow: 0 2px 6px #0004; cursor: pointer; }
.ts-pin.is-saved { border-color: var(--ts-saved); }
.ts-pin.is-placed { border-color: var(--ts-placed); }
.ts-pin.is-picked { border-color: var(--ts-picked); box-shadow: 0 0 0 2px white, 0 2px 6px #0007; overflow: visible; }
.ts-pin.is-picked img { border-radius: 6px; }
.ts-camera { position: absolute; bottom: 0; left: 0; color: white; background: #000b; border-radius: 4px; }
.ts-check, .ts-legend .is-picked { display: grid; place-items: center; background: var(--ts-picked); color: white; border-radius: 50%; font: bold 12px/1 sans-serif; }
.ts-check { position: absolute; right: -5px; top: -5px; width: 17px; height: 17px; border: 1px solid white; }
.ts-time { position: absolute; z-index: 3; transform: translateX(-50%); pointer-events: none; padding: 0 7px; border-radius: 6px; color: var(--ui-bg); background: var(--ui-text-highlighted); white-space: nowrap; font-size: 13px; font-weight: 600; line-height: 24px; font-variant-numeric: tabular-nums; }
.ts-pin img { width: 100%; height: 100%; object-fit: cover; }
.ts-legend { position: absolute; left: 10px; bottom: 32px; padding: 4px 8px; background: var(--pe-panel); border-radius: 7px; display: flex; flex-wrap: wrap; gap: 2px 12px; max-width: 65%; font-size: var(--sd-fs-cap); color: var(--ui-text); pointer-events: none; }
.ts-legend span { display: flex; align-items: center; gap: 5px; }
.ts-legend i { width: 9px; height: 9px; border-radius: 50%; }
.ts-legend .is-match { background: var(--ts-match); }
.ts-legend .is-picked { width: 14px; height: 14px; }
.ts-legend .is-picked::before { content: '✓'; }
.ts-legend .is-saved { background: var(--ts-saved); }
.ts-legend .is-placed { background: var(--ts-placed); }
.ts-tools { position: absolute; left: 8px; top: 8px; display: flex; gap: 2px; border-radius: 9px; background: var(--pe-panel); box-shadow: 0 1px 6px #0003; }
.ts-tools svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
