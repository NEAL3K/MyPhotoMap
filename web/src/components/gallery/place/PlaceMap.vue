<template>
  <div v-show="view" class="pm">
    <MiniMapNoKey v-if="loaded && !token" />
    <div v-show="token" ref="mapEl" class="pm-canvas"></div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
// 「地点」界面里的地图：一枚图钉，可以拖动；常用地点另外画出范围圆和范围内外的照片
import { ref, watch } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon, type MapTheme } from '../../../composables/useMapCommon'
import { useMapboxToken } from '../../../composables/mapboxToken'
import { useMapWithToken } from '../../../composables/useMapWithToken'
import MiniMapNoKey from '../../map/MiniMapNoKey.vue'
import { distanceMeters } from '../../../utils/photoPoint'
import { FAVORITE_RADIUS, type LatLng } from '../../../utils/placesApi'
import { renderedPoi } from './mapPick'
import { fitVisible, mapPadding, type PlaceMapView } from './placeMap'

const props = defineProps<{ view: PlaceMapView | null; theme?: MapTheme }>()

const emit = defineEmits<{ (e: 'pan', p: LatLng): void }>()
const ZOOM = 14.5
const ACCENT = '#007aff'
const source = useMapboxToken()
const { token, loaded } = source
const mapEl = ref<HTMLDivElement | null>(null)
const { applyStyle, applyFog, setupMapWatchers, createMapboxMap, lang } = useMapCommon(props.theme)

let map: mapboxgl.Map | null = null
/** 手动移动或缩放过地图 */
let panned = false
let pin: mapboxgl.Marker | null = null
let ghost: mapboxgl.Marker | null = null
let handle: mapboxgl.Marker | null = null
let handleEl: HTMLDivElement | null = null
let handleLabel: HTMLSpanElement | null = null
let draggingHandle = false
let ro: ResizeObserver | null = null
setupMapWatchers(() => map)

const METERS_PER_DEGREE = 111195
const eastOf = (p: LatLng, meters: number): [number, number] => [p.lng + meters / (METERS_PER_DEGREE * Math.cos((p.lat * Math.PI) / 180)), p.lat]
const snap = (r: number) => Math.min(FAVORITE_RADIUS.max, Math.max(FAVORITE_RADIUS.min, Math.round(r / FAVORITE_RADIUS.step) * FAVORITE_RADIUS.step))

function circle(p: LatLng, meters: number): GeoJSON.Feature {
  const dLat = meters / METERS_PER_DEGREE
  const dLng = dLat / Math.cos((p.lat * Math.PI) / 180)
  const ring = Array.from({ length: 73 }, (_, i) => {
    const a = (i / 72) * 2 * Math.PI
    return [p.lng + dLng * Math.cos(a), p.lat + dLat * Math.sin(a)]
  })
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }
}

