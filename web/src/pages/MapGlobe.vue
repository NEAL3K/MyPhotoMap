<template>
  <div class="page" :inert="!!viewerId">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" :title="ui('世界足迹')" :cosmos="onDarkBasemap || !token" :day-clip-path="dayClip" />
    <main class="main">
      <!-- 与宇宙同色的铺底：加载密钥前及地图容器渐显过程中都不会露出页面底色 -->
      <div class="backdrop" aria-hidden="true"></div>
      <MapNoKeyState v-if="tokenLoaded && !token" />
      <div v-show="token" ref="mapEl" @focusin="prepareKeyboard" @keydown.tab="listKeyboardHits" @keydown.esc="clearHover" class="map" :class="{ 'markers-hidden': !markersVisible }"></div>
      <button v-for="hit in keyboardHits" :key="hit.light.photos[0].id" class="spot-key"
        :style="{ left: hit.x + 'px', top: hit.y + 'px' }" :aria-label="hit.spot && ring && ring.x === hit.x && ring.y === hit.y ? lightLabel(ring.group) : lightLabel(hit.light)"
        @focus="focusHit(hit)" @blur="clearHover" @keydown.esc="clearHover" @click="activate(hit, $event)" />
      <div v-if="ring" class="light-ring" aria-hidden="true" :class="{ filled: ring.group.count }"
        :style="{ width: RING_RADIUS * 2 + 'px', height: RING_RADIUS * 2 + 'px',
          transform: 'translate(' + (ring.x - RING_RADIUS) + 'px,' + (ring.y - RING_RADIUS) + 'px) scale(' + ringScale + ')' }">
      </div>
      <template v-if="ring">
        <i v-for="h in ring.hits" :key="h.light.photos[0].id" class="lit-spot"
          :style="{ left: h.x + 'px', top: h.y + 'px', opacity: spotLit(ring, h, ringScale) ? 1 : 0 }" />
      </template>
      <PhotoHoverPreview v-if="bubble" ref="preview" :key="bubble.item.key"
        :anchor="bubble.button" :marker="bubble.item.marker" :place="bubblePlace" :group="bubbleCard"
        :photos="bubblePhotos" @dismiss="dismissBubble" @open="openBubble" />
      <PhotoHoverPreview v-if="showCard && ring?.group.count" :card="card"
        @dismiss="clearHover" @open="openRing()" />
      <div v-else-if="hovered" class="app-tooltip tooltip-dark is-on light-tip" role="tooltip"
        :style="{ left: `${hovered.x}px`, top: `${hovered.y}px` }">{{ lightLabel(hovered.light) }}</div>
    </main>
    <PhotoViewer v-model:photo-id="viewerId" :photos="viewerPhotos" />
    <GlobeLayerSwitch v-if="token" v-model:basemap="layers.basemap" v-model:terrain3d="layers.terrain3d" />
    <GlobeIntroDebug v-if="token" v-model="introParams" v-model:layers="layers" :low-motion="motionLow" @replay="replayIntro" @reset="resetIntroParams" />
  </div>
</template>

