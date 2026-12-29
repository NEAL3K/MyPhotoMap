<template>
  <div class="ts">
    <div ref="host" class="ts-host"></div>
    <template v-if="map">
      <canvas ref="canvas" class="ts-canvas" role="slider" :tabindex="canAlign ? 0 : -1" :aria-disabled="!canAlign" :aria-label="ui('用轨迹校时')" :aria-valuenow="anchor ?? 0" :aria-valuemin="0"
        :aria-valuemax="track.t.length - 1" :aria-valuetext="anchorLabel || ui('在轨迹上点选')" @keydown="onKey"></canvas>
      <div v-if="active" v-show="pin" class="ts-preview" :class="{ below }" :style="pin">
        <button v-if="nearby.length > 1" type="button" class="pe-icon" :aria-label="ui('上一张')" :disabled="index <= 0" @click="locate(nearby[index - 1])">
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <button type="button" class="ts-pin" :class="['is-' + active.kind, { 'is-picked': picked.has(active.id) }]"
          :aria-label="ui('定位照片 {0}', active.label)" :aria-description="picked.has(active.id) ? ui('已选') : undefined"
          v-tooltip="active.label" @click="locate(active.id)">
          <img v-if="active.thumbnail" :key="active.id" :src="active.thumbnail" alt="" draggable="false" />
          <CameraMark v-if="cameraIds.has(active.id)" class="ts-camera" />
          <span v-if="picked.has(active.id)" class="ts-check" aria-hidden="true">✓</span>
          <span v-if="nearby.length > 1" class="ts-index">{{ index + 1 }} / {{ nearby.length }}</span>
        </button>
        <button v-if="nearby.length > 1" type="button" class="pe-icon" :aria-label="ui('下一张')" :disabled="index >= nearby.length - 1" @click="locate(nearby[index + 1])">
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
      <span v-if="bubble && anchorLabel" class="ts-time" :style="bubble" aria-hidden="true">{{ ui('校时 {0}', anchorLabel) }}</span>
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
  canAlign: boolean
  record: number | null
  estimate: [number, number] | null
  /** 点选的轨迹点显示什么时间 */
  anchorLabel: string
}>()
const emit = defineEmits<{ (e: 'locate', id: string): void }>()
type Hit = { id: string; x: number; y: number; radius: number }
let hits: Hit[] = []
const pin = shallowRef<{ left: string; top: string; '--tip-offset': string } | null>(null)
const below = ref(false)
const bubble = shallowRef<{ left: string; top: string } | null>(null)
const anchor = defineModel<number | null>('anchor', { required: true })

const canvas = ref<HTMLCanvasElement | null>(null)
const mode = useColorMode()
const host = ref<HTMLElement | null>(null)
const map = shallowRef<MapboxMap | null>(null)
const geometry = computed(() => trackGeometry(props.track, props.limitMs))
const focused = ref('')
const active = computed(() => props.spots.find(s => s.id === focused.value))
// 只在点照片时记下重叠的照片，地图移动不重新挑图。校时后没有位置的退出这组。
const overlap = shallowRef<string[]>([])
const nearby = computed(() => {
  if (!overlap.value.length) return []
  const ids = new Set(props.spots.map(s => s.id))
  return overlap.value.filter(id => ids.has(id))
})
const index = computed(() => nearby.value.indexOf(focused.value))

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

// 可推算和已勾选的点画在上面，点中同一位置时也按这个顺序核对。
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
  m.stop()
  m.resize()
  m.fitBounds([[west, south], [east, north]], { duration: 0, maxZoom: 17, padding: Math.min(64, m.getContainer().clientHeight / 4) })
}

function locate(id: string) {
  anchor.value = null
  focused.value = id
  // 放大后原来重叠的点可能已经分开。只有主动翻到画面外的照片才把它移回来。
  const s = active.value
  const m = map.value
  if (m && s && !hits.some(h => h.id === id)) {
    m.panTo([s.lng, s.lat], { duration: document.documentElement.dataset.motion === 'low' ? 0 : 350 })
  }
  emit('locate', id)
}

function look(lng: number, lat: number, zoom: number) {
  const m = map.value
  if (m) m.easeTo({ center: [lng, lat], zoom: Math.max(zoom, m.getZoom()), duration: document.documentElement.dataset.motion === 'low' ? 0 : 300 })
}

function focusPhoto(id: string, fromTimeline = false) {
  anchor.value = null
  if (!fromTimeline || id !== focused.value) overlap.value = []
  below.value = false
  const spot = props.spots.find(s => s.id === id)
  focused.value = spot?.id ?? ''
  if (spot) look(spot.lng, spot.lat, fromTimeline ? 16.8 : 15)
}
function showRecord(i: number) {
  look(props.track.lng[i], props.track.lat[i], 16.8)
}
defineExpose({ focusPhoto, showRecord })

