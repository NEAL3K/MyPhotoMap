<template>
  <div class="ts">
    <div ref="host" class="ts-host"></div>
    <template v-if="map">
      <canvas ref="canvas" class="ts-canvas" aria-hidden="true"</canvas>
      <div v-if="active && nearby.length > 1" v-show="pin" class="ts-preview" :class="{ below }" :style="pin">
        <button v-if="nearby.length > 1" type="button" class="pe-icon" :aria-label="ui('上一张')" :disabled="index <= 0" @click="locate(nearby[index - 1])">
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <button type="button" class="ts-pin" :class="['is-' + active.kind, { 'is-picked': picked.has(active.id) }]"
          :aria-label="ui('定位照片 {0}', active.label)" :aria-description="picked.has(active.id) ? ui('已选') : undefined"
          @click="locate(active.id)">
          <img v-if="active.thumbnail" :key="active.id" :src="active.thumbnail" alt="" draggable="false" />
          <span v-if="picked.has(active.id)" class="ts-check" aria-hidden="true">✓</span>
          <span v-if="nearby.length > 1" class="ts-index">{{ index + 1 }} / {{ nearby.length }}</span>
        </button>
        <button v-if="nearby.length > 1" type="button" class="pe-icon" :aria-label="ui('下一张')" :disabled="index >= nearby.length - 1" @click="locate(nearby[index + 1])">
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
      <div class="ts-legend">
        <span v-for="k in legend" :key="k.key"><i :class="`is-${k.key}`"></i>{{ k.label }}</span>
      </div>
      <div class="ts-tools">
        <button type="button" class="pe-icon" :aria-label="ui('放大')" @click="map.zoomIn()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-label="ui('缩小')" @click="map.zoomOut()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        <button type="button" class="pe-icon" :aria-expanded="expanded" :aria-label="expandLabel" v-tooltip="expandLabel" @click="emit('toggleExpand')">
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
            <path :d="expanded ? 'M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4' : 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'" />
          </svg>
        </button>
        <button type="button" class="pe-icon ts-fit" :aria-label="ui('适应')" v-tooltip="ui('显示全部轨迹')" @click="fit()">{{ ui('适应') }}</button>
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

export type Spot = { id: string; label: string; thumbnail?: string; lat: number; lng: number; kind: 'match' | 'saved' | 'placed' }
const props = defineProps<{
  track: GpxTrack
  spots: Spot[]
  picked: Set<string>
  expanded: boolean
  expandLabel: string
  currentId?: string
  limitMs: number
  record: number | null
  estimate: [number, number] | null
}>()
const emit = defineEmits<{ (e: 'locate', id: string): void; (e: 'toggleExpand'): void }>()
type Hit = { id: string; x: number; y: number; radius: number }
let hits: Hit[] = []
const pin = shallowRef<{ left: string; top: string; '--tip-offset': string } | null>(null)
const below = ref(false)

const canvas = ref<HTMLCanvasElement | null>(null)
const mode = useColorMode()
const host = ref<HTMLElement | null>(null)
const map = shallowRef<MapboxMap | null>(null)
const geometry = computed(() => trackGeometry(props.track, props.limitMs))
const active = computed(() => props.spots.find(s => s.id === props.currentId))
// 只在点照片时记下重叠的照片，地图移动不重新挑图。失去位置的照片退出这组。
const overlap = shallowRef<string[]>([])
const nearby = computed(() => {
  if (!overlap.value.length) return []
  const ids = new Set(props.spots.map(s => s.id))
  return overlap.value.filter(id => ids.has(id))
})
const index = computed(() => nearby.value.indexOf(props.currentId ?? ''))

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
  m.fitBounds([[west, south], [east, north]], { duration: 0, retainPadding: false, maxZoom: 17, padding: Math.min(64, m.getContainer().clientHeight / 4) })
}

function locate(id: string) {
  // 放大后原来重叠的点可能已经分开。只有主动翻到画面外的照片才把它移回来。
  const s = props.spots.find(s => s.id === id)
  const m = map.value
  if (m && s && !hits.some(h => h.id === id)) {
    m.panTo([s.lng, s.lat], { duration: document.documentElement.dataset.motion === 'low' ? 0 : 350 })
  }
  emit('locate', id)
}