<script setup lang="ts">
import { ui } from '../composables/uiText'
import { computed, markRaw, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import PhotoHoverPreview, { type SpotCard } from '../components/PhotoHoverPreview.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import { parsePhotos, usePhotosStore, type Photo } from '../stores/photos'
import {
  chronological, createRingReveal, createSpotFocus, indexSpots, spotLit, ringGroup, ringCardPosition, ringMotion, ringPresentation,
  type RingMotion, RING_RADIUS, type Hit, type Pixel,
} from '../utils/nightRing'
import { showResult } from '../composables/useNotice'
import { mapPhotoList, reconcileSelection, viewerAfterScan } from '../utils/mapPhotoList'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../composables/useMapCommon'
import { useNavStyle } from '../composables/navStyle'
import { bubbleMarker, photosToMarkers, type PhotoMarker } from '../utils/clustering'
import { clusterByGrid, type ScreenNode } from '../utils/screenCluster'
import { bubbleGroup, createBubblePreview, sharedPlace, startPhoto, type Bubble } from '../utils/mapBubblePreview'
import { createMarkerPool, type MarkerItem } from '../utils/mapMarkerPool'
import {
  buildSpots, SPOT_LAYERS, SPOTS_SOURCE_ID, LANDING_MAX_ZOOM, lightDestination, LIGHT_LAYERS, LIGHTS_SOURCE_ID,
  NIGHT_GROUND_LAYERS, NIGHT_PLACES_LAYER, NIGHT_PLACES_SOURCE, NIGHT_PLACES_SOURCE_ID,
  NIGHT_RELIEF_SOURCE, NIGHT_RELIEF_SOURCE_ID,
  buildLights, lightLabel, lightsGeoJSON, lightsOpacity, lightsShare, type NightLight,
} from '../utils/nightLights'
import { computeNavDayClip } from '../utils/globeEdge'
import { useMotion } from '../composables/motion'
import { useMapboxToken } from '../composables/mapboxToken'
import { useMapWithToken } from '../composables/useMapWithToken'
import { subscribeTaskEvents, useAppEvents } from '../composables/appEvents'
import { createMapRefresh, readLocationChanges, viewerLocationPatch } from '../utils/mapRefresh'
import { isFullChange, patchPhotos } from '../utils/photoSync'
import {
  DEFAULT_INTRO_PARAMS, DEFAULT_TARGET, loadIntroParams, pickIntroTarget, saveIntroParams,
  startIntroTargetSession, zoomForGlobeRatio, type IntroParams, type IntroTarget, type IntroTargetSession,
} from '../utils/globeIntro'
import { OCCLUDED_OPACITY, loadLayers, occlusionWanted, saveLayers, type GlobeLayers } from '../utils/globeLayers'
import PageTopBar from '../components/PageTopBar.vue'
import GlobeIntroDebug from '../components/map/GlobeIntroDebug.vue'
import GlobeLayerSwitch from '../components/map/GlobeLayerSwitch.vue'
import MapNoKeyState from '../components/map/MapNoKeyState.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
const tokenSource = useMapboxToken()
const { token, loaded: tokenLoaded } = tokenSource
let markersData: PhotoMarker[] = []
let bubbles: PhotoMarker[] = []
// 每张照片在单位球上的坐标，用于判断它是否在地球背面
let markersEcef = new Float64Array(0)
const { colorMode, mapTheme, lang, applyStyle, applyFog, applyTerrain, switchBasemap, setupMapWatchers, createMapboxMap } = useMapCommon()
const { navStyle } = useNavStyle()

const CLUSTER_PX = 50 // 两个气泡中心在屏幕上小于这个距离就合并
const VIEW_BUFFER = 120 // 视口四周多算的缓冲，拖动时边缘的气泡不会突然冒出来
const GLOBE_MAX_ZOOM = 6 // 达到这个缩放后 Globe 已过渡成平面，不再有背面
const NAV_HEIGHT = 76 // 顶栏（曝光标尺）高度，与 RulerNav 一致
const DEG = Math.PI / 180
const INTERRUPT_EVENTS = ['pointerdown', 'mousedown', 'touchstart', 'wheel'] as const // 这些操作一发生就打断入场

// —— 气泡 ——

const zoomToItem = (item: MarkerItem) => {
  if (!map || !item.isCluster || map.getZoom() >= map.getMaxZoom()) return false
  const bounds = new mapboxgl.LngLatBounds()
  for (const p of item.photos) bounds.extend([p.longitude, p.latitude])
  if (bounds.getWest() === bounds.getEast() && bounds.getNorth() === bounds.getSouth()) return false
  const padding = 80
  const target = map.cameraForBounds(bounds, { padding })
  if (!target || target.zoom == null || target.zoom <= map.getZoom()) return false
  moveWithThemeLocked(m => m.fitBounds(bounds, { padding, duration: motionLow.value ? 0 : 1000 }))
  return true
}

// 镜头动画期间锁住主题切换；先停掉可能进行中的旧动画，避免旧 moveend 提前解锁
let cancelClickFlight: (() => void) | undefined
const moveWithThemeLocked = (move: (m: mapboxgl.Map) => void, keyboard = false) => {
  const m = map
  if (!m) return
  if (m.isMoving()) m.stop()
  const themeAtStart = mapTheme.value
  colorMode.setLocked(true)
  // 切语言会销毁原地图，不能只等它的 moveend。入场动画单独管理自己的锁。
  const release = () => {
    m.off('moveend', finish)
    cancelClickFlight = undefined
    if (!flying) colorMode.setLocked(false)
  }
  const finish = () => {
    release()
    if (map !== m) return
    if (mapTheme.value !== themeAtStart) applyStyle(m)
    // moveend 的常规监听已按最新指针位置选好完整的光圈。
    if (reveal.pending) {
      if (!ring.value || document.elementFromPoint(ring.value.x, ring.value.y) !== m.getCanvas()) {
        reveal.cancel()
        clearHover()
      } else reveal.land()
    }
    if (keyboard && onNight.value && (document.activeElement === document.body || document.activeElement?.matches('.spot-key'))) {
      m.getCanvas().focus({ preventScroll: true })
      listKeyboardHits()
    }
  }
  cancelClickFlight = release
  m.on('moveend', finish)
  move(m)
}

const spotCard = (group: { name: string; count: number; thumbs: PhotoMarker[] }): SpotCard => ({
  label: lightLabel(group), name: group.name, count: lightLabel({ name: '', count: group.count }), thumbs: group.thumbs,
})
const bubble = shallowRef<Bubble | null>(null)
// 翻看顺序，预览里的序号和查看器共用。气泡自己的成员顺序不变
const bubblePhotos = computed(() => chronological(bubble.value?.item.photos ?? []))
const bubbleCard = shallowRef<SpotCard>()
const bubblePlace = ref('') // 单张的地名
// 气泡里的照片不带地名和成片标记，按编号取最新的。预览开着时改了这两项也重算，已显示的缩略图尽量不换。
function refreshBubbleCard() {
  const item = bubble.value?.item
  if (!item) { bubbleCard.value = undefined; bubblePlace.value = ''; return }
  const latest = new Map(markersData.map(p => [p.id, p]))
  const photos = item.photos.map(p => latest.get(p.id) ?? p)
  if (item.isCluster) bubbleCard.value = spotCard(bubbleGroup(photos, bubbleCard.value?.thumbs))
  else bubblePlace.value = sharedPlace(photos)
}
const preview = ref<InstanceType<typeof PhotoHoverPreview>>()
let returnButton: HTMLButtonElement | undefined
const previewControl = createBubblePreview({
  enabled: () => !!map && !map.isMoving() && markersVisible.value && !onNight.value && !viewerId.value && !opening,
  display: value => { bubble.value = value; refreshBubbleCard() },
  focusCard: () => { void nextTick(() => preview.value?.focusFirst()) },
  card: () => preview.value?.element(),
  elementAt: (x, y) => document.elementFromPoint(x, y),
  zoom: zoomToItem,
})
const pool = createMarkerPool((button, read) => {
  const reset = previewControl.bind(button, read)
  return () => {
    reset()
    if (returnButton === button) {
      returnButton = undefined
      if (opening) cancelOpening()
    }
  }
})

function dismissBubble() {
  const button = bubble.value?.button
  previewControl.close()
  if (button?.isConnected) previewControl.focus(button)
}
function resetBubble() {
  previewControl.close()
  if (viewerId.value) return
  if (returnButton && opening) cancelOpening()
  returnButton = undefined
}
function dismissOnEscape(e: KeyboardEvent) {
  if (e.key === 'Escape' && (bubble.value || (returnButton && opening))) resetBubble()
}
function outsideBubble(event: Event) {
  if (viewerId.value || !(event.target instanceof Element)) return
  if (event.target.closest('.hover-card-wrapper') || bubble.value?.button.contains(event.target)) return
  resetBubble()
}
// 浮框点击后立即消失。同一位置的第二击不能落到地图或刚出现的查看器上。
let stopGuard: (() => void) | undefined
function guardRepeat(first: MouseEvent) {
  stopGuard?.()
  const events = ['pointerdown', 'mousedown', 'click', 'dblclick'] as const
  const guard = (e: MouseEvent) => {
    if (e.type === 'click' && !e.detail) return
    if (Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > 12) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const cleanup = () => {
    clearTimeout(timer)
    for (const type of events) window.removeEventListener(type, guard, true)
    stopGuard = undefined
  }
  const timer = window.setTimeout(cleanup, 400)
  stopGuard = cleanup
  for (const type of events) window.addEventListener(type, guard, true)
}
function openBubble(id?: string, event?: MouseEvent) {
  const from = bubble.value
  if (!from || viewerId.value || opening) return
  if (event?.detail) guardRepeat(event)
  const photos = bubblePhotos.value
  const first = startPhoto(photos, id, lastViewed)
  dismissBubble()
  returnButton = from.button
  void openPhotos(photos, first)
}
let lastViewed: string | null = null

// —— 图层：底图（标准 / 卫星 / 夜景）与 3D 地形 ——
//
// 状态由左下角图层切换器与右下角调试面板的「地形」栏共用，写入本地，刷新保留。
// 切底图是整体换样式；换样式（以及切语言重建地图）会丢掉地形与雾效，所以 style.load 后统一按当前状态重新挂上。

const layers = ref<GlobeLayers>(loadLayers())
// 卫星影像和夜景整体偏暗，顶栏不再跟着地球边缘分日间深色 / 宇宙浅色两层，日夜都用浅色字
const onDarkBasemap = computed(() => layers.value.basemap !== 'standard')
const onNight = computed(() => layers.value.basemap === 'night')
watch(layers, (l) => saveLayers(l), { deep: true })

// 3D 地形开启且近地倾斜浏览时，山体背面的气泡才变虚；其余视角保持不透明。
// 每次视角变化都会调用，但气泡池只在状态跨过阈值时才真正更新
const syncOcclusion = () => {
  if (!map) return
  pool.setOccludedOpacity(occlusionWanted(layers.value, map.getZoom(), map.getPitch()) ? OCCLUDED_OPACITY : 1)
}

watch(() => layers.value.basemap, (basemap) => {
  if (!map) return
  reveal.cancel()
  resetBubble()
  cancelOpening()
  if (basemap === 'night') prepareLights()
  cancelIntro() // 入场飞行中换底图：停在当前位置，不重播
  clearHover()
  keyboardHits.value = []
  lookup = undefined
  switchBasemap(map, basemap)
  scheduleMarkers()
})

// 开关或倍率变化：拖动倍率滑块时每次 input 都会走到这里，实时作用于地图
watch(() => [layers.value.terrain3d, layers.value.terrainExaggeration] as const, () => {
  if (map) { applyTerrain(map, layers.value); refreshRing() }
  syncOcclusion()
})

// 点在单位球上的坐标
const toEcef = (lngDeg: number, latDeg: number): [number, number, number] => {
  const lat = latDeg * DEG, lng = lngDeg * DEG
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)]
}

