import type { LatLng } from '../../../utils/placesApi'

/** Standard 的 poi featureset 已经本地化。普通矢量图层也可能同时提供多种语言。 */
export function renderedPoi(features: readonly {
  geometry: { type: string; coordinates?: unknown }
  properties?: Record<string, unknown> | null
}[], lang: 'zh' | 'en'): (LatLng & { name: string }) | null {
  for (const { geometry, properties: p } of features) {
    if (!p || geometry.type !== 'Point' || !Array.isArray(geometry.coordinates)) continue
    const [lng, lat] = geometry.coordinates
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue
    const keys = lang === 'zh' ? ['name_zh-Hans', 'name_zh', 'name:zh', 'name'] : ['name_en', 'name:en', 'name']
    for (const key of keys) {
      const name = p[key]
      if (typeof name === 'string' && name.trim()) return { name: name.trim(), lat, lng: Math.abs(lng) <= 180 ? lng : ((lng + 540) % 360) - 180 }
    }
  }
  return null
}