function create(tok: string) {
  const v = props.view
  if (!mapEl.value || !v || map) return
  mapboxgl.accessToken = tok
  try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch { /* 忽略 */ }
  const m = createMapboxMap(mapboxgl, mapEl.value, lang.value, { center: [v.point.lng, v.point.lat], zoom: ZOOM, projection: 'mercator' })
  map = m
  m.dragRotate.disable()
  m.touchZoomRotate.disableRotation()
  m.on('style.load', () => {
    if (map !== m) return
    applyFog(m)
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
    m.addSource('pm-circle', { type: 'geojson', data: empty })
    m.addSource('pm-dots', { type: 'geojson', data: empty })
    m.addLayer({ id: 'pm-fill', type: 'fill', source: 'pm-circle', paint: { 'fill-color': ACCENT, 'fill-opacity': 0.16, 'fill-emissive-strength': 1 } })
    m.addLayer({ id: 'pm-line', type: 'line', source: 'pm-circle', paint: { 'line-color': ACCENT, 'line-width': 2, 'line-emissive-strength': 1 } })
    m.addLayer({ id: 'pm-dots', type: 'circle', source: 'pm-dots', paint: { 'circle-radius': 4, 'circle-color': ['case', ['get', 'excluded'], '#8e8e93', '#ff9f0a'],
      'circle-opacity': ['case', ['get', 'dim'], 0.15, 1], 'circle-stroke-opacity': ['case', ['get', 'dim'], 0.15, 1], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5, 'circle-emissive-strength': 1 } })
    draw()
  })
  applyStyle(m)

  const pinEl = document.createElement('div')
  pinEl.className = 'pm-pin'
  pinEl.innerHTML = `<svg viewBox="0 0 28 36" width="28" height="36" aria-hidden="true">
    <path d="M14 1C6.8 1 1 6.8 1 14c0 9.4 13 21 13 21s13-11.6 13-21C27 6.8 21.2 1 14 1z" fill="#007aff" stroke="#fff" stroke-width="2"/>
    <circle cx="14" cy="14" r="5" fill="#fff"/>
    <path class="pm-arrows" d="M14 7v14M7 14h14M11.5 9.5 14 7l2.5 2.5M11.5 18.5 14 21l2.5-2.5M9.5 11.5 7 14l2.5 2.5M18.5 11.5 21 14l-2.5 2.5"
      fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`
  pin = new mapboxgl.Marker({ element: pinEl, anchor: 'bottom', draggable: v.draggable }).setLngLat([v.point.lng, v.point.lat]).addTo(m)
  const restore = document.createElement('button')
  restore.type = 'button'
  restore.className = 'pm-ghost'
  restore.setAttribute('aria-label', ui('放回原来的中心'))
  restore.innerHTML = '<svg viewBox="0 0 28 36" width="28" height="36" aria-hidden="true"><path d="M14 1C6.8 1 1 6.8 1 14c0 9.4 13 21 13 21s13-11.6 13-21C27 6.8 21.2 1 14 1z" fill="#0005" stroke="#fff" stroke-width="2" stroke-dasharray="4 3"/></svg>'
  restore.onclick = () => {
    const v = props.view
    if (v?.onReset) return v.onReset()
    if (v?.original) v.onMove?.({ lat: v.original.lat, lng: v.original.lng })
  }
  ghost = new mapboxgl.Marker({ element: restore, anchor: 'bottom' })
  let dragging = false
  m.on('mousedown', () => { dragging = false })
  m.on('touchstart', () => { dragging = false })
  m.on('dragstart', () => { dragging = true })
  pin.on('dragstart', () => { dragging = true; pinEl.classList.add('is-dragging') })
  m.on('click', e => {
    const view = props.view
    if (!view?.onPoi || dragging || e.defaultPrevented || (e.originalEvent.target as Element)?.closest('.mapboxgl-marker')) return
    const { x, y } = e.point
    const box: [[number, number], [number, number]] = [[x - 3, y - 3], [x + 3, y + 3]]
    const target = { featuresetId: 'poi', importId: 'basemap' }
    const poi = renderedPoi(m.queryRenderedFeatures(e.point, { target }), lang.value) ??
      renderedPoi(m.queryRenderedFeatures(box, { target }), lang.value) ??
      renderedPoi(m.queryRenderedFeatures(box).filter(f => f.layer?.type === 'symbol' && /poi|landmark/i.test(f.layer.id + f.sourceLayer)), lang.value)
    if (poi) view.onPoi({ lat: poi.lat, lng: poi.lng }, poi.name)
    else {
      const { lat, lng } = e.lngLat.wrap()
      view.onMove?.({ lat, lng })
    }
  })
  pin.on('drag', () => {
    if (props.view?.radius != null) props.view.onMove?.(pin!.getLngLat().wrap())
  })
  pin.on('dragend', () => {
    pinEl.classList.remove('is-dragging')
    const { lng, lat } = pin!.getLngLat().wrap()
    props.view?.onMove?.({ lat, lng })
  })

  handleEl = document.createElement('div')
  handleEl.className = 'pm-handle'
  handleEl.tabIndex = 0
  handleEl.addEventListener('keydown', onHandleKey)
  handle = new mapboxgl.Marker({ element: handleEl, draggable: true }).setLngLat([v.point.lng, v.point.lat])
  // 半径写在圆点下面，拖动时跟着变
  handleLabel = document.createElement('span')
  handleLabel.className = 'pm-handle-label'
  handleEl.append(handleLabel)
  handleEl.setAttribute('role', 'slider')
  handleEl.setAttribute('aria-label', ui('范围半径'))
  handleEl.setAttribute('aria-valuemin', String(FAVORITE_RADIUS.min))
  handleEl.setAttribute('aria-valuemax', String(FAVORITE_RADIUS.max))
  handle.on('dragstart', () => { draggingHandle = true })
  handle.on('drag', () => {
    const v = props.view
    if (v) v.onRadius?.(snap(distanceMeters(v.point, handle!.getLngLat())))
  })
  handle.on('dragend', () => { draggingHandle = false; draw() })
  m.on('movestart', (e) => { if ((e as { originalEvent?: unknown }).originalEvent) panned = true })
  m.on('moveend', () => {
    if (panned) emit('pan', m.getCenter().wrap())
  })
  // 换标签页时地图大小跟着变，正在进行的移动会停在半路；没手动移过就重新对准
  ro = new ResizeObserver(() => {
    m.jumpTo({ padding: mapPadding(m, props.view) })
    try { m.resize() } catch { /* 忽略 */ }
    if (!panned) aim(false)
  })
  ro.observe(mapEl.value)
  m.jumpTo({ padding: mapPadding(m, v) })
  v.onMap?.(m)
  aim(false)
  draw()
}

