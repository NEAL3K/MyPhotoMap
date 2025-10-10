<template>
  <div class="page">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" title="世界足迹" />
    <main class="main">
      <div v-if="!token" class="tip">需要设置 VITE_MAPBOX_TOKEN 才能加载 Mapbox 地图。</div>
      <div ref="mapEl" class="map"></div>
    </main>
    <DayNightToggle small />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, createApp } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useColorMode } from '../composables/colorMode'
import { photosToMarkers, type ClusterPoint, type PhotoMarker } from '../utils/clustering'
import MapCluster from '../components/MapCluster.vue'
import PageTopBar from '../components/PageTopBar.vue'
import DayNightToggle from '../components/DayNightToggle.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
// 全局持有 DOM 标注，避免切换样式造成重复挂载
const domMounted: Array<{ marker: mapboxgl.Marker; app: any; el: HTMLDivElement }> = []
const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
let markersData: PhotoMarker[] = []
const colorMode = useColorMode()
const toggle = colorMode.toggle
const mapTheme = ref<'day'|'night'>('day')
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
    } else {
      // 夜间沿用“宇宙”效果（深空+更强星空）
      m.setFog?.({ color: '#000000', 'high-color': '#0a0a14', 'space-color': '#000014', 'star-intensity': 0.25 })
    }
  } catch {}
}