// 只移动视野。用原始记录点确定范围，避免核对某一行时另外两点移出画面。
function inspect() {
  overlap.value = []
  const m = map.value
  if (!m) return
  const { track, estimate, record } = props
  const point = (i: number) => ({ lng: track.lng[i], lat: track.lat[i] })
  const target = record === null ? active.value : point(record)
  if (!target) return fit()
  const duration = document.documentElement.dataset.motion === 'low' ? 0 : 300
  if (!estimate) {
    m.easeTo({ center: [target.lng, target.lat], zoom: Math.max(16.8, m.getZoom()), duration })
    return
  }
  const pair = estimate.map(point)
  const dx = Math.max(...pair.map(p => Math.abs(p.lng - target.lng)))
  const dy = Math.max(...pair.map(p => Math.abs(p.lat - target.lat)))
  const bounds = m.getContainer()
  const padding = Math.min(72, bounds.clientWidth / 4, bounds.clientHeight / 4)
  m.fitBounds([[target.lng - dx, target.lat - dy], [target.lng + dx, target.lat + dy]],
    { padding, retainPadding: false, maxZoom: 19, duration })
}
defineExpose({ inspect })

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
  const dot = (cx: number, cy: number, r: number, color: string) => {
    c.beginPath(); c.arc(cx, cy, r + 2, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill()
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = color; c.fill()
  }
  const paintPhoto = (x: number, y: number, radius: number, color: string, selected: boolean) => {
    dot(x, y, radius, color)
    if (!selected) return
    c.beginPath(); c.moveTo(x - 4, y); c.lineTo(x - 1, y + 3); c.lineTo(x + 4, y - 3)
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke()
  }
  hits = []
  pin.value = null
  for (const kind of ['placed', 'saved', 'match', 'picked'] as const) {
    const selected = kind === 'picked'
    const color = ink(`--ts-${kind}`)
    const radius = selected ? 8 : 5
    for (const s of groups.value[kind]) {
      const { x, y } = project(s.lng, s.lat)
      if (x < -10 || x > w + 10 || y < -10 || y > h + 10) continue
      hits.push({ id: s.id, x, y, radius: s.id === props.currentId ? 12 : radius + 2 })
      paintPhoto(x, y, radius, color, selected)
    }
  }
  // 弧线只表示轨迹形状。核对位置时，在参与估算的两个原始点之间画直线。
  const pair = props.estimate?.map(projectRecord)
  if (pair) {
    const [a, b] = pair
    c.save()
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y)
    c.lineWidth = 4; c.strokeStyle = '#fff'; c.stroke()
    c.setLineDash([4, 3]); c.lineWidth = 2; c.strokeStyle = '#a55c0a'; c.stroke()
    c.restore()
    for (const p of pair) dot(p.x, p.y, 5, '#00857b')
  }
  if (props.record !== null) {
    const p = projectRecord(props.record)
    dot(p.x, p.y, 6, '#00857b')
  }
  const photo = active.value
  if (!photo) return
  const { x, y } = project(photo.lng, photo.lat)
  if (x < 0 || x > w || y < 0 || y > h) return
  const selected = props.picked.has(photo.id)
  paintPhoto(x, y, props.record === null ? 10 : 8, ink(selected ? '--ts-picked' : '--ts-' + photo.kind), selected)
  if (nearby.value.length > 1 && props.record === null) {
    const left = Math.max(68, Math.min(w - 68, x))
    pin.value = { left: left + 'px', top: y + 'px', '--tip-offset': x - left + 'px' }
  }
}

function underPointer(hit: Hit, p: MapMouseEvent['point']) {
  return (hit.x - p.x) ** 2 + (hit.y - p.y) ** 2 <= hit.radius ** 2
}

function hover(e: MapMouseEvent) {
  e.target.getCanvas().style.cursor = hits.some(h => underPointer(h, e.point)) ? 'pointer' : ''
}

function pickPoint(e: MapMouseEvent) {
  const distance = (h: Hit) => Math.hypot(h.x - e.point.x, h.y - e.point.y)
  const group = hits.filter(h => underPointer(h, e.point)).reverse().sort((a, b) => distance(a) - distance(b))
  overlap.value = group.map(h => h.id)
  if (group.length) {
    below.value = group[0].y < 86
    locate(group[0].id)
  }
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
watch([canvas, () => props.currentId, overlap, () => props.spots, () => props.picked,
  () => props.record, () => props.estimate, () => mode.value], draw, { flush: 'post' })
onBeforeUnmount(() => bind(null))
</script>

<style scoped>
.ts { position: relative; height: 100%; --ts-match: #ff9f0a; --ts-saved: #128460; --ts-placed: #007aff; --ts-picked: #926916; }
.ts-host, .ts-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.ts-canvas { pointer-events: none; }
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
.ts-check, .ts-legend .is-picked { display: grid; place-items: center; background: var(--ts-picked); color: white; border-radius: 50%; font: bold 12px/1 sans-serif; }
.ts-check { position: absolute; right: -5px; top: -5px; width: 17px; height: 17px; border: 1px solid white; }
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
.ts-tools .ts-fit { width: auto; padding-inline: 9px; font-size: var(--sd-fs-body); }
.ts-preview svg, .ts-tools svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