// 地球背面判断：基于地图中心、pitch、bearing 与相机真实球面距离构造 ECEF 相机位置 C。
// 球面单位向量 u 在地平线背面当且仅当 u 与 (C - u) 夹角 > π/2 * 1.01（对齐 Mapbox Globe 自身遮挡容差）。
// 不能用 getFreeCameraOptions().position.toAltitude()，其为 Mercator 投影高度，在高纬度与 pitch > 0 时会严重偏小导致误裁正面点。
const makeBehindTest = (m: mapboxgl.Map) => {
  if (m.getProjection?.()?.name !== 'globe' || m.getZoom() >= GLOBE_MAX_ZOOM) return null
  const c = m.getCenter()
  const lat = c.lat * DEG, lng = c.lng * DEG
  const pRad = m.getPitch() * DEG, bRad = m.getBearing() * DEG
  const ex = Math.cos(lat) * Math.cos(lng)
  const ey = Math.cos(lat) * Math.sin(lng)
  const ez = Math.sin(lat)
  const eastX = -Math.sin(lng), eastY = Math.cos(lng)
  const northX = -Math.sin(lat) * Math.cos(lng)
  const northY = -Math.sin(lat) * Math.sin(lng)
  const northZ = Math.cos(lat)

  const tr = (m as unknown as { transform?: { cameraToCenterDistance?: number; pixelsPerMeter?: number } }).transform
  const d = (tr?.cameraToCenterDistance && tr?.pixelsPerMeter)
    ? (tr.cameraToCenterDistance / tr.pixelsPerMeter) / 6371008.8
    : (0.5 * m.getCanvas().clientHeight / Math.tan(0.6435011087932844 / 2)) / (512 * Math.pow(2, m.getZoom()) / (2 * Math.PI))
  const sp = Math.sin(pRad), cp = Math.cos(pRad)
  const sb = Math.sin(bRad), cb = Math.cos(bRad)
  const hx = -sb * eastX - cb * northX
  const hy = -sb * eastY - cb * northY
  const hz = -cb * northZ
  const cx = ex + d * (cp * ex + sp * hx)
  const cy = ey + d * (cp * ey + sp * hy)
  const cz = ez + d * (cp * ez + sp * hz)
  const HORIZON_MARGIN = 0.016 // ≈ sin(π/2 * 0.01)
  return (ux: number, uy: number, uz: number) => {
    const vx = cx - ux, vy = cy - uy, vz = cz - uz
    return ux * vx + uy * vy + uz * vz < -HORIZON_MARGIN * Math.hypot(vx, vy, vz)
  }
}

const setMarkersData = (list: PhotoMarker[]) => {
  markersData = list
  // 气泡池按对象引用判断变化，避免每次移动重新复制，或被池内的 reactive 转成代理。
  const previous = new Map(bubbles.map(p => [p.id, p]))
  bubbles = list.map(p => markRaw(bubbleMarker(p, previous.get(p.id))))
  markersEcef = new Float64Array(list.length * 3)
  list.forEach((m, i) => {
    markersEcef.set(toEcef(m.longitude, m.latitude), i * 3)
  })
  invalidateLights()
  refreshBubbleCard()
}

function prepareLights() {
  if (!lightsDirty) return
  lights = buildLights(markersData)
  spots = buildSpots(markersData)
  lightsDirty = false
}

// 地名、成片和缩略图只影响弹窗，位置和亮度未变时保留地图上的图层数据。
function sameLights(old: NightLight[], next: NightLight[]) {
  return old.length === next.length && next.every(({ count, lngLat }, i) =>
    old[i].count === count && old[i].lngLat[0] === lngLat[0] && old[i].lngLat[1] === lngLat[1])
}

