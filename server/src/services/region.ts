import { iso1A2Code } from '@rapideditor/country-coder'
import { HK_RINGS, MO_RINGS, type Ring } from './hkMacauBoundary'

/**
 * 坐标属于哪个地区、该用哪套地图服务。查询地名、远处景点、用量估算、回填脚本都用这里，不要各写一份。
 *
 * country-coder 按国家级返回时，香港、澳门是 CN，所以港澳另外判断；它自带的港澳边界很粗
 * （会把珠海湾仔沿岸、深圳河北岸的一些地方划进去），因此港澳用单独的边界数据。
 * 其他地区仍按国家级判断（台湾是 TW，关岛是 US）。
 */

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function regionCode(lat: number, lng: number): string | null {
  if (HK_RINGS.some((r) => inRing(lng, lat, r))) return 'HK'
  if (MO_RINGS.some((r) => inRing(lng, lat, r))) return 'MO'
  return iso1A2Code([lng, lat]) ?? null
}

/** 中国大陆用高德；其他地区（含港澳台）用 Mapbox + Google */
export const usesAmap = (lat: number, lng: number): boolean => regionCode(lat, lng) === 'CN'
