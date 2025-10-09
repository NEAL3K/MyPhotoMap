<template>
  <div class="page">
    <header class="topbar">
      <h1>地图（Celestial）</h1>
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
      <div ref="mapEl" class="map" @mousemove="onMove" @mouseleave="clearGroup" @click="onClick">
        <div v-show="token" class="cursor-ring" :style="ringStyle"></div>
        <ThumbnailPreview v-if="groupThumbs.length" :urls="groupThumbs" :x="ringCenter.x" :y="ringCenter.y" />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, reactive, computed, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useColorMode } from '../composables/colorMode'
import ThumbnailPreview from '../components/ThumbnailPreview.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
const colorMode = useColorMode()
const toggle = colorMode.toggle
const router = useRouter()

const mapTheme = ref<'cosmos'|'day'|'night'>('cosmos')
const lang = ref<'zh'|'en'>('zh')

const ringRadius = ref(80) // px
const ringCenter = reactive({ x: 0, y: 0 })
const ringStyle = computed(() => ({
  left: ringCenter.x + 'px',
  top: ringCenter.y + 'px',
  width: ringRadius.value * 2 + 'px',
  height: ringRadius.value * 2 + 'px',
  borderColor: colorMode.value === 'dark' ? 'rgba(255,255,255,.65)' : 'rgba(0,0,0,.65)'
}))

const activeGroup = ref<{ ids: string[], thumbs: string[] }>({ ids: [], thumbs: [] })
const groupThumbs = computed(() => activeGroup.value.thumbs)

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
    // Apply theme-specific fog and preset
    try {
      if (mapTheme.value === 'day') {
        // @ts-expect-error
        map!.setConfig?.({ lightPreset: 'day' })
        map!.setFog?.({ color: 'rgba(240,245,255,0.6)', 'high-color': 'rgba(180,210,255,0.2)', 'horizon-blend': 0.1 })
      } else if (mapTheme.value === 'night') {
        // @ts-expect-error
        map!.setConfig?.({ lightPreset: 'night' })
        map!.setFog?.({ color: 'rgba(20,24,32,0.9)', 'high-color': 'rgba(30,40,60,0.6)', 'space-color': '#000010', 'star-intensity': 0.15, 'horizon-blend': 0.02 })
      } else {
        map!.setFog?.({ color: '#000000', 'high-color': '#0a0a14', 'space-color': '#000014', 'star-intensity': 0.25 })
      }
    } catch {}

    // Apply language
    try {
      const style = map!.getStyle()
      for (const layer of style.layers || []) {
        if ((layer as any).type === 'symbol') {
          const hasText = (layer as any).layout && ((layer as any).layout['text-field'] || (layer as any).layout['text-field'] === '')
          if (hasText) {
            map!.setLayoutProperty(layer.id, 'text-field', [
              'coalesce',
              ['get', `name_${lang.value}`],
              ['get', 'name']
            ])
          }
        }
      }
    } catch {}

    const res = await fetch('/api/photos/locations')
    const list = await res.json()
    const feats = list.filter((p: any) => p.longitude != null && p.latitude != null).map((p: any) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.longitude, p.latitude] },
      properties: { id: p.id, thumbnailUrl: p.thumbnailUrl },
    }))
    map!.addSource('photos', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } })
    map!.addLayer({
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
    map!.addLayer({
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

  // Watchers
  watch(mapTheme, () => { if (map) map.setStyle(mapTheme.value === 'cosmos' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/standard') })
  watch(lang, () => {
    if (!map) return
    try {
      const style = map.getStyle()
      for (const layer of style.layers || []) {
        if ((layer as any).type === 'symbol') {
          const hasText = (layer as any).layout && ((layer as any).layout['text-field'] || (layer as any).layout['text-field'] === '')
          if (hasText) {
            map.setLayoutProperty(layer.id, 'text-field', [
              'coalesce',
              ['get', `name_${lang.value}`],
              ['get', 'name']
            ])
          }
        }
      }
    } catch {}
  })
})

onBeforeUnmount(() => { map?.remove(); map = null })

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
.page { min-height: 100%; display: flex; flex-direction: column; }
.topbar { position: sticky; top: 0; display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--ui-border); background: color-mix(in oklab, var(--ui-bg), transparent 10%); backdrop-filter: blur(6px); }
.topbar h1 { font-size: 18px; margin: 0; }
.nav { display: flex; gap: 10px; margin-left: auto; margin-right: 8px; }
.nav a { text-decoration: none; color: inherit; opacity: .9; }
.btn { border: 1px solid var(--ui-border); padding: 6px 10px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text); }
.main { padding: 0; }
.map { width: 100%; height: calc(100vh - 56px); cursor: none; position: relative; }
.tip { padding: 12px 16px; color: #c60; }
.cursor-ring { position: absolute; border: 2px dashed; border-radius: 999px; transform: translate(-50%, -50%); pointer-events: none; z-index: 9; backdrop-filter: blur(1px); }
</style>