function invalidateLights() {
  lightsDirty = true
  if (!onNight.value) return
  const oldSpots = spots, oldLights = lights
  prepareLights()
  lookup = undefined
  if (map && !sameLights(oldSpots, spots)) (map.getSource(SPOTS_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined)?.setData(lightsGeoJSON(spots))
  if (map && !sameLights(oldLights, lights)) lightsSource(map)?.setData(lightsGeoJSON(lights))
}

const computeAndUpdate = () => {
  if (!map) return
  const m = map
  // 夜景只有灯光，不用聚合气泡
  if (onNight.value) { pool.update(m, [], m.getZoom()); return }
  const canvas = m.getCanvas()
  const W = canvas.clientWidth, H = canvas.clientHeight
  const behind = makeBehindTest(m)

  // 只聚合视口（加缓冲）内、且在地球正面的照片
  const nodes: ScreenNode<PhotoMarker>[] = []
  for (let i = 0; i < markersData.length; i++) {
    if (behind && behind(markersEcef[i * 3], markersEcef[i * 3 + 1], markersEcef[i * 3 + 2])) continue
    const pm = bubbles[i]
    const p = m.project([pm.longitude, pm.latitude])
    if (p.x < -VIEW_BUFFER || p.y < -VIEW_BUFFER || p.x > W + VIEW_BUFFER || p.y > H + VIEW_BUFFER) continue
    nodes.push({ x: p.x, y: p.y, lon: pm.longitude, lat: pm.latitude, children: [pm], level: 0 })
  }
  const clustered = clusterByGrid(nodes, CLUSTER_PX, (lon, lat) => m.project([lon, lat]))

  const items: MarkerItem[] = clustered.map((nd) => {
    let minId = nd.children[0].id
    let maxId = minId
    for (const c of nd.children) {
      if (c.id < minId) minId = c.id
      if (c.id > maxId) maxId = c.id
    }
    const count = nd.children.length
    return {
      key: `${minId}:${maxId}:${count}`,
      lngLat: [nd.lon, nd.lat],
      marker: nd.children[0],
      photos: nd.children,
      isCluster: count > 1,
      count,
      level: nd.level,
    }
  })
  pool.update(m, items, m.getZoom())
}

// 一次缩放会先后触发 zoomend 与 moveend，合并到同一个微任务里只算一次
let updateQueued = false
const scheduleMarkers = () => {
  if (updateQueued) return
  updateQueued = true
  queueMicrotask(() => {
    updateQueued = false
    computeAndUpdate()
    if (!cameraStopped) return
    cameraStopped = false
    void nextTick(previewControl.settle) // 等气泡换好内容和尺寸
  })
}
let cameraStopped = false
const onCameraStop = () => { cameraStopped = true; scheduleMarkers() }

// —— 夜景灯光 ——
//
// 远看是每座城市一盏灯，放大时散成位置光点。图层随样式一起丢，每次 style.load 后重新挂上。

let lightsDirty = true
let spots: NightLight[] = []
let lights: NightLight[] = []
const lightsSource = (m: mapboxgl.Map) => m.getSource(LIGHTS_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined

// 灯光和气泡一样，入场期间先隐藏
const syncLightsOpacity = (m: mapboxgl.Map) => {
  for (const { id, source } of [...LIGHT_LAYERS, ...SPOT_LAYERS]) {
    const opacity = lightsOpacity(markersVisible.value, motionLow.value, source === SPOTS_SOURCE_ID)
    if (!m.getLayer(id)) continue
    m.setPaintProperty(id, 'circle-opacity-transition', { duration: motionLow.value ? 0 : 800, delay: 0 })
    m.setPaintProperty(id, 'circle-opacity', opacity as any)
  }
}

const mountLights = (m: mapboxgl.Map) => {
  if (!onNight.value) return
  prepareLights()
  if (!m.getSource(NIGHT_PLACES_SOURCE_ID)) m.addSource(NIGHT_PLACES_SOURCE_ID, { ...NIGHT_PLACES_SOURCE })
  if (!m.getSource(NIGHT_RELIEF_SOURCE_ID)) m.addSource(NIGHT_RELIEF_SOURCE_ID, { ...NIGHT_RELIEF_SOURCE })
  for (const l of NIGHT_GROUND_LAYERS) if (!m.getLayer(l.id)) m.addLayer(l)
  if (!lightsSource(m)) m.addSource(LIGHTS_SOURCE_ID, { type: 'geojson', data: lightsGeoJSON(lights) })
  if (!m.getSource(SPOTS_SOURCE_ID)) m.addSource(SPOTS_SOURCE_ID, { type: 'geojson', data: lightsGeoJSON(spots) })
  for (const l of [...LIGHT_LAYERS, ...SPOT_LAYERS]) if (!m.getLayer(l.id)) m.addLayer(l)
  if (!m.getLayer(NIGHT_PLACES_LAYER.id)) m.addLayer(NIGHT_PLACES_LAYER)
  syncLightsOpacity(m)
}

type Ring = Pixel & { hits: Hit[]; group: ReturnType<typeof ringGroup>; touch: boolean }
const ring = shallowRef<Ring | null>(null)
let pointer: Pixel | null = null
let lookup: ReturnType<typeof indexSpots> | undefined
let touch = false
const motion = ref<RingMotion>('idle')
const ringScale = ref(1)
const reveal = createRingReveal(scale => { ringScale.value = scale })
const systemLow = window.matchMedia('(prefers-reduced-motion: reduce)')
const showCard = computed(() => ringScale.value === 1 && ringPresentation(motion.value, !!ring.value).showCard)
let dragged = false
const hovered = ref<Hit | null>(null)
const keyboardHits = shallowRef<Hit[]>([])
const viewerPhotos = ref<Photo[]>([])
const viewerId = ref<string | null>(null)
const spotFocus = createSpotFocus(() => {
  // 查看器淡出时还在页面上，焦点可能仍在它的按钮里
  const active = document.activeElement
  return !active || active === document.body || !!active.closest('.viewer')
}, () => map && onNight.value ? map.getCanvas() : undefined)
watch(viewerId, (id, previous) => {
  if (id) return
  spotFocus.closed()
  if (!returnButton) return
  lastViewed = previous
  const button = returnButton
  returnButton = undefined
  if (button.isConnected) previewControl.focus(button)
}, { flush: 'post' })
type Opening = {
  refresh?: Promise<boolean>
  controller: AbortController
  changes: ({ id: string } & Partial<Photo>)[]
}
let opening: Opening | undefined
function cancelOpening() {
  opening?.controller.abort()
  opening = undefined
}
function hideLights() {
  ring.value = null
  hovered.value = null
  if (map) map.getCanvas().style.cursor = ''
}
function clearHover() {
  if (ringScale.value !== 1) reveal.cancel()
  pointer = null
  hideLights()
}
const card = computed(() => {
  const { x, y, group, touch } = ring.value!
  return {
    ...ringCardPosition({ x, y }, innerWidth, innerHeight, NAV_HEIGHT),
    ...spotCard(group), touch,
  }
})
const near = (m: mapboxgl.Map) => lightsShare(m.getZoom(), motionLow.value) < 0.5
function visibleHits(m: mapboxgl.Map): Hit[] {
  const spot = near(m)
  const behind = makeBehindTest(m)
  const camera = layers.value.terrain3d && m.getPitch() > 0
    ? m.getFreeCameraOptions().position?.toLngLat() : null
  const hits: Hit[] = []
  for (const light of spot ? spots : lights) {
    if (behind?.(...toEcef(...light.lngLat))) continue
    const p = m.project(light.lngLat)
    if (!(p.x >= 0 && p.x < innerWidth && p.y >= 0 && p.y < innerHeight)) continue
    // 与 Mapbox Marker 相同，从屏幕反投影到最近地表，排除山后的点。
    if (camera && camera.distanceTo(m.unproject(p)) < camera.distanceTo(mapboxgl.LngLat.convert(light.lngLat)) * 0.9) continue
    hits.push({ light, x: p.x, y: p.y, spot })
  }
  return hits
}
function listKeyboardHits() {
  if (map && onNight.value && markersVisible.value) keyboardHits.value = visibleHits(map)
}
function prepareKeyboard() {
  if (keyboardHits.value.length || map?.getCanvas().matches(':focus-visible')) listKeyboardHits()
}
function focusHit(hit: Hit) {
  touch = false
  pointAt(hit)
}
function pointAt(point: Pixel) {
  if (!map || !onNight.value || !markersVisible.value || opening || viewerId.value) return
  pointer = { x: point.x, y: point.y }
  const spot = near(map)
  if (motion.value !== 'idle' && !ringPresentation(motion.value, spot).showRing) return hideLights()
  if (spot) {
    hovered.value = null
    lookup ??= indexSpots(visibleHits(map))
    const hits = lookup(point)
    const old = ring.value
    // 拖动时投影坐标每帧都变。光点没换就沿用分组，停稳后仍按最新数据刷新。
    const same = old && old.hits.length === hits.length && hits.every((h, i) =>
      h === old.hits[i] || (motion.value === 'drag' && h.light === old.hits[i].light))
    const group = same ? old.group : ringGroup(hits, old?.group.thumbs)
    ring.value = { ...pointer, hits, group, touch }
  } else {
    ring.value = null
    let distance = 16
    let best: Hit | null = null
    for (const hit of visibleHits(map)) {
      const d = Math.hypot(hit.x - point.x, hit.y - point.y)
      if (d <= distance) { best = hit; distance = d }
    }
    hovered.value = best
  }
  map.getCanvas().style.cursor = ring.value?.group.count || hovered.value ? 'pointer' : ''
}
function refreshRing() {
  lookup = undefined
  if (pointer && motion.value !== 'hidden') pointAt(pointer)
}
function openRing(spot?: HTMLElement) {
  if (ring.value?.group.count) void openPhotos(chronological(ring.value.group.photos), null, spot)
}
function onLightClick(e: mapboxgl.MapMouseEvent) {
  if (!onNight.value || !ringPresentation(motion.value, near(e.target), dragged).canClick) return
  pointAt(e.point)
  if (hovered.value) activate(hovered.value)
  else if (!touch) openRing()
}
const photoStore = usePhotosStore()
let revision = 0
photoStore.$onAction(action => {
  if (action.name !== 'applyMark' && action.name !== 'applyPlaces') return
  const places = action.name === 'applyPlaces'
  const version = photoStore.version
  const changes = action.name === 'applyMark' ? [action.args[0]] : action.args[1]
  action.after(() => {
    // 地名接口响应和推送可能重复，沿用 store 的 rev 去重结果。
    if (places && version === photoStore.version) return
    revision++
    if (opening) for (const change of changes) opening.changes.push(change)
    patchPhotos(viewerPhotos.value, changes)
    // 地图移动时只同步查看器。停稳后统一补读，避免拖动中途重建夜景灯光。
    if (places && map?.isMoving()) {
      refreshQueue.defer()
      return
    }
    if (!patchPhotos(markersData, changes)) return
    locationsSig = ''
    if (places) {
      // 城市名缺失时灯名可能来自同一地点。只用现有照片重算，不请求地名。
      invalidateLights()
      prepareKeyboard()
    }
    refreshRing()
    refreshBubbleCard()
  })
})

async function openPhotos(photos: PhotoMarker[], first: string | null = null, spot?: HTMLElement) {
  if (opening) return
  const request: Opening = { refresh: locationRefresh, controller: new AbortController(), changes: [] }
  opening = request
  clearHover()
  try {
    const list = await mapPhotoList(photos.map(p => p.id), async query => {
      const res = await fetch('/api/photos?ids=' + query, { signal: request.controller.signal })
      if (!res.ok) throw new Error()
      return parsePhotos(await res.json())
    })
    // 移出图库的通知不带编号，等位置列表更新后再核对圈内照片。
    while (opening === request && request.refresh) {
      const refresh = request.refresh
      request.refresh = undefined
      await refresh
    }
    if (opening !== request) return
    viewerPhotos.value = reconcileSelection(list, markersData, request.changes)
    clearHover()
    previewControl.close()
    spotFocus.opened(spot)
    viewerId.value = first ?? viewerPhotos.value[0].id
  } catch {
    if (opening === request) {
      returnButton = undefined
      showResult(ui('照片加载失败，请重试'), true)
    }
  } finally {
    if (opening === request) opening = undefined
  }
}
function activate(hit: Hit, event?: MouseEvent) {
  const keyboard = event?.detail === 0
  if (hit.spot) { focusHit(hit); openRing(keyboard ? event.currentTarget as HTMLElement : undefined); return }
  hideLights()
  const bounds = new mapboxgl.LngLatBounds()
  for (const p of hit.light.photos) bounds.extend([p.longitude, p.latitude])
  moveWithThemeLocked((m) => {
    const fit = m.cameraForBounds(bounds, { padding: 80, maxZoom: LANDING_MAX_ZOOM })
    const dest = lightDestination(fit, hit.light.lngLat)
    if (motionLow.value) m.jumpTo(dest)
    else {
      if (!keyboard && !touch && !systemLow.matches) reveal.arm()
      m.flyTo({ ...dest, duration: 1800 })
    }
  }, keyboard)
}

// —— 日间顶栏随地球边缘局部遮罩 ——

// 只有日间 + 曝光标尺 + 标准底图需要；夜间、卫星和夜景底图（顶栏统一用宇宙配色）与其它顶栏不算
const clipWanted = () => !!token.value && mapTheme.value === 'day' && navStyle.value === 'ruler' && !onDarkBasemap.value
// 地图未就绪时默认初始视角（zoom 1.5）顶栏全在宇宙里
const dayClip = ref<string | null>(clipWanted() ? 'inset(100%)' : null)
let clipDirty = true

const updateClip = () => {
  clipDirty = false
  if (!map || !clipWanted()) { dayClip.value = clipWanted() ? 'inset(100%)' : null; return }
  const next = computeNavDayClip(map, { width: map.getCanvas().clientWidth, height: NAV_HEIGHT })
  if (next !== dayClip.value) dayClip.value = next
}
// 相机任何变化（拖动 / 缩放 / 倾斜 / 旋转 / 投影过渡）都会触发 move；只标脏，
// 在地图自己的 render 帧里统一算一次：每帧最多一次，且与地图画面同帧，不落后一帧
const markClip = () => { clipDirty = true }
const flushClip = () => { if (clipDirty && clipWanted()) updateClip() }

watch([token, mapTheme, navStyle, onDarkBasemap], () => {
  if (!clipWanted()) { dayClip.value = null; return }
  clipDirty = true
  if (map) map.triggerRepaint()
  else updateClip()
})

// —— 入场动画 ——
//
// 首次进入足迹页：地图容器先全透明（底下是与宇宙同色的铺底），style.load 后同时做两件事：
// 容器按 fadeDurationMs 淡入；镜头从偏西的远景按 flyDurationMs 沿自转方向转到当前所在地并推近。
// 气泡在 markerFadeDelayMs 后才淡入。任何鼠标 / 触摸 / 滚轮操作立刻打断，镜头交还用户。
// 切换语言重建地图不会重播；低动效直接定位。

const { isLow: motionLow } = useMotion()
watch(motionLow, () => {
  reveal.cancel()
  if (map) { syncLightsOpacity(map); refreshRing() }
})
const introParams = ref<IntroParams>(loadIntroParams())
watch(introParams, (p) => saveIntroParams(p), { deep: true })

const markersVisible = ref(false)
watch(markersVisible, visible => {
  if (!visible) resetBubble()
  if (map) syncLightsOpacity(map)
})
type IntroPhase = 'waiting' | 'playing' | 'done'
let introPhase: IntroPhase = 'waiting' // waiting：还没开播；playing：镜头在飞或气泡还没浮现；done：已结束
let introRun = 0 // 每次开播 / 打断都递增，过期的回调据此丢弃
let flying = false
let markerTimer = 0
let introTarget: IntroTarget | null = null
let targetSession: IntroTargetSession | null = null
let themeAtLock = ''

const wrapLng = (l: number) => ((((l + 180) % 360) + 360) % 360) - 180
const introEase = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

const setMapOpacity = (opacity: 0 | 1, ms: number) => {
  const el = mapEl.value
  if (!el) return
  el.style.transition = ms > 0 ? `opacity ${ms}ms ease-out` : 'none'
  el.style.opacity = String(opacity)
}

// 入场飞行期间与点击气泡缩放一样锁住主题切换，结束后补上期间错过的切换
const lockTheme = () => { themeAtLock = mapTheme.value; colorMode.setLocked(true) }
const unlockTheme = () => {
  colorMode.setLocked(false)
  if (map && mapTheme.value !== themeAtLock) applyStyle(map)
}

const revealMarkers = (run: number) => {
  if (run !== introRun) return
  clearTimeout(markerTimer)
  computeAndUpdate()
  markersVisible.value = true
  if (!flying) introPhase = 'done'
}

const endFlight = (run: number) => {
  if (run !== introRun || !flying) return
  flying = false
  unlockTheme()
  scheduleMarkers()
  if (markersVisible.value) introPhase = 'done'
}

// 停掉进行中的飞行与气泡计时，不改变气泡显隐
const abortIntro = () => {
  introRun++
  clearTimeout(markerTimer)
  if (flying) {
    flying = false
    map?.stop()
    unlockTheme()
  }
}

// 用户介入：交还镜头控制权，气泡立即显示
const cancelIntro = () => {
  if (introPhase !== 'playing') return
  abortIntro()
  introPhase = 'done'
  markersVisible.value = true
  scheduleMarkers()
}

const playIntro = (target: IntroTarget) => {
  const m = map
  if (!m) return
  abortIntro()
  introPhase = 'playing'
  const p = introParams.value
  const canvas = m.getCanvas()
  const dest = {
    center: [target.lng, target.lat] as [number, number],
    zoom: zoomForGlobeRatio(p.targetGlobeRatio, canvas.clientWidth, canvas.clientHeight),
    bearing: 0,
    pitch: 0,
  }

  if (motionLow.value) {
    m.jumpTo(dest)
    setMapOpacity(1, 0)
    markersVisible.value = true
    introPhase = 'done'
    computeAndUpdate()
    return
  }

  const run = introRun
  markersVisible.value = false
  setMapOpacity(0, 0)
  m.jumpTo({
    center: [wrapLng(target.lng - p.startLngOffset), target.lat * 0.6],
    zoom: p.startZoom,
    bearing: 0,
    pitch: 0,
  })
  void mapEl.value?.offsetWidth // 先把全透明的起始态落到样式上，下面的淡入才有过渡
  setMapOpacity(1, p.fadeDurationMs)
  lockTheme()
  flying = true
  m.once('moveend', () => endFlight(run))
  m.easeTo({ ...dest, duration: p.flyDurationMs, easing: introEase, essential: true })
  markerTimer = window.setTimeout(() => revealMarkers(run), p.markerFadeDelayMs)
}

// 调试面板的「重播入场」：按当前参数回到起始态重新播放（开播前的等待阶段不用重播，开播时自然用最新参数）
const replayIntro = async () => {
  if (!map || introPhase === 'waiting') return
  const target = introTarget ?? (targetSession ? await pickIntroTarget(targetSession) : DEFAULT_TARGET)
  introTarget = target
  playIntro(target)
}

const resetIntroParams = () => {
  introParams.value = { ...DEFAULT_INTRO_PARAMS } // 与默认一致时 saveIntroParams 会清掉本地覆盖
}

const onMapReady = async (m: mapboxgl.Map) => {
  try { m.resize() } catch { }
  applyFog(m)
  applyTerrain(m, layers.value)
  mountLights(m)
  syncOcclusion()
  updateClip()
  const loaded = loadLocations().then(() => { if (map === m) computeAndUpdate() })
  if (introPhase !== 'waiting' || !targetSession) { await loaded; return }
  const target = await pickIntroTarget(targetSession)
  if (map !== m || introPhase !== 'waiting') return
  introTarget = target
  playIntro(target)
}

// —— 地图实例 ——

// 每个地图实例只注册一次；语言切换重建地图时，旧实例连同监听器一起销毁
const bindMap = (m: mapboxgl.Map) => {
  m.on('zoomend', scheduleMarkers)
  m.on('moveend', onCameraStop)
  m.on('moveend', refreshQueue.settled)
  m.on('moveend', prepareKeyboard)
  m.on('move', markClip)
  m.on('zoom', markClip)
  m.on('pitch', markClip)
  m.on('rotate', markClip)
  m.on('resize', markClip)
  m.on('render', flushClip)
  m.on('dragstart', cancelIntro)
  // Mapbox 在同一次 touchstart 分发中识别双击。气泡自己处理第二次点按，
  // 仅跳过这次双击识别，不拦截地图拖动、双指缩放或浏览器生成的 click。
  m.on('touchstart', e => {
    const target = e.originalEvent.target
    if (onNight.value || !(target instanceof Element) || !target.closest('.map-cluster')) return
    if (!m.doubleClickZoom.isEnabled()) return
    m.doubleClickZoom.disable()
    queueMicrotask(() => { if (map === m) m.doubleClickZoom.enable() })
  })
  // 滚轮尚未停下就拖动时，Mapbox 不一定再发 movestart。
  const startDrag = (e: { originalEvent?: Event }) => {
    if (ringMotion(motion.value, e.originalEvent?.type, touch, m.scrollZoom.isActive()) !== 'drag') return
    motion.value = 'drag'
    dragged = true
  }
  m.on('dragstart', startDrag)
  m.on('rotatestart', startDrag)
  m.on('zoom', syncOcclusion)
  m.on('pitch', syncOcclusion)
  motion.value = 'idle'
  dragged = false
  lookup = undefined
  const canvas = m.getCanvas()
  canvas.addEventListener('pointerdown', e => {
    touch = e.pointerType === 'touch'
    // 只有下一次按下才允许点击，避免拖回起点后松手打开查看器。
    dragged = false
  })
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return
    touch = false
    if (!onNight.value) return
    if (e.buttons && document.elementFromPoint(e.clientX, e.clientY) !== canvas) return clearHover()
    pointAt({ x: e.clientX, y: e.clientY })
  })
  canvas.addEventListener('pointerleave', () => { if (!touch) clearHover() })
  canvas.addEventListener('pointercancel', () => { if (!touch) clearHover() })
  m.on('movestart', e => {
    resetBubble()
    if (ringScale.value !== 1) reveal.cancel()
    motion.value = ringMotion(motion.value, e.originalEvent?.type, touch, m.scrollZoom.isActive())
    if (motion.value === 'drag') dragged = true
    if (motion.value === 'hidden' || !near(m)) hideLights()
    keyboardHits.value = []
  })
  // 惯性滑动仍触发 move。每次都按当前地图投影重新选取，圆心由指针事件独立更新。
  m.on('move', refreshRing)
  m.on('moveend', () => { motion.value = 'idle'; refreshRing() })
  m.on('idle', refreshRing)
  m.on('click', onLightClick)
}