function applyStyle(m: mapboxgl.Map) {
  if (mapTheme.value === 'night') m.setStyle('mapbox://styles/mapbox/dark-v11')
  else m.setStyle('mapbox://styles/mapbox/standard')
}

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
  // 由于容器改为 position: fixed + 100vh，初始化后主动触发一次尺寸同步
  try { requestAnimationFrame(() => { try { map!.resize() } catch {} }) } catch {}

  map.on('style.load', async () => {
    try { map!.resize() } catch {}
    applyFogAndPreset(map!)
    // Fine-tune fog for enhanced space aesthetics (方案2，减弱发光与蓝度)
    // 光轮范围：horizon-blend 
    // 发光强度：high-color 的 alpha
    // 背景蓝度：space-color
    // 星点：star-intensity
    try {
      if (mapTheme.value === 'day') {
        map!.setFog?.({
          color: 'rgba(235,242,255,0.28)',
          'high-color': 'rgba(120,170,240,0.12)',
          'space-color': '#0a1122',
          'horizon-blend': 0.06,
          'star-intensity': 0.35,
        })
      } else {
        map!.setFog?.({
          color: 'rgba(8,12,20,0.65)',
          'high-color': 'rgba(80,140,220,0.1)',
          'space-color': '#0a1122',
          'horizon-blend': 0.03,
          'star-intensity': 0.7,
        })
      }
    } catch {}
    applyLanguage(map!)

    const res = await fetch('/api/photos/locations')
    const list = await res.json()
    markersData = photosToMarkers(list)

    // DOM 标注容器（Mapbox Marker + 挂载的 Vue 应用）
    const clearMounted = () => {
      for (const m of domMounted) {
        try { m.marker.remove() } catch {}
        try { m.app.unmount() } catch {}
      }
      domMounted.length = 0
    }

    const updateMarkers = (clustered: (ClusterPoint & { properties: any })[], zoom: number) => {
      clearMounted()
      // 小的先渲染，大的最后渲染，保证大的在上层
      clustered.sort((a, b) => (a.properties.point_count || 1) - (b.properties.point_count || 1))
      for (const pt of clustered) {
        const el = document.createElement('div')
        el.className = 'map-marker'
        const isCluster = !!pt.properties.cluster
        const count = isCluster ? (pt.properties.point_count || pt.properties.clusteredPhotos?.length || 1) : 1
        const app = createApp(MapCluster, {
          marker: pt.properties.marker,
          isCluster,
          count,
          clusteredPhotos: pt.properties.clusteredPhotos,
          title: pt.properties.marker?.title,
          zoom,
          level: pt.properties.level || 0,
        })
        app.mount(el)

        // 点击聚合点：缩放到包含范围
        if (isCluster && pt.properties.clusteredPhotos?.length) {
          el.addEventListener('click', () => {
            const clustered = pt.properties.clusteredPhotos!
            const lngs = clustered.map((p) => p.longitude)
            const lats = clustered.map((p) => p.latitude)
            const minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
            const minLat = Math.min(...lats), maxLat = Math.max(...lats)
            const bounds = new mapboxgl.LngLatBounds([minLng, minLat], [maxLng, maxLat])
            map!.fitBounds(bounds, { padding: 80, duration: 600 })
          })
        }

        const m = new mapboxgl.Marker({ element: el, anchor: 'center' })
          .setLngLat(pt.geometry.coordinates as [number, number])
          .addTo(map!)
        domMounted.push({ marker: m, app, el })
      }
    }

    // 基于屏幕像素距离的层级聚合，直到稳定
    const clusterByPixel = (items: PhotoMarker[], pxThreshold = 50) => {
      type Node = { lon: number; lat: number; children: PhotoMarker[]; level: number }
      let nodes: Node[] = items.map((m) => ({ lon: m.longitude, lat: m.latitude, children: [m], level: 0 }))
      if (!map) return [] as any[]
      while (true) {
        const n = nodes.length
        if (n <= 1) break
        const pts = nodes.map((nd) => map!.project([nd.lon, nd.lat]))
        // 并查集合并距离阈值内的点
        const parent = new Array(n).fill(0).map((_, i) => i)
        const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
        const uni = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra }
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const dx = pts[i].x - pts[j].x
            const dy = pts[i].y - pts[j].y
            if (Math.hypot(dx, dy) < pxThreshold) uni(i, j)
          }
        }
        const groups = new Map<number, number[]>()
        for (let i = 0; i < n; i++) {
          const r = find(i)
          if (!groups.has(r)) groups.set(r, [])
          groups.get(r)!.push(i)
        }
        // 如果没有产生合并则停止
        if ([...groups.values()].every((arr) => arr.length === 1)) break
        // 生成新一层节点
        const next: Node[] = []
        for (const arr of groups.values()) {
          if (arr.length === 1) { next.push(nodes[arr[0]]); continue }
          const mergedChildren: PhotoMarker[] = []
          let sumLon = 0, sumLat = 0, maxLevel = 0
          for (const idx of arr) {
            const nd = nodes[idx]
            sumLon += nd.lon; sumLat += nd.lat
            mergedChildren.push(...nd.children)
            if (nd.level > maxLevel) maxLevel = nd.level
          }
          const centerLon = sumLon / arr.length
          const centerLat = sumLat / arr.length
          next.push({ lon: centerLon, lat: centerLat, children: mergedChildren, level: maxLevel + 1 })
        }
        nodes = next
      }
      // 输出为 ClusterPoint 列表
      const out: (ClusterPoint & { properties: any })[] = nodes.map((nd) => {
        const isCluster = nd.children.length > 1
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [nd.lon, nd.lat] },
          properties: {
            cluster: isCluster || undefined,
            point_count: nd.children.length,
            point_count_abbreviated: String(nd.children.length),
            marker: nd.children[0],
            clusteredPhotos: isCluster ? nd.children : undefined,
            level: nd.level,
          },
        }
      })
      return out
    }

    const computeAndUpdate = () => {
      const z = map!.getZoom()
      const clustered = clusterByPixel(markersData, 50)
      updateMarkers(clustered as any, z)
    }

    computeAndUpdate()
    map!.on('zoomend', computeAndUpdate)
  })

  // Watchers
  watch(mapTheme, () => { if (map) applyStyle(map) })
  watch(lang, () => { if (map) applyLanguage(map) })
  // 跟随全局主题切换地图样式
  watch(colorMode.value, (v) => { mapTheme.value = (v === 'dark') ? 'night' : 'day' })
})

onBeforeUnmount(() => {
  for (const m of domMounted) {
    try { m.marker.remove() } catch {}
    try { m.app.unmount() } catch {}
  }
  domMounted.length = 0
  map?.remove()
  map = null
})
</script>

<style scoped>
.page { min-height: 100%; background: transparent; }
.main { padding-top: 64px; background: transparent; /* 让文本内容不被固定顶栏遮住，且不遮盖地图 */ }
.map {
  position: fixed;
  inset: 0; /* top:0; right:0; bottom:0; left:0; */
  width: 100%;
  height: 100vh; /* 地图铺满整个视口，确保顶栏背后有内容可被模糊 */
  z-index: 0;
}
.tip { position: relative; z-index: 21; padding: 12px 16px; color: #c60; }
</style>
