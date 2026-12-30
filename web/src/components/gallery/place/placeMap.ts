import { inject, onBeforeUnmount, provide, shallowRef, watchEffect, type InjectionKey, type Ref, type ShallowRef } from 'vue'
import type { LatLng } from '../../../utils/placesApi'
import type { Map as MapboxMap } from 'mapbox-gl'
import { curtainCover } from './curtain'

/**
 * 「地点」界面里的地图：Mapbox 按创建次数计费，所以整个界面只建一个，
 * 各个标签页用 usePlaceMap 说明放在哪、显示什么，切换时把同一个地图挪过去
 */
export interface PlaceMapView {
  /** 换了地点时变化：视野重新对准；只是拖动图钉、改半径不用变 */
  key: string
  point: LatLng
  draggable: boolean
  /** 整块地图都露着，下面没有盖照片 */
  bare?: boolean
  /** false = 只显示地图，不画图钉 */
  pin?: boolean
  /** 自行管理视野和本地图层；切换页签或销毁地图前解除绑定。 */
  onMap?: (map: MapboxMap | null) => void
  /** 米；有值时画出圆和调节半径的圆点 */
  radius?: number
  dots?: (LatLng & { excluded?: boolean; dim?: boolean })[]
  markers?: (LatLng & { name: string; label: string; active: boolean })[]
  original?: LatLng
  onReset?: () => void
  onPoi?: (p: LatLng, name: string) => void
  onMove?: (p: LatLng) => void
  onRadius?: (r: number) => void
}

type Slot = { center: ShallowRef<LatLng | null>; host: ShallowRef<HTMLElement | null>; view: ShallowRef<PlaceMapView | null> }
const KEY: InjectionKey<Slot> = Symbol('place-map')

export function providePlaceMap(): Slot {
  const slot: Slot = { center: shallowRef(null), host: shallowRef(null), view: shallowRef(null) }
  provide(KEY, slot)
  return slot
}

export function useSearchPoint() {
  const slot = inject(KEY)!
  return () => slot.center.value ?? slot.view.value?.point
}

export function usePlaceMap(host: Ref<HTMLElement | null>, view: () => PlaceMapView | null, slot: Slot = inject(KEY)!) {
  watchEffect(() => {
    if (!host.value) return
    slot.host.value = host.value
    const next = view()
    if (next?.key !== slot.view.value?.key) slot.center.value = null
    slot.view.value = next
  }, { flush: 'post' })
  onBeforeUnmount(() => {
    if (slot.host.value !== host.value) return
    slot.host.value = null
    slot.view.value = null
  })
}

/** 地图下面被照片盖住的高度，写进地图的 padding：对准和按中心查附近都用露出来的那部分 */
export const mapPadding = (map: MapboxMap, view: PlaceMapView | null) =>
  ({ top: 0, left: 0, right: 0, bottom: view?.bare ? 0 : curtainCover(map.getContainer().clientHeight) })

const mercatorY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)
/** 让这些点都落在露出来的那部分里，四周留 margin */
export function fitVisible(map: MapboxMap, points: LatLng[], opts: { margin: number; maxZoom: number; duration: number }) {
  const xs = points.map(p => (p.lng + 180) / 360), ys = points.map(p => mercatorY(p.lat))
  const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys)
  const padding = map.getPadding()
  const box = map.getContainer()
  const room = (size: number) => size - 2 * Math.min(opts.margin, size / 4)
  // 缩放级别 0 时整个世界宽 512px
  const zoom = Math.log2(Math.min(room(box.clientWidth) / (x2 - x1), room(box.clientHeight - (padding.bottom ?? 0)) / (y2 - y1)) / 512)
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (y1 + y2)))) * 180) / Math.PI
  map.easeTo({ center: [((x1 + x2) / 2) * 360 - 180, lat], zoom: Math.min(opts.maxZoom, zoom), duration: opts.duration })
}