const lifetime = new AbortController()
let locationsPromise: Promise<void> | null = null
let locationsSig = ''
let locationRefresh: Promise<boolean> | undefined
/** 读照片位置；和手里的一样时返回 false（地图上的标记不用重画） */
const fetchLocations = async (initial = false): Promise<boolean> => {
  const { signal } = lifetime
  const started = revision
  const response = await fetch('/api/photos/locations', { signal })
  if (!response.ok) throw new Error(ui('照片位置加载失败'))
  const sig = await response.text()
  if (signal.aborted) return false
  if (!initial && map?.isMoving()) {
    refreshQueue.defer()
    return false
  }
  // 查看器中的照片可能只是失去 GPS，按编号确认还在不在图库。
  const changes = readLocationChanges(sig, locationsSig)
  const list = changes ?? markersData
  const opened = viewerId.value ? viewerPhotos.value : null
  if (opened) {
    const kept = await viewerAfterScan(opened, list, async query => {
      const res = await fetch('/api/photos?ids=' + query, { signal })
      if (!res.ok) throw new Error()
      return parsePhotos(await res.json())
    })
    if (signal.aborted) return false
    // 核对失去坐标的照片期间，用户可能已经开始拖动。
    if (!initial && map?.isMoving()) {
      refreshQueue.defer()
      return false
    }
    if (started === revision && opened === viewerPhotos.value && viewerId.value) {
      if (kept !== opened) viewerPhotos.value = kept
      if (changes) {
        const ids = new Set(kept.map(p => p.id))
        patchPhotos(kept, changes.filter(p => ids.has(p.id)).map(viewerLocationPatch))
      }
    }
  }
  // 读取期间收到局部更新时，不用旧响应覆盖刚改过的标记或地名。
  if (started !== revision) return fetchLocations(initial)
  if (!changes) return false
  locationsSig = sig
  revision++
  setMarkersData(photosToMarkers(list))
  if (opening) {
    for (const { id, isFinal, locationName } of markersData) opening.changes.push({ id, isFinal, locationName })
  }
  prepareKeyboard()
  refreshRing()
  return true
}
const loadLocations = () => {
  locationsPromise ??= fetchLocations(true).then(() => {})
  return locationsPromise
}

