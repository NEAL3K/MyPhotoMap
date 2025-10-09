<template>
  <div class="page">
    <header class="topbar">
      <h1>地图（Globe）</h1>
      <nav class="nav">
        <RouterLink to="/">画廊</RouterLink>
        <RouterLink to="/map">Globe</RouterLink>
        <RouterLink to="/celestial">Celestial</RouterLink>
      </nav>
      <div class="tools">
        <select class="select" v-model="mapTheme">
          <option value="cosmos">宇宙</option>
          <option value="day">日间</option>
          <option value="night">夜间</option>
        </select>
        <select class="select" v-model="lang">
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
        <button class="btn" @click="toggle()">{{ colorMode.value === 'dark' ? '夜间' : '日间' }}</button>
      </div>
    </header>
    <main class="main">
      <div v-if="!token" class="tip">需要设置 VITE_MAPBOX_TOKEN 才能加载 Mapbox 地图。</div>
      <div ref="mapEl" class="map"></div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useColorMode } from '../composables/colorMode'
import { clusterMarkers, photosToMarkers, type ClusterPoint } from '../utils/clustering'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
const colorMode = useColorMode()
const toggle = colorMode.toggle
const mapTheme = ref<'cosmos'|'day'|'night'>('cosmos')
const lang = ref<'zh'|'en'>('zh')

function applyLanguage(m: mapboxgl.Map) {
  try {
    const style = m.getStyle()
    for (const layer of style.layers || []) {
      if ((layer as any).type === 'symbol') {
        const hasText = (layer as any).layout && ((layer as any).layout['text-field'] || (layer as any).layout['text-field'] === '')
        if (hasText) {
          m.setLayoutProperty(layer.id, 'text-field', [
            'coalesce',
            ['get', `name_${lang.value}`],
            ['get', 'name']
          ])
        }
      }
    }
  } catch {}
}

function applyFogAndPreset(m: mapboxgl.Map) {
  try {
    if (mapTheme.value === 'day') {
      // @ts-expect-error
      m.setConfig?.({ lightPreset: 'day' })
      m.setFog?.({ color: 'rgba(240,245,255,0.6)', 'high-color': 'rgba(180,210,255,0.2)', 'horizon-blend': 0.1 })
    } else if (mapTheme.value === 'night') {
      // @ts-expect-error
      m.setConfig?.({ lightPreset: 'night' })
      m.setFog?.({ color: 'rgba(20,24,32,0.9)', 'high-color': 'rgba(30,40,60,0.6)', 'space-color': '#000010', 'star-intensity': 0.15, 'horizon-blend': 0.02 })
    } else {
      m.setFog?.({ color: '#000000', 'high-color': '#0a0a14', 'space-color': '#000014', 'star-intensity': 0.25 })
    }
  } catch {}
}

function applyStyle(m: mapboxgl.Map) {
  if (mapTheme.value === 'day' || mapTheme.value === 'night') m.setStyle('mapbox://styles/mapbox/standard')
  else m.setStyle('mapbox://styles/mapbox/dark-v11')
}

onMounted(async () => {
  if (!mapEl.value || !token) return
  mapboxgl.accessToken = token
  map = new mapboxgl.Map({
    container: mapEl.value,
    style: mapTheme.value === 'cosmos' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/standard',
    center: [0, 20],
    zoom: 1.5,
    projection: 'globe',
  })

  map.on('style.load', async () => {
    applyFogAndPreset(map!)
    applyLanguage(map!)

    const res = await fetch('/api/photos/locations')
    const list = await res.json()
    const markers = photosToMarkers(list)

    const computeAndUpdate = () => {
      const z = map!.getZoom()
      const clustered: ClusterPoint[] = clusterMarkers(markers, z)
      const features = clustered.map((pt) => ({
        type: 'Feature',
        geometry: pt.geometry,
        properties: pt.properties,
      }))
      const data = { type: 'FeatureCollection', features } as any
      const src = map!.getSource('photos') as mapboxgl.GeoJSONSource | undefined
      if (src) src.setData(data)
      else map!.addSource('photos', { type: 'geojson', data })
    }

    computeAndUpdate()

    map!.addLayer({
      id: 'clusters',
      type: 'circle',
      source: 'photos',
      filter: ['==', ['get', 'cluster'], true],
      paint: {
        'circle-color': '#88b',
        'circle-radius': [
          'interpolate', ['linear'], ['zoom'],
          1, 8,
          4, 12,
          8, 18,
        ],
        'circle-blur': 0.3,
      },
    })

    map!.addLayer({
      id: 'points',
      type: 'circle',
      source: 'photos',
      filter: ['!=', ['get', 'cluster'], true],
      paint: {
        'circle-color': mapTheme.value === 'day' ? '#222' : '#fff',
        'circle-radius': [
          'interpolate', ['linear'], ['zoom'],
          1, 1.2,
          4, 2.5,
          8, 5,
        ],
        'circle-opacity': 0.9,
        'circle-blur': 0.3,
      },
    })

    map!.on('zoomend', computeAndUpdate)

    map!.on('click', 'clusters', (e) => {
      const f = e.features?.[0] as any
      const group = f?.properties?.clusteredPhotos ? JSON.parse(f.properties.clusteredPhotos) : f?.properties?.clusteredPhotos
      const clustered = Array.isArray(group) ? group : f?.properties?.clusteredPhotos
      if (!clustered || !clustered.length) return
      const lngs = clustered.map((p: any) => p.longitude)
      const lats = clustered.map((p: any) => p.latitude)
      const minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
      const minLat = Math.min(...lats), maxLat = Math.max(...lats)
      const bounds = new mapboxgl.LngLatBounds([minLng, minLat], [maxLng, maxLat])
      map!.fitBounds(bounds, { padding: 80, duration: 600 })
    })
  })

  // Watchers
  watch(mapTheme, () => { if (map) applyStyle(map) })
  watch(lang, () => { if (map) applyLanguage(map) })
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
})
</script>

<style scoped>
.page { min-height: 100%; display: flex; flex-direction: column; }
.topbar { position: sticky; top: 0; display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--ui-border); background: color-mix(in oklab, var(--ui-bg), transparent 10%); backdrop-filter: blur(6px); }
.topbar h1 { font-size: 18px; margin: 0; }
.nav { display: flex; gap: 10px; margin-left: auto; margin-right: 8px; }
.nav a { text-decoration: none; color: inherit; opacity: .9; }
.tools { display: flex; gap: 8px; margin-left: 8px; }
.select { border: 1px solid var(--ui-border); padding: 6px 8px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text); }
.btn { border: 1px solid var(--ui-border); padding: 6px 10px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text); }
.main { padding: 0; }
.map { width: 100%; height: calc(100vh - 56px); }
.tip { padding: 12px 16px; color: #c60; }
</style>