function onHandleKey(e: KeyboardEvent) {
  const v = props.view
  if (v?.radius == null) return
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key]
  const next = e.key === 'Home' ? FAVORITE_RADIUS.min : e.key === 'End' ? FAVORITE_RADIUS.max : step ? snap(v.radius + step * FAVORITE_RADIUS.step) : null
  if (next == null) return
  e.preventDefault()
  e.stopPropagation() // 不让地图跟着移动
  v.onRadius?.(next)
}

const lights: mapboxgl.Marker[] = []
function clearLights() {
  for (const marker of lights.splice(0)) marker.remove()
}

function drawLights(m: mapboxgl.Map, v: PlaceMapView) {
  clearLights()
  for (const spot of v.markers ?? []) {
    if (!spot.active && distanceMeters(spot, v.point) < 1) continue
    const el = document.createElement('button')
    el.type = 'button'
    el.className = spot.active ? 'pm-light active' : 'pm-light'
    el.setAttribute('aria-label', spot.label)
    const label = document.createElement('span')
    label.textContent = spot.label
    el.append(label)
    // 标记是独立按钮，不向底图转发拖动、双击或落点。
    for (const event of ['mousedown', 'touchstart', 'dblclick']) el.addEventListener(event, e => e.stopPropagation())
    el.onclick = e => {
      e.stopPropagation()
      props.view?.onPoi?.({ lat: spot.lat, lng: spot.lng }, spot.name)
    }
    lights.push(new mapboxgl.Marker({ element: el }).setLngLat([spot.lng, spot.lat]).addTo(m))
  }
}

function destroy() {
  props.view?.onMap?.(null)
  clearLights()
  ro?.disconnect()
  ro = null
  try { map?.remove() } catch { /* 忽略 */ }
  map = null
  ghost?.remove()
  ghost = null
  pin = null
  handle = null
  handleEl = null
  handleLabel = null
}

useMapWithToken(source, create, destroy)