// 首次定位和后台刷新串行，避免旧响应覆盖新数据。沿用入场时创建的地图。
const refreshQueue = createMapRefresh(async () => {
  if (!locationsPromise) return
  await locationsPromise.catch(() => {})
  if (lifetime.signal.aborted) return
  const refresh = fetchLocations()
  locationRefresh = refresh
  if (opening) opening.refresh = refresh
  try {
    if (await refresh && !lifetime.signal.aborted && !onNight.value) scheduleMarkers()
  } catch {
    // 离开页面或临时断线时保留现状，重连后补读。
  } finally {
    locationRefresh = undefined
  }
}, () => !!map?.isMoving())
useAppEvents(event => {
  if (isFullChange(event) || (event.type === 'photos-changed' && event.moved)) {
    resetBubble()
    lastViewed = null
  }
  refreshQueue.notify(event)
})
const offTasks = subscribeTaskEvents(refreshQueue.notify)

// 主题监听（语言监听需要重建地图，单独处理）；只注册一次，随组件卸载释放
setupMapWatchers(() => map)

watch(lang, (newLang, oldLang) => {
  if (!map || !mapEl.value || newLang === oldLang) return

  reveal.cancel()
  resetBubble()
  cancelOpening()
  cancelClickFlight?.()
  // 入场飞行中切语言：停在当前位置，不重播
  cancelIntro()
  const center = map.getCenter()
  const zoom = map.getZoom()
  const bearing = map.getBearing()
  const pitch = map.getPitch()

  // 气泡先摘下放回池子，旧地图连同它的监听器一起销毁
  clearHover()
  keyboardHits.value = []
  pool.detachAll()
  map.remove()

  map = createMapboxMap(mapboxgl, mapEl.value, newLang, {
    center: [center.lng, center.lat],
    zoom,
    bearing,
    pitch,
    basemap: layers.value.basemap,
  })
  bindMap(map)

  const m1 = map
  m1.on('style.load', () => { void onMapReady(m1) })
})

