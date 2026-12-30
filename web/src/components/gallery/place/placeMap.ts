import { inject, onBeforeUnmount, provide, shallowRef, watchEffect, type InjectionKey, type Ref, type ShallowRef } from 'vue'
import type { LatLng } from '../../../utils/placesApi'
import type { Map as MapboxMap } from 'mapbox-gl'

/**
 * 「地点」界面里的地图：Mapbox 按创建次数计费，所以整个界面只建一个，
 * 各个标签页用 usePlaceMap 说明放在哪、显示什么，切换时把同一个地图挪过去
 */
export interface PlaceMapView {
  /** 换了地点时变化：视野重新对准；只是拖动图钉、改半径不用变 */
  key: string
  point: LatLng
  draggable: boolean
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