/** 视野对准：有范围圆时让圆占满大部分画面 */
function aim(animate: boolean) {
  const v = props.view
  if (!map || !v || v.onMap) return
  panned = false
  const duration = animate && document.documentElement.dataset.motion !== 'low' ? 600 : 0
  const padding = mapPadding(map, v)
  if (v.radius == null) {
    map.easeTo({ center: [v.point.lng, v.point.lat], zoom: ZOOM, padding, duration })
    return
  }
  const r = v.radius * 1.35
  const [east] = eastOf(v.point, r)
  const dLat = r / METERS_PER_DEGREE
  map.jumpTo({ padding })
  fitVisible(map, [{ lng: 2 * v.point.lng - east, lat: v.point.lat - dLat }, { lng: east, lat: v.point.lat + dLat }], { margin: 16, maxZoom: map.getMaxZoom(), duration })
}

// 照片拉到新的位置停下以后，只换地图的中心算在哪里，画面一点不动
watch(() => map && props.view && mapPadding(map, props.view).bottom, (bottom) => {
  if (!map || bottom == null || bottom === map.getPadding().bottom) return
  const box = map.getContainer()
  if (!box.clientHeight) return
  const center = map.unproject([box.clientWidth / 2, (box.clientHeight - bottom) / 2])
  map.jumpTo({ center, padding: { top: 0, left: 0, right: 0, bottom } })
})

