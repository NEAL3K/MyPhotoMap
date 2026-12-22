<template>
  <div class="page">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" title="世界足迹" :cosmos="onSatellite || !token" :day-clip-path="dayClip" />
    <main class="main">
      <!-- 与宇宙同色的铺底：加载密钥前及地图容器渐显过程中都不会露出页面底色 -->
      <div class="backdrop" aria-hidden="true"></div>
      <MapNoKeyState v-if="tokenLoaded && !token" />
      <div v-show="token" ref="mapEl" class="map" :class="{ 'markers-hidden': !markersVisible }"></div>
    </main>
    <GlobeLayerSwitch v-if="token" v-model:basemap="layers.basemap" v-model:terrain3d="layers.terrain3d" />
    <GlobeIntroDebug v-if="token" v-model="introParams" v-model:layers="layers" :low-motion="motionLow" @replay="replayIntro" @reset="resetIntroParams" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../composables/useMapCommon'
import { useNavStyle } from '../composables/navStyle'
import { photosToMarkers, type PhotoMarker } from '../utils/clustering'
import { clusterByGrid, type ScreenNode } from '../utils/screenCluster'
import { createMarkerPool, type MarkerItem } from '../utils/mapMarkerPool'
import { computeNavDayClip } from '../utils/globeEdge'
import { useMotion } from '../composables/motion'
import { useMapboxToken } from '../composables/mapboxToken'
import { useAppEvents } from '../composables/appEvents'
import { isFullChange } from '../utils/photoSync'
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
const { token, loaded: tokenLoaded, loadMapboxToken } = useMapboxToken()
let markersData: PhotoMarker[] = []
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
  if (!map) return
  const lngs = item.photos.map((p) => p.longitude)
  const lats = item.photos.map((p) => p.latitude)
  let minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
  let minLat = Math.min(...lats), maxLat = Math.max(...lats)

  // 单张照片或极近的一组：给一个最小范围，避免放大到无穷
  const MIN_SPAN = 0.001
  if (maxLng - minLng < MIN_SPAN) {
    const c = (minLng + maxLng) / 2
    minLng = c - MIN_SPAN / 2; maxLng = c + MIN_SPAN / 2
  }
  if (maxLat - minLat < MIN_SPAN) {
    const c = (minLat + maxLat) / 2
    minLat = c - MIN_SPAN / 2; maxLat = c + MIN_SPAN / 2
  }

  // 动画期间锁住主题切换；先停掉可能进行中的旧动画，避免旧 moveend 提前解锁
  if (map.isMoving()) map.stop()
  const themeAtStart = mapTheme.value
  colorMode.setLocked(true)
  map.once('moveend', () => {
    colorMode.setLocked(false)
    if (map && mapTheme.value !== themeAtStart) applyStyle(map)
  })
  map.fitBounds(new mapboxgl.LngLatBounds([minLng, minLat], [maxLng, maxLat]), { padding: 80, duration: 1000 })
}

const pool = createMarkerPool(zoomToItem)

// —— 图层：底图（标准 / 卫星）与 3D 地形 ——
//
// 状态由左下角图层切换器与右下角调试面板的「地形」栏共用，写入本地，刷新保留。
// 切底图是整体换样式；换样式（以及切语言重建地图）会丢掉地形与雾效，所以 style.load 后统一按当前状态重新挂上。

const layers = ref<GlobeLayers>(loadLayers())
// 卫星影像整体偏暗，顶栏不再跟着地球边缘分日间深色 / 宇宙浅色两层，日夜都用浅色字
const onSatellite = computed(() => layers.value.basemap === 'satellite')
watch(layers, (l) => saveLayers(l), { deep: true })

// 3D 地形开启且近地倾斜浏览时，山体背面的气泡才变虚；其余视角保持不透明。
// 每次视角变化都会调用，但气泡池只在状态跨过阈值时才真正更新
const syncOcclusion = () => {
  if (!map) return
  pool.setOccludedOpacity(occlusionWanted(layers.value, map.getZoom(), map.getPitch()) ? OCCLUDED_OPACITY : 1)
}

watch(() => layers.value.basemap, (basemap) => {
  if (!map) return
  cancelIntro() // 入场飞行中换底图：停在当前位置，不重播
  switchBasemap(map, basemap)
})

// 开关或倍率变化：拖动倍率滑块时每次 input 都会走到这里，实时作用于地图
watch(() => [layers.value.terrain3d, layers.value.terrainExaggeration] as const, () => {
  if (map) applyTerrain(map, layers.value)
  syncOcclusion()
})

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
  return (i: number) => {
    const ux = markersEcef[i * 3], uy = markersEcef[i * 3 + 1], uz = markersEcef[i * 3 + 2]
    const vx = cx - ux, vy = cy - uy, vz = cz - uz
    return ux * vx + uy * vy + uz * vz < -HORIZON_MARGIN * Math.hypot(vx, vy, vz)
  }
}

