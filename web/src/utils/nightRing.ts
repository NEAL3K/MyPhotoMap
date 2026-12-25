import type { PhotoMarker } from './clustering'
import type { NightLight } from './nightLights'
import { takenMs } from './localDay'

export const RING_RADIUS = 48
export type Pixel = { x: number; y: number }
export type Hit = Pixel & { light: NightLight; spot: boolean }

// 地图不动时只要查询相邻九格。按光点中心判定，边界算在圈内。
export function indexSpots(hits: Hit[]) {
  const bins = new Map<string, Hit[]>()
  const cell = (n: number) => Math.floor(n / RING_RADIUS)
  for (const h of hits) {
    const key = cell(h.x) + ',' + cell(h.y)
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key)!.push(h)
  }
  return ({ x, y }: Pixel) => {
    const selected: Hit[] = []
    const cx = cell(x), cy = cell(y)
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        for (const h of bins.get(i + ',' + j) ?? []) {
          if ((h.x - x) ** 2 + (h.y - y) ** 2 <= RING_RADIUS ** 2) selected.push(h)
        }
      }
    }
    return selected
  }
}

export function ringGroup(hits: Hit[], previous: PhotoMarker[] = []) {
  const unique = new Map<string, PhotoMarker>()
  const names = new Map<string, number>()
  const covers: PhotoMarker[] = []
  for (const { light } of hits) {
    for (const p of light.photos) {
      if (unique.has(p.id)) continue
      unique.set(p.id, p)
      const place = p.locationName?.trim() || p.city?.trim()
      if (place) names.set(place, (names.get(place) ?? 0) + 1)
    }
    if (light.photos.length) covers.push(light.photos[0])
  }
  let name = '', most = 0
  for (const [place, n] of names) {
    if (n > most || (n === most && place < name)) { name = place; most = n }
  }
  const photos = [...unique.values()]
  // 优先保留原来的格位，空位先从不同光点取图。
  const size = photos.length >= 4 ? 4 : Math.min(1, photos.length)
  const thumbs = Array.from({ length: size }, (_, i) => unique.get(previous[i]?.id))
  const used = new Set(thumbs.map(p => p?.id))
  for (const list of [previous, covers, photos]) {
    for (const p of list) {
      const slot = thumbs.indexOf(undefined)
      if (slot < 0) break
      if (unique.has(p.id) && !used.has(p.id)) {
        thumbs[slot] = unique.get(p.id)
        used.add(p.id)
      }
    }
  }
  return { name, photos, count: photos.length, thumbs: thumbs as PhotoMarker[] }
}

export function chronological(photos: PhotoMarker[]) {
  return photos.map(p => ({ p, t: takenMs(p) ?? Infinity }))
    .sort((a, b) => a.t - b.t || a.p.id.localeCompare(b.p.id)).map(entry => entry.p)
}
