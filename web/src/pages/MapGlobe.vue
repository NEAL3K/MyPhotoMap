<template>
  <div class="page">
    <header class="topbar">
      <h1>地图（Globe）</h1>
      <nav class="nav">
        <RouterLink to="/">画廊</RouterLink>
        <RouterLink to="/map">地图</RouterLink>
      </nav>
      <button class="btn" @click="toggle()">{{ colorMode.value === 'dark' ? '夜间' : '日间' }}</button>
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

onMounted(async () => {
  if (!mapEl.value || !token) return
  mapboxgl.accessToken = token
  map = new mapboxgl.Map({
    container: mapEl.value,
    style: 'mapbox://styles/mapbox/standard',
    center: [0, 20],
    zoom: 1.5,
    projection: 'globe',
  })

  map.on('style.load', async () => {
    // Apply day/night preset based on colorMode
    try {
      // @ts-expect-error: setConfig exists on Mapbox GL v3 for Standard style
      map!.setConfig?.({ lightPreset: colorMode.value === 'dark' ? 'night' : 'day' })
    } catch {}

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
        'circle-color': '#fff',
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
  })
  // Watch theme change and update map preset
  watch(colorMode.value, (v) => {
    try {
      // @ts-expect-error
      map?.setConfig?.({ lightPreset: v === 'dark' ? 'night' : 'day' })
    } catch {
      // fallback: switch style
      map?.setStyle(v === 'dark' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/light-v11')
    }
  })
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
.btn { border: 1px solid var(--ui-border); padding: 6px 10px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text); }
.main { padding: 0; }
.map { width: 100%; height: calc(100vh - 56px); }
.tip { padding: 12px 16px; color: #c60; }
</style>