function draw() {
  const v = props.view
  if (!map || !v) return
  const at: [number, number] = [v.point.lng, v.point.lat]
  if (v.original && ghost) {
    ghost.getElement().setAttribute('aria-label', v.onPoi ? ui('取消移动图钉') : ui('放回原来的中心'))
    ghost.setLngLat([v.original.lng, v.original.lat])
    if (!ghost.getElement().isConnected) ghost.addTo(map)
  } else ghost?.remove()
  drawLights(map, v)
  pin?.setLngLat(at)
  pin?.setDraggable(v.draggable)
  if (pin) {
    const el = pin.getElement()
    el.style.visibility = v.pin === false ? 'hidden' : ''
    el.classList.toggle('is-draggable', v.draggable)
    if (!v.draggable) el.classList.remove('is-dragging')
    el.tabIndex = v.draggable ? 0 : -1
    el.setAttribute('aria-label', v.draggable ? ui('图钉，可以拖动') : ui('图钉'))
  }
  if (v.radius != null && handle && handleEl) {
    if (!draggingHandle) handle.setLngLat(eastOf(v.point, v.radius))
    handle.addTo(map)
    handleEl.setAttribute('aria-label', ui('范围半径'))
    handleEl.setAttribute('aria-valuenow', String(v.radius))
    handleEl.setAttribute('aria-valuetext', `${v.radius} ${isEnglish.value ? 'm' : '米'}`)
    handleLabel!.textContent = `${v.radius} ${isEnglish.value ? 'm' : '米'}`
  } else handle?.remove()
  const set = (id: string, features: GeoJSON.Feature[]) => (map?.getSource(id) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
  set('pm-circle', v.radius == null ? [] : [circle(v.point, v.radius)])
  set('pm-dots', (v.dots ?? []).map((d) => ({ type: 'Feature', properties: { excluded: !!d.excluded, dim: !!d.dim }, geometry: { type: 'Point', coordinates: [d.lng, d.lat] } })))
}

watch(isEnglish, () => draw())
watch(() => props.view, (v, old) => {
  if (old?.onMap !== v?.onMap) old?.onMap?.(null)
  if (!v) return
  // 读到密钥时还没有要显示的地点：等有了再创建
  if (!map && token.value) return create(token.value)
  draw()
  if (v.onMap) {
    if (v.onMap === old?.onMap) return
    map?.jumpTo({ padding: mapPadding(map, v) })
    v.onMap(map)
    return
  }
  if (v.key !== old?.key) return aim(!!old)
  const target = v.markers?.find(s => s.active)
  if (!map || !target) return
  const previous = old.markers?.find(s => s.active)
  if (previous?.lat === target.lat && previous.lng === target.lng) return
  const { x, y } = map.project([target.lng, target.lat])
  const canvas = map.getContainer()
  if (x < 80 || x > canvas.clientWidth - 80 || y < 30 || y > canvas.clientHeight - (map.getPadding().bottom ?? 0) - 60) {
    panned = false
    fitVisible(map, [v.point, target], { margin: 76, maxZoom: map.getZoom(), duration: document.documentElement.dataset.motion === 'low' ? 0 : 450 })
  }
}, { flush: 'post' })
</script>

<style scoped>
.pm,
.pm-canvas {
  position: absolute;
  inset: 0;
}

/* 标记由 mapbox 挂在地图容器内，不在本组件作用域里 */
.pm :deep(.pm-ghost) {
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  filter: drop-shadow(0 1px 2px #0008);
}

/* Mapbox 用外层的 transform 定位。只抬起图形，落点和鼠标命中区留在原处。 */
.pm :deep(.pm-pin svg) {
  display: block;
  pointer-events: none;
}

.pm :deep(.pm-pin:not(.is-draggable) .pm-arrows),
.pm :deep(.pm-pin.is-draggable circle) {
  display: none;
}

.pm :deep(.pm-pin.is-draggable) {
  cursor: grab;
}

.pm :deep(.pm-pin.is-draggable svg) {
  width: 36px;
  height: 46px;
  filter: drop-shadow(0 2px 3px #0005);
}

html:not([data-motion='low']) .pm :deep(.pm-pin.is-draggable svg) {
  transition: transform 0.16s ease;
}

.pm :deep(.pm-pin.is-draggable::before) {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -3px;
  width: 14px;
  height: 6px;
  margin-left: -7px;
  border-radius: 50%;
  background: #0009;
  filter: blur(1.5px);
  pointer-events: none;
}

.pm :deep(.pm-pin.is-draggable:active),
.pm :deep(.pm-pin.is-dragging),
.pm :deep(.mapboxgl-canvas-container:has(.pm-pin.is-dragging) .mapboxgl-canvas) {
  cursor: grabbing;
}

html:not([data-motion='low']) .pm :deep(.pm-pin.is-draggable:is(:hover, :focus-visible) svg) {
  transform: translateY(-5px);
}

html:not([data-motion='low']) .pm :deep(.pm-pin.is-draggable.is-dragging svg) {
  transform: translateY(-11px);
}

.pm :deep(.pm-handle) {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: ew-resize;
}

.pm :deep(.pm-handle::after) {
  content: '';
  width: 14px;
  height: 14px;
  border: 3px solid #007aff;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

.pm :deep(.pm-handle-label) {
  position: absolute;
  top: 27px;
  left: 50%;
  transform: translateX(-50%);
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(20, 20, 22, 0.78);
  color: #fff;
  font-family: var(--font-kaiti);
  font-size: var(--pf-badge, 13px);
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  white-space: nowrap;
  pointer-events: none;
}

.pm :deep(.pm-handle:focus-visible) {
  outline: 2px solid #007aff;
}
.pm :deep(.pm-light) {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.pm :deep(.pm-light::before) {
  content: '';
  width: 10px;
  height: 10px;
  border: 2px solid white;
  border-radius: 50%;
  background: #ef951b;
  box-shadow: 0 0 0 5px #ffb32b44, 0 1px 5px #71330088;
}

.pm :deep(.pm-light.active::before) {
  width: 15px;
  height: 15px;
  background: #a334c2;
  box-shadow: 0 0 0 5px #ab35d444, 0 1px 5px #44025599;
}

.pm :deep(.pm-light span) {
  position: absolute;
  top: 28px;
  display: none;
  max-width: 170px;
  overflow: hidden;
  padding: 3px 8px;
  border-radius: 7px;
  color: white;
  background: #202027eb;
  font: 13px/1.4 system-ui;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}

.pm :deep(.pm-light:is(.active, :hover, :focus-visible)) { z-index: 2; }
.pm :deep(.pm-light:is(.active, :hover, :focus-visible) span) { display: block; }
.pm :deep(.pm-pin) { z-index: 1; }
</style>
