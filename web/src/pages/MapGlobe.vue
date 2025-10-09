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
import { onMounted, onBeforeUnmount, ref, watch, createApp } from 'vue'
import { RouterLink } from 'vue-router'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useColorMode } from '../composables/colorMode'
import { photosToMarkers, type ClusterPoint, type PhotoMarker } from '../utils/clustering'
import MapCluster from '../components/MapCluster.vue'

const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
// 全局持有 DOM 标注，避免切换样式造成重复挂载
const domMounted: Array<{ marker: mapboxgl.Marker; app: any; el: HTMLDivElement }> = []
const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
let markersData: PhotoMarker[] = []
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