const setMarkersData = (list: PhotoMarker[]) => {
  markersData = list
  markersEcef = new Float64Array(list.length * 3)
  list.forEach((m, i) => {
    const lat = m.latitude * DEG, lng = m.longitude * DEG
    markersEcef[i * 3] = Math.cos(lat) * Math.cos(lng)
    markersEcef[i * 3 + 1] = Math.cos(lat) * Math.sin(lng)
    markersEcef[i * 3 + 2] = Math.sin(lat)
  })
}

const computeAndUpdate = () => {
  if (!map) return
  const m = map
  const canvas = m.getCanvas()
  const W = canvas.clientWidth, H = canvas.clientHeight
  const behind = makeBehindTest(m)

  // 只聚合视口（加缓冲）内、且在地球正面的照片
  const nodes: ScreenNode<PhotoMarker>[] = []
  for (let i = 0; i < markersData.length; i++) {
    if (behind && behind(i)) continue
    const pm = markersData[i]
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
  queueMicrotask(() => { updateQueued = false; computeAndUpdate() })
}

// —— 日间顶栏随地球边缘局部遮罩 ——

// 只有日间 + 曝光标尺 + 标准底图需要；夜间、卫星底图（顶栏统一用宇宙配色）与其它顶栏不算
const clipWanted = () => !!token.value && mapTheme.value === 'day' && navStyle.value === 'ruler' && !onSatellite.value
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

watch([token, mapTheme, navStyle, onSatellite], () => {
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
const introParams = ref<IntroParams>(loadIntroParams())
watch(introParams, (p) => saveIntroParams(p), { deep: true })

const markersVisible = ref(false)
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
  m.on('moveend', scheduleMarkers)
  m.on('move', markClip)
  m.on('zoom', markClip)
  m.on('pitch', markClip)
  m.on('rotate', markClip)
  m.on('resize', markClip)
  m.on('render', flushClip)
  m.on('dragstart', cancelIntro)
  m.on('zoom', syncOcclusion)
  m.on('pitch', syncOcclusion)
}

let alive = true
let locationsPromise: Promise<void> | null = null
let locationsSig = ''
/** 读照片位置；和手里的一样时返回 false（地图上的标记不用重画） */
const fetchLocations = async () => {
  const list = await (await fetch('/api/photos/locations')).json()
  const sig = JSON.stringify(list)
  if (sig === locationsSig) return false
  locationsSig = sig
  setMarkersData(photosToMarkers(list))
  return true
}
const loadLocations = () => {
  locationsPromise ??= fetchLocations().then(() => {})
  return locationsPromise
}

// 照片整体变了（图库被移除、数据库重置等）：重新读位置
useAppEvents((e) => {
  if (!isFullChange(e) || !locationsPromise) return
  void fetchLocations().then((changed) => { if (changed && alive) computeAndUpdate() }).catch(() => {})
})

// 主题监听（语言监听需要重建地图，单独处理）；只注册一次，随组件卸载释放
setupMapWatchers(() => map)

watch(lang, (newLang, oldLang) => {
  if (!map || !mapEl.value || newLang === oldLang) return

  // 入场飞行中切语言：停在当前位置，不重播
  cancelIntro()
  const center = map.getCenter()
  const zoom = map.getZoom()
  const bearing = map.getBearing()
  const pitch = map.getPitch()

  // 气泡先摘下放回池子，旧地图连同它的监听器一起销毁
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
  abortIntro()
  introPhase = 'waiting'
  markersVisible.value = false
  introTarget = null
  targetSession = null
  colorMode.setLocked(false)
  pool.detachAll()
  map?.remove()
  map = null
}

const initMap = (tok: string) => {
  destroyMap()
  if (!mapEl.value || !tok) return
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

watch(token, (next, prev) => {
  if (!alive || !tokenLoaded.value || next === prev) return
  if (next) initMap(next)
  else destroyMap()
})

onMounted(async () => {
  if (mapEl.value) {
    for (const ev of INTERRUPT_EVENTS) mapEl.value.addEventListener(ev, cancelIntro, { capture: true, passive: true })
  }
  const tok = await loadMapboxToken()
  if (alive && tok) initMap(tok)
})

onBeforeUnmount(() => {
  alive = false
  if (mapEl.value) for (const ev of INTERRUPT_EVENTS) mapEl.value.removeEventListener(ev, cancelIntro, { capture: true })
  destroyMap()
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
.map.markers-hidden :deep(.map-marker > *) { opacity: 0; transition: none; }
.map.markers-hidden :deep(.map-marker) { pointer-events: none !important; }
html[data-motion='low'] .map :deep(.map-marker > *) { transition: none; }
</style>
