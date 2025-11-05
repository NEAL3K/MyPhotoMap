<template>
  <div class="page">
    <PageTopBar v-model:mapTheme="mapTheme" v-model:lang="lang" title="世界足迹" />
    <main class="main">
      <div v-if="!token" class="tip">需要设置 VITE_MAPBOX_TOKEN 才能加载 Mapbox 地图。</div>
      <div ref="mapEl" class="map"></div>
    </main>
    <DayNightToggle small :disabled="isMapAnimating" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, createApp } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../composables/useMapCommon'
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
const { colorMode, mapTheme, lang, applyStyle, applyLanguage, applyFog, setupMapWatchers, createMapboxMap } = useMapCommon()

// 地图动画状态标志
const isMapAnimating = ref(false)
// 聚合和标记点管理函数（提取到外部作用域以便复用）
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

    // 点击标记点：缩放到包含范围
    el.addEventListener('click', () => {
      const photos = isCluster && pt.properties.clusteredPhotos?.length
        ? pt.properties.clusteredPhotos
        : [pt.properties.marker]

      const lngs = photos.map((p) => p.longitude)
      const lats = photos.map((p) => p.latitude)
      let minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
      let minLat = Math.min(...lats), maxLat = Math.max(...lats)

      const MIN_LNG_SPAN = 0.001
      const MIN_LAT_SPAN = 0.001

      const lngSpan = maxLng - minLng
      const latSpan = maxLat - minLat

      if (lngSpan < MIN_LNG_SPAN) {
        const center = (minLng + maxLng) / 2
        minLng = center - MIN_LNG_SPAN / 2
        maxLng = center + MIN_LNG_SPAN / 2
      }

      if (latSpan < MIN_LAT_SPAN) {
        const center = (minLat + maxLat) / 2
        minLat = center - MIN_LAT_SPAN / 2
        maxLat = center + MIN_LAT_SPAN / 2
      }

      const bounds = new mapboxgl.LngLatBounds([minLng, minLat], [maxLng, maxLat])

      isMapAnimating.value = true

      map!.once('moveend', () => {
        isMapAnimating.value = false
        if (map) applyStyle(map)
      })

      map!.fitBounds(bounds, { padding: 80, duration: 1000 })
    })

    const m = new mapboxgl.Marker({ element: el, anchor: 'center' })
      .setLngLat(pt.geometry.coordinates as [number, number])
      .addTo(map!)
    domMounted.push({ marker: m, app, el })
  }
}

// 基于屏幕像素距离的层级聚合
const clusterByPixel = (items: PhotoMarker[], pxThreshold = 50) => {
  type Node = { lon: number; lat: number; children: PhotoMarker[]; level: number }
  let nodes: Node[] = items.map((m) => ({ lon: m.longitude, lat: m.latitude, children: [m], level: 0 }))
  if (!map) return [] as any[]
  while (true) {
    const n = nodes.length
    if (n <= 1) break
    const pts = nodes.map((nd) => map!.project([nd.lon, nd.lat]))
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
    if ([...groups.values()].every((arr) => arr.length === 1)) break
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
  if (!map) return
  const z = map.getZoom()
  const clustered = clusterByPixel(markersData, 50)
  updateMarkers(clustered as any, z)
}

onMounted(async () => {
  if (!mapEl.value || !token) return
  mapboxgl.accessToken = token
  try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch {}

  // 使用统一的地图创建函数，只有语言必须配置
  map = createMapboxMap(mapboxgl, mapEl.value, lang.value)

  // 由于容器改为 position: fixed + 100vh，初始化后主动触发一次尺寸同步
  try { requestAnimationFrame(() => { try { map!.resize() } catch {} }) } catch {}

  map.on('style.load', async () => {
    try { map!.resize() } catch { }
    applyFog(map!)
    applyLanguage(map!)

    const res = await fetch('/api/photos/locations')
    const list = await res.json()
    markersData = photosToMarkers(list)

    computeAndUpdate()
    map!.on('zoomend', computeAndUpdate)
  })

  // 主题监听（语言监听需要特殊处理，见下方）
  setupMapWatchers(() => map)
  
  // 语言切换监听：由于 Standard 样式需要重建地图，单独处理
  watch(lang, async (newLang, oldLang) => {
    if (!map || !mapEl.value || newLang === oldLang) return

    // 保存当前相机状态
    const center = map.getCenter()
    const zoom = map.getZoom()
    const bearing = map.getBearing()
    const pitch = map.getPitch()

    // 清理旧地图
    clearMounted()
    map.remove()

    // 使用统一的地图创建函数，传入保存的相机状态
    map = createMapboxMap(mapboxgl, mapEl.value, newLang, {
      center: [center.lng, center.lat],
      zoom: zoom,
      bearing: bearing,
      pitch: pitch,
    })

    // 等待新地图加载完成
    map.on('style.load', async () => {
      try { map!.resize() } catch { }
      applyFog(map!)

      // 重新添加标记点（markersData 已经加载，直接使用）
      computeAndUpdate()
      map!.on('zoomend', computeAndUpdate)
    })
  })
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