const destroyMap = () => {
  reveal.cancel()
  resetBubble()
  cancelOpening()
  cancelClickFlight?.()
  abortIntro()
  introPhase = 'waiting'
  markersVisible.value = false
  introTarget = null
  targetSession = null
  colorMode.setLocked(false)
  clearHover()
  keyboardHits.value = []
  pool.detachAll()
  map?.remove()
  map = null
}

const initMap = (tok: string) => {
  if (!mapEl.value) return
  // 入场前先整体透明；这里用脚本直接设置，之后的淡入也由脚本控制，不交给模板重渲染去覆盖
  setMapOpacity(0, 0)
  mapboxgl.accessToken = tok
  try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch {}

  map = createMapboxMap(mapboxgl, mapEl.value, lang.value, { basemap: layers.value.basemap })
  bindMap(map)

  // 由于容器改为 position: fixed + 100vh，初始化后主动触发一次尺寸同步
  try { requestAnimationFrame(() => { try { map?.resize() } catch {} }) } catch {}

  // 与地图样式加载并行解析目标位置，样式就绪时通常已经有结果
  targetSession = startIntroTargetSession(async () => { await loadLocations(); return markersData })
  const m0 = map
  m0.on('style.load', () => { void onMapReady(m0) })
}

useMapWithToken(tokenSource, initMap, destroyMap)

