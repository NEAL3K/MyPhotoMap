import { createApp, h, reactive, type App } from 'vue'
import mapboxgl from 'mapbox-gl'
import MapCluster from '../components/MapCluster.vue'
import type { PhotoMarker } from './clustering'

// 足迹页气泡标注的复用池。
// 每个槽位是一个 Marker + 一个挂着 MapCluster 的小 Vue 应用，只在池子不够用时才新建；
// 更新时按聚合的身份（成员里最小、最大的照片 id + 成员数）做 diff：
//   身份不变的气泡原地保留，只改位置和缩放相关的尺寸；
//   消失的气泡从地图上摘下放回池子；新出现的气泡从池子里取一个槽位换上数据。

export interface MarkerItem {
  key: string
  lngLat: [number, number]
  marker: PhotoMarker
  photos: PhotoMarker[] // 气泡包含的全部照片（单张时只有它自己）
  isCluster: boolean
  count: number
  level: number
}

interface ClusterProps {
  marker?: PhotoMarker
  isCluster: boolean
  count: number
  clusteredPhotos?: PhotoMarker[]
  title?: string
  zoom: number
}

interface Slot {
  el: HTMLDivElement
  marker: mapboxgl.Marker
  app: App
  props: ClusterProps
  item: MarkerItem | null
  onMap: boolean
  reset: () => void
}

export function createMarkerPool(bind: (button: HTMLButtonElement, read: () => MarkerItem | null) => () => void) {
  const active = new Map<string, Slot>()
  const free: Slot[] = []
  let occludedOpacity = 1 // 新建的槽位沿用当前值

  const newSlot = (): Slot => {
    const el = document.createElement('div')
    el.className = 'map-marker'
    const props = reactive<ClusterProps>({ isCluster: false, count: 1, zoom: 1 })
    const app = createApp({ render: () => h(MapCluster, props) })
    app.mount(el)
    // 默认 occludedOpacity: 1 关闭 Mapbox 的「被地形遮挡就淡成 0.2」：Standard 样式默认开着地形（低缩放时起伏为 0），
    // 标记落在画面中心（相机正下方）时，「到相机距离 < 到标记距离 × 0.9」会因舍入误差被误判为遮挡。
    // 3D 地形开启且近地倾斜浏览时才由 setOccludedOpacity 调低，让山体背面的气泡变虚
    const marker = new mapboxgl.Marker({ element: el, anchor: 'center', occludedOpacity })
    // Mapbox 给标记外层加上图像语义，实际读屏入口是内层按钮。
    el.removeAttribute('aria-label')
    el.setAttribute('role', 'presentation')
    const reset = bind(el.querySelector('button')!, () => slot.item)
    const slot: Slot = { el, marker, app, props, item: null, onMap: false, reset }
    return slot
  }

  const fill = (slot: Slot, it: MarkerItem, zoom: number) => {
    if (slot.item) slot.reset()
    slot.item = it
    slot.props.marker = it.marker
    slot.props.isCluster = it.isCluster
    slot.props.count = it.count
    slot.props.clusteredPhotos = it.isCluster ? it.photos : undefined
    slot.props.title = it.marker.title
    slot.props.zoom = zoom
    // 小的在下、大的在上
    slot.el.style.zIndex = String(it.count)
  }

  const release = (slot: Slot) => {
    slot.reset()
    if (slot.onMap) { slot.marker.remove(); slot.onMap = false }
    slot.item = null
    free.push(slot)
  }

  const update = (map: mapboxgl.Map, items: MarkerItem[], zoom: number) => {
    const next = new Set(items.map((it) => it.key))
    for (const [key, slot] of active) {
      if (!next.has(key)) { active.delete(key); release(slot) }
    }
    for (const it of items) {
      let slot = active.get(it.key)
      if (slot) {
        const old = slot.item!
        // 张数和首尾编号相同，中间成员或缩略图也可能已变。
        if (it.photos.some((p, i) => old.photos[i] !== p)) fill(slot, it, zoom)
        else if (slot.props.zoom !== zoom) slot.props.zoom = zoom
        if (old.lngLat[0] !== it.lngLat[0] || old.lngLat[1] !== it.lngLat[1]) slot.marker.setLngLat(it.lngLat)
        slot.item = it
        continue
      }
      slot = free.pop() ?? newSlot()
      fill(slot, it, zoom)
      slot.marker.setLngLat(it.lngLat)
      if (!slot.onMap) { slot.marker.addTo(map); slot.onMap = true }
      active.set(it.key, slot)
    }
  }

  // 切换「被地形挡住时的透明度」：只在值变化时才逐个更新现有气泡，调用方可以放心在每次视角变化时调用
  const setOccludedOpacity = (value: number) => {
    if (value === occludedOpacity) return
    occludedOpacity = value
    for (const slot of active.values()) slot.marker.setOccludedOpacity(value)
    for (const slot of free) slot.marker.setOccludedOpacity(value)
  }

  // 换地图实例（语言切换重建）时先全部摘下，下次 update 会挂到新地图上
  const detachAll = () => {
    for (const slot of active.values()) release(slot)
    active.clear()
  }

  const destroy = () => {
    detachAll()
    for (const slot of free) {
      try { slot.app.unmount() } catch { /* 忽略 */ }
    }
    free.length = 0
  }

  return { update, setOccludedOpacity, detachAll, destroy }
}
