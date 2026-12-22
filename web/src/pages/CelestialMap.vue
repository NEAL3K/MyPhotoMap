<template>
  <div class="page">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" title="记忆星图" cosmos />
    <main class="main">
      <MapNoKeyState v-if="tokenLoaded && !token" />
      <div v-show="token" ref="mapEl" class="map" @mousemove="onMove" @mouseleave="clearGroup" @click="onClick">
        <div v-show="token" class="cursor-ring" :style="ringStyle"></div>
        <ThumbnailPreview v-if="groupThumbs.length" :urls="groupThumbs" :x="ringCenter.x" :y="ringCenter.y" />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, reactive, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../composables/useMapCommon'
import { useMapboxToken } from '../composables/mapboxToken'
import { useAppEvents } from '../composables/appEvents'
import { isFullChange } from '../utils/photoSync'
import ThumbnailPreview from '../components/ThumbnailPreview.vue'
import PageTopBar from '../components/PageTopBar.vue'
import MapNoKeyState from '../components/map/MapNoKeyState.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
const { token, loaded: tokenLoaded, loadMapboxToken } = useMapboxToken()
const { colorMode, mapTheme, lang, applyFog, applyLanguage, setupMapWatchers } = useMapCommon()
const router = useRouter()

const ringRadius = ref(80) // px
const ringCenter = reactive({ x: 0, y: 0 })
const ringStyle = computed(() => ({
  left: ringCenter.x + 'px',
  top: ringCenter.y + 'px',
  width: ringRadius.value * 2 + 'px',
  height: ringRadius.value * 2 + 'px',
  borderColor: colorMode.value.value === 'dark' ? 'rgba(255,255,255,.65)' : 'rgba(0,0,0,.65)'
}))

const activeGroup = ref<{ ids: string[], thumbs: string[] }>({ ids: [], thumbs: [] })
const groupThumbs = computed(() => activeGroup.value.thumbs)

let alive = true

// 主题/语言监听（只注册一次）
setupMapWatchers(() => map)

// 同步图层配色（避免仅底图切换导致点样式不变）
watch(mapTheme, () => {
  try {
    if (!map) return
    const glow = mapTheme.value === 'day' ? '#3a5f7d' : '#bcd'
    const core = mapTheme.value === 'day' ? '#222' : '#fff'
    map.setPaintProperty('points-glow', 'circle-color', glow)
    map.setPaintProperty('points-core', 'circle-color', core)
  } catch {}
})

function destroyMap() {
  clearGroup()
  map?.remove()
  map = null
}

function initMap(tok: string) {
  destroyMap()
  if (!mapEl.value || !tok) return
  mapboxgl.accessToken = tok
  try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch {}
  const m = new mapboxgl.Map({
    container: mapEl.value,
    style: 'mapbox://styles/mapbox/standard',
    config: {
      basemap: {
        lightPreset: mapTheme.value === 'night' ? 'night' : 'day',
      }
    } as any,
    center: [0, 20],
    zoom: 1.5,
    projection: 'globe',
  })
  map = m
  try { requestAnimationFrame(() => { try { if (map === m) m.resize() } catch {} }) } catch {}
  m.on('style.load', async () => {
    if (map !== m) return
    try { m.resize() } catch {}
    // 统一使用通用雾效与语言配置
    applyFog(m)
    applyLanguage(m)

    const data = await fetchPoints()
    if (map !== m) return
    m.addSource('photos', { type: 'geojson', data })
    m.addLayer({
      id: 'points-glow',
      type: 'circle',
      source: 'photos',
      paint: {
        'circle-color': mapTheme.value === 'day' ? '#3a5f7d' : '#bcd',
        'circle-radius': [ 'interpolate', ['linear'], ['zoom'], 1, 0.8, 4, 2.0, 8, 3.0 ],
        'circle-opacity': 0.7,
        'circle-blur': 0.8,
      },
    })
    m.addLayer({
      id: 'points-core',
      type: 'circle',
      source: 'photos',
      paint: {
        'circle-color': mapTheme.value === 'day' ? '#222' : '#fff',
        'circle-radius': [ 'interpolate', ['linear'], ['zoom'], 1, 0.5, 4, 1.2, 8, 2.2 ],
        'circle-opacity': 0.95,
        'circle-blur': 0.1,
      },
    })
  })
}

async function fetchPoints() {
  const res = await fetch('/api/photos/locations')
  const list = await res.json()
  return {
    type: 'FeatureCollection' as const,
    features: list.filter((p: any) => p.longitude != null && p.latitude != null).map((p: any) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [p.longitude, p.latitude] },
      properties: { id: p.id, thumbnailUrl: p.thumbnailUrl },
    })),
  }
}

// 照片整体变了（图库被移除、数据库重置等）：换掉地图上的点
useAppEvents((e) => {
  if (!isFullChange(e)) return
  void fetchPoints()
    .then((data) => (map?.getSource('photos') as mapboxgl.GeoJSONSource | undefined)?.setData(data))
    .catch(() => {})
})

watch(token, (next, prev) => {
  if (!alive || !tokenLoaded.value || next === prev) return
  if (next) initMap(next)
  else destroyMap()
})

onMounted(async () => {
  const tok = await loadMapboxToken()
  if (alive && tok) initMap(tok)
})

onBeforeUnmount(() => {
  alive = false
  destroyMap()
})

function clearGroup() { activeGroup.value = { ids: [], thumbs: [] } }

function onMove(e: MouseEvent) {
  if (!map) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  ringCenter.x = e.clientX - rect.left
  ringCenter.y = e.clientY - rect.top
  const pt = new mapboxgl.Point(ringCenter.x, ringCenter.y) as any
  const bbox = [ [pt.x - ringRadius.value, pt.y - ringRadius.value], [pt.x + ringRadius.value, pt.y + ringRadius.value] ]
  const feats = map.queryRenderedFeatures(bbox as any, { layers: ['points-core'] })
  const within = feats.filter((f) => {
    const fp = map!.project((f.geometry as any).coordinates as [number, number])
    const dx = fp.x - pt.x, dy = fp.y - pt.y
    return Math.hypot(dx, dy) <= ringRadius.value
  })
  const ids: string[] = []
  const thumbs: string[] = []
  for (const f of within) {
    const id = (f.properties as any).id || (f.properties as any).marker?.id
    const t = (f.properties as any).thumbnailUrl || (f.properties as any).marker?.thumbnailUrl
    if (id && !ids.includes(id)) ids.push(id)
    if (t) thumbs.push(t)
  }
  activeGroup.value = { ids, thumbs }
}

function onClick() {
  if (!activeGroup.value.ids.length) return
  router.push({ path: '/group', query: { ids: activeGroup.value.ids.join(',') } })
}

</script>

<style scoped>
.page { min-height: 100%; background: #0a0e1a; }
.main { padding-top: 64px; background: transparent; }
.map {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100vh;
  cursor: none;
  z-index: 0;
}
.cursor-ring { position: absolute; border: 2px dashed; border-radius: 999px; transform: translate(-50%, -50%); pointer-events: none; z-index: 9; backdrop-filter: blur(1px); }
</style>