function interruptFlight() {
  reveal.cancel()
  cancelIntro()
}

onMounted(() => {
  window.addEventListener('keydown', reveal.cancel, true)
  window.addEventListener('blur', resetBubble)
  window.addEventListener('blur', previewControl.forget)
  window.addEventListener('keydown', previewControl.forget, true)
  window.addEventListener('keydown', dismissOnEscape)
  document.addEventListener('pointerover', previewControl.track, true)
  document.addEventListener('pointermove', previewControl.track, true)
  document.addEventListener('pointerout', previewControl.exit, true)
  for (const type of ['pointerdown', 'pointerup', 'wheel'] as const) {
    document.addEventListener(type, previewControl.remember, { capture: true, passive: true })
  }
  document.addEventListener('pointerdown', outsideBubble, true)
  document.addEventListener('focusin', outsideBubble, true)
  systemLow.addEventListener('change', reveal.cancel)
  if (mapEl.value) {
    for (const ev of INTERRUPT_EVENTS) mapEl.value.addEventListener(ev, interruptFlight, { capture: true, passive: true })
  }
})

onBeforeUnmount(() => {
  stopGuard?.()
  offTasks()
  refreshQueue.stop()
  lifetime.abort()
  window.removeEventListener('keydown', reveal.cancel, true)
  window.removeEventListener('blur', resetBubble)
  window.removeEventListener('blur', previewControl.forget)
  window.removeEventListener('keydown', previewControl.forget, true)
  window.removeEventListener('keydown', dismissOnEscape)
  document.removeEventListener('pointerover', previewControl.track, true)
  document.removeEventListener('pointermove', previewControl.track, true)
  document.removeEventListener('pointerout', previewControl.exit, true)
  for (const type of ['pointerdown', 'pointerup', 'wheel'] as const) document.removeEventListener(type, previewControl.remember, true)
  document.removeEventListener('pointerdown', outsideBubble, true)
  document.removeEventListener('focusin', outsideBubble, true)
  systemLow.removeEventListener('change', reveal.cancel)
  if (mapEl.value) for (const ev of INTERRUPT_EVENTS) mapEl.value.removeEventListener(ev, interruptFlight, { capture: true })
  pool.destroy()
})
</script>

<style scoped>
.page { min-height: 100%; background: #0a1122; /* 与宇宙同色，入场渐显前后都不闪白 */ }
.main { padding-top: 64px; background: transparent; /* 让文本内容不被固定顶栏遮住，且不遮盖地图 */ }
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 0;
  background: #0a1122;
}
.map {
  position: fixed;
  inset: 0; /* top:0; right:0; bottom:0; left:0; */
  width: 100%;
  height: 100vh; /* 地图铺满整个视口，确保顶栏背后有内容可被模糊 */
  z-index: 0;
}
/* 入场期间气泡先隐藏，镜头落稳后柔和浮现；作用在气泡外壳的子元素上，不与 Mapbox 自己设置的遮挡透明度冲突 */
.map :deep(.map-marker > *) { transition: opacity 0.8s ease; }
.light-ring {
  position: fixed; top: 0; left: 0; pointer-events: none;
  border-radius: 50%;
  /* 局部提高底图对比度并偏暖，沿用原有道路，不重绘瓦片。亮点另在上方绘制。 */
  backdrop-filter: brightness(1.8) contrast(1.15) sepia(55%);
  background: radial-gradient(#ffc87821, #ffb0541a);
  box-shadow: 0 0 0 0.8px #ffecacc9, inset 0 0 0 0.8px #ffecacc9,
    0 0 6px #ffad52b3, 0 0 22px 5px #ffab4a38, inset 0 0 12px #ffb04c30;
  transition: box-shadow 120ms ease, background-color 120ms ease;
}
.light-ring.filled {
  background-color: #ffbd640d;
  box-shadow: 0 0 0 0.8px #fff2d6, inset 0 0 0 0.8px #fff2d6,
    0 0 10px 2px #ffae53d9, 0 0 24px 7px #ffa13d59, inset 0 0 16px #ffb04c55;
}
html[data-motion='low'] .light-ring { transition: none; }
@media (prefers-reduced-motion: reduce) { .light-ring { transition: none; } }
.lit-spot {
  pointer-events: none; position: fixed; width: 4px; height: 4px; transform: translate(-50%, -50%);
  border-radius: 50%; background: #fff8dc; box-shadow: 0 0 5px 2px #ffd482, 0 0 12px 4px #ffa23288;
}
.spot-key { position: fixed; transform: translate(-50%, -50%); width: 16px; height: 16px; border: none; border-radius: 50%; background: transparent; pointer-events: none; }
.spot-key:focus-visible { outline: 2px solid white; }
.light-tip { transform: translate(-50%, calc(-100% - 14px)); animation: none; white-space: nowrap; }
.map.markers-hidden :deep(.map-marker > *) { opacity: 0; transition: none; }
.map.markers-hidden :deep(.map-marker) { pointer-events: none !important; visibility: hidden; }
html[data-motion='low'] .map :deep(.map-marker > *) { transition: none; }
</style>