function draw() {
  const el = canvas.value
  if (!el) return
  const ratio = Math.min(devicePixelRatio || 1, 2), w = el.clientWidth, h = el.clientHeight
  if (!w || !h) return
  const width = Math.round(w * ratio), height = Math.round(h * ratio)
  if (el.width !== width) el.width = width
  if (el.height !== height) el.height = height
  const c = el.getContext('2d')!
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.clearRect(0, 0, w, h)
  const { track } = props
  const style = getComputedStyle(el)
  const ink = (name: string) => style.getPropertyValue(name).trim()
  const m = map.value
  if (!m) return
  const project = (lng: number, lat: number) => m.project([lng, lat])
  const projectRecord = (i: number) => project(track.lng[i], track.lat[i])
  // 曲线仅供浏览。核对照片时用虚线标出实际参与估算的原始线段。
  if (props.estimate && anchor.value === null) {
    const [a, b] = props.estimate.map(projectRecord)
    c.save()
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y)
    c.setLineDash([4, 4]); c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke()
    c.restore()
  }
  const dot = (cx: number, cy: number, r: number, color: string) => {
    c.beginPath(); c.arc(cx, cy, r + 2, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill()
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = color; c.fill()
  }
  // 对准点的时间保留在地图内部。
  const pos = anchor.value === null ? null : project(track.lng[anchor.value], track.lat[anchor.value])
  const point = pos && pos.x >= 0 && pos.y >= 0 && pos.x <= w && pos.y <= h ? { cx: pos.x, cy: pos.y } : null
  const edge = props.anchorLabel.includes(' ') ? 108 : 82
  const left = point ? Math.max(edge, Math.min(w - edge, point.cx)) : 0
  const top = point ? Math.max(46, Math.min(h - 88, point.cy > 90 ? point.cy - 44 : point.cy + 18)) : 0
  bubble.value = point ? { left: left + 'px', top: top + 'px' } : null
  hits = []
  pin.value = null
  for (const kind of ['placed', 'saved', 'match', 'picked'] as const) {
    const selected = kind === 'picked'
    const color = ink(`--ts-${kind}`)
    const radius = selected ? 8 : 5
    for (const s of groups.value[kind]) {
      const { x, y } = project(s.lng, s.lat)
      if (x < -10 || x > w + 10 || y < -10 || y > h + 10) continue
      hits.push({ id: s.id, x, y, radius: radius + 2 })
      dot(x, y, radius, color)
      if (selected) {
        c.beginPath(); c.moveTo(x - 4, y); c.lineTo(x - 1, y + 3); c.lineTo(x + 4, y - 3)
        c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke()
      }
    }
  }
  if (props.record !== null && anchor.value === null) {
    const { x, y } = projectRecord(props.record)
    c.beginPath(); c.arc(x, y, 8, 0, Math.PI * 2)
    c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke()
    c.strokeStyle = '#1266e6'; c.lineWidth = 3; c.stroke()
  } else if (active.value && anchor.value === null) {
    const { x, y } = project(active.value.lng, active.value.lat)
    if (x >= 0 && x <= w && y >= 0 && y <= h) {
      const pad = nearby.value.length > 1 ? 68 : 34
      const left = Math.max(pad, Math.min(w - pad, x))
      pin.value = { left: left + 'px', top: y + 'px', '--tip-offset': x - left + 'px' }
    }
  }
  if (point) {
    const { cx, cy } = point
    c.beginPath(); c.moveTo(cx, cy - 5); c.lineTo(cx + 5, cy); c.lineTo(cx, cy + 5); c.lineTo(cx - 5, cy); c.closePath()
    c.fillStyle = '#006c64'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke()
  }
}

function underPointer(hit: Hit, p: MapMouseEvent['point']) {
  return (hit.x - p.x) ** 2 + (hit.y - p.y) ** 2 <= hit.radius ** 2
}

function hover(e: MapMouseEvent) {
  e.target.getCanvas().style.cursor = hits.some(h => underPointer(h, e.point)) ? 'pointer' : ''
}

function selectAnchor(i: number) {
  focused.value = ''
  overlap.value = []
  anchor.value = i
}

