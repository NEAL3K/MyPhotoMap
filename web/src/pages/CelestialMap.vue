<template>
  <div class="page">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" title="记忆星图" />
    <main class="main">
      <div v-if="!token" class="tip">需要设置 VITE_MAPBOX_TOKEN 才能加载 Mapbox 地图。</div>
      <div ref="mapEl" class="map" @mousemove="onMove" @mouseleave="clearGroup" @click="onClick">
        <div v-show="token" class="cursor-ring" :style="ringStyle"></div>
        <ThumbnailPreview v-if="groupThumbs.length" :urls="groupThumbs" :x="ringCenter.x" :y="ringCenter.y" />
      </div>
    </main>
    <DayNightToggle small />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, reactive, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useColorMode } from '../composables/colorMode'
import ThumbnailPreview from '../components/ThumbnailPreview.vue'
import PageTopBar from '../components/PageTopBar.vue'
import DayNightToggle from '../components/DayNightToggle.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
const colorMode = useColorMode()
const toggle = colorMode.toggle
const router = useRouter()

const mapTheme = ref<'day'|'night'>('night')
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
    style: mapTheme.value === 'night' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/standard',
    center: [0, 20],
    zoom: 1.5,
    projection: 'globe',
  })
  // 容器采用 fixed + 100vh，初始化后触发一次尺寸同步
  try { requestAnimationFrame(() => { try { map!.resize() } catch {} }) } catch {}
  map.on('style.load', async () => {
    try { map!.resize() } catch {}
    // Apply theme-specific fog and preset
    try {
      if (mapTheme.value === 'day') {
        // @ts-expect-error
        map!.setConfig?.({ lightPreset: 'day' })
        map!.setFog?.({ color: 'rgba(240,245,255,0.6)', 'high-color': 'rgba(180,210,255,0.2)', 'horizon-blend': 0.1 })
      } else {
        // 夜间沿用“宇宙”效果（深空+星空）
        map!.setFog?.({ color: '#000000', 'high-color': '#0a0a14', 'space-color': '#000014', 'star-intensity': 0.25 })
      }
    } catch {}

    // Fine-tune fog for enhanced space aesthetics (方案2，减弱发光与蓝度)
    try {
      if (mapTheme.value === 'day') {
        map!.setFog?.({ color: 'rgba(235,242,255,0.28)', 'high-color': 'rgba(120,170,240,0.12)', 'space-color': '#0a1122', 'horizon-blend': 0.08, 'star-intensity': 0.06 })
      } else {
        map!.setFog?.({ color: 'rgba(8,12,20,0.65)', 'high-color': 'rgba(80,140,220,0.18)', 'space-color': '#091225', 'horizon-blend': 0.12, 'star-intensity': 0.16 })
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
  watch(mapTheme, () => { if (map) map.setStyle(mapTheme.value === 'night' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/standard') })
  // 跟随全局主题切换地图样式
  watch(colorMode.value, (v) => { mapTheme.value = (v === 'dark') ? 'night' : 'day' })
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
.page { min-height: 100%; background: transparent; }
.main { padding-top: 64px; background: transparent; /* 让主区文字不被固定顶栏遮住，且不遮盖地图 */ }
.map {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100vh; /* 铺满视口，顶栏背后有地图可被模糊 */
  cursor: none;
  z-index: 0;
}
.tip { position: relative; z-index: 21; padding: 12px 16px; color: #c60; }
.cursor-ring { position: absolute; border: 2px dashed; border-radius: 999px; transform: translate(-50%, -50%); pointer-events: none; z-index: 9; backdrop-filter: blur(1px); }
</style>