function pickPoint(e: MapMouseEvent) {
  const m = map.value
  if (!m) return
  // 点得很近时按中心距离判断。照片中心留出取整余量，同处的照片优先核对画在最上面的一张。
  const distance = (h: Hit) => Math.hypot(h.x - e.point.x, h.y - e.point.y)
  const group = hits.filter(h => underPointer(h, e.point)).reverse().sort((a, b) => distance(a) - distance(b))
  const { track } = props
  let best = -1, near = group.length ? distance(group[0]) : 16
  if (props.canAlign && near > 3) {
    for (let i = 0; i < track.t.length; i++) {
      const d = m.project([track.lng[i], track.lat[i]]).dist(e.point)
      if (d < near) { near = d; best = i }
    }
  }
  if (best >= 0) return selectAnchor(best)
  overlap.value = group.map(h => h.id)
  if (group.length) {
    below.value = group[0].y < 86
    locate(group[0].id)
  } else {
    focused.value = ''
  }
}

function onKey(e: KeyboardEvent) {
  if (!props.canAlign) return
  const { track } = props
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 60, PageDown: -60 }[e.key]
  if (!track || (!step && e.key !== 'Home' && e.key !== 'End')) return
  e.preventDefault()
  const last = track.order.length - 1
  let at = anchor.value === null ? 0 : track.order.indexOf(anchor.value) + (step ?? 0)
  if (e.key === 'Home') at = 0
  if (e.key === 'End') at = last
  selectAnchor(track.order[Math.min(last, Math.max(0, at))])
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
    m.off('move', draw)
    m.off('resize', draw)
    m.off('click', pickPoint)
    m.off('mousemove', hover)
    m.getCanvas().style.cursor = ''
    hideTrack(m)
  }
  map.value = next
  if (!next) return
  next.on('style.load', updateRoute)
  // Mapbox 在移动这一帧已经更新投影，再等一帧会让照片点落后于路线。
  next.on('move', draw)
  next.on('resize', draw)
  next.on('click', pickPoint)
  next.on('mousemove', hover)
  fit()
  if (next.isStyleLoaded()) updateRoute()
  else next.once('idle', ensureRoute)
}

function ensureRoute() {
  const m = map.value
  if (m && !m.getSource('pm-gpx') && m.isStyleLoaded()) updateRoute()
}
watch(geometry, () => { if (map.value?.getSource('pm-gpx')) updateRoute() })
watch([canvas, focused, overlap, anchor, () => props.spots, () => props.picked, () => props.anchorLabel,
  () => props.record, () => props.estimate, () => mode.value], draw, { flush: 'post' })
onBeforeUnmount(() => bind(null))
</script>

<style scoped>
.ts { position: relative; height: 100%; --ts-match: #ff9f0a; --ts-saved: #128460; --ts-placed: #007aff; --ts-picked: #926916; }
.ts-host, .ts-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.ts-canvas { pointer-events: none; }
.ts-canvas:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -2px; border-radius: 10px; }
.ts-preview { position: absolute; transform: translate(-50%, calc(-100% - 18px)); display: flex; align-items: center; border-radius: 10px; background: var(--pe-panel); box-shadow: 0 2px 6px #0004; }
.ts-preview.below { transform: translate(-50%, 18px); }
.ts-preview::after { content: ''; position: absolute; left: calc(50% + var(--tip-offset)); top: 100%; transform: translateX(-50%); border: 6px solid transparent; border-top-color: var(--pe-panel); pointer-events: none; }
.ts-preview.below::after { top: auto; bottom: 100%; border-color: transparent transparent var(--pe-panel); }
.ts-index { position: absolute; inset: auto 0 0; background: #000a; color: white; font-size: 11px; border-radius: 0 0 6px 6px; }
.ts-pin { position: relative; width: 56px; height: 56px; border: 2px solid var(--ts-match); padding: 0; overflow: hidden; border-radius: 8px; box-shadow: 0 2px 6px #0004; cursor: pointer; }
.ts-pin.is-saved { border-color: var(--ts-saved); }
.ts-pin.is-placed { border-color: var(--ts-placed); }
.ts-pin.is-picked { border-color: var(--ts-picked); box-shadow: 0 0 0 2px white, 0 2px 6px #0007; overflow: visible; }
.ts-pin.is-picked img { border-radius: 6px; }
.ts-camera { position: absolute; top: 0; left: 0; color: white; background: #000b; border-radius: 4px; }
.ts-check, .ts-legend .is-picked { display: grid; place-items: center; background: var(--ts-picked); color: white; border-radius: 50%; font: bold 12px/1 sans-serif; }
.ts-check { position: absolute; right: -5px; top: -5px; width: 17px; height: 17px; border: 1px solid white; }
.ts-time { position: absolute; z-index: 3; transform: translateX(-50%); pointer-events: none; padding: 0 7px; border-radius: 6px; color: white; background: #006c64; white-space: nowrap; font-size: 13px; font-weight: 600; line-height: 24px; font-variant-numeric: tabular-nums; }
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
.ts-preview svg, .ts-tools svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
