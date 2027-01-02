import { photoCountText } from '../composables/uiText'
// 足迹页「夜景」底图的灯光：把照片按城市合并成灯，并给出地图图层的样式。
// 只放不依赖地图实例的纯逻辑；挂图层、悬停和点击在 MapGlobe.vue 里。

import type {
  BackgroundLayerSpecification, CircleLayerSpecification, ExpressionSpecification, FillLayerSpecification,
  LineLayerSpecification, SymbolLayerSpecification,
} from 'mapbox-gl'
import { distanceMeters } from './photoPoint'
import { takenMs } from './localDay'
import type { PhotoMarker } from './clustering'

export interface NightLight {
  name: string // 悬停显示的地名；没有地名时为 ''
  count: number
  lngLat: [number, number]
  photos: PhotoMarker[]
}

/** 同一座城市里，离灯超过这个距离（公里）的照片另起一盏：市区只有一盏，自驾路线连成一串 */
export const LIGHT_RADIUS_KM = 40

/** 灯光淡出、位置光点淡入的缩放区间；低动效时在中点直接切换 */
export const FADE_START = 8
export const FADE_END = 9
export const FADE_MID = (FADE_START + FADE_END) / 2

/** 点灯后的落点范围：最低已经完全变成位置光点，最高停在街区一级 */
export const LANDING_MIN_ZOOM = 9.3
export const LANDING_MAX_ZOOM = 14

// 视口太窄或范围太大时回到灯心。即使无法取景，落点也已是位置光点。
export function lightDestination<T>(fit: { center?: T; zoom?: number } | undefined | null, fallback: NightLight['lngLat']) {
  if (fit?.center != null && fit.zoom != null && Number.isFinite(fit.zoom) && fit.zoom >= LANDING_MIN_ZOOM) {
    return { center: fit.center, zoom: fit.zoom }
  }
  return { center: fallback, zoom: LANDING_MIN_ZOOM }
}

const DEG = Math.PI / 180
const EARTH_KM = 6371
const CELL_DEG = 0.05 // 找照片最密处用的小格，约 5 公里

function distanceKm(a: [number, number], b: [number, number]): number {
  return distanceMeters({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) / 1000
}

/**
 * 灯用的城市名。日本的地名查到的是区：「大阪市中央区」归到「大阪市」；
 * 前面不带市名的区只有东京 23 区，归到「东京」
 */
export function lightCity(p: Pick<PhotoMarker, 'city' | 'country'>): string {
  const city = p.city?.trim() ?? ''
  if (p.country?.trim() !== '日本' || !city.endsWith('区')) return city
  const i = city.indexOf('市')
  return i > 0 ? city.slice(0, i + 1) : '东京'
}

/** 没有城市名时，这盏灯的照片都在同一个地点就用地点名 */
function lightName(city: string, photos: PhotoMarker[]): string {
  if (city) return city
  const first = photos[0].locationName?.trim() ?? ''
  return photos.every((p) => (p.locationName?.trim() ?? '') === first) ? first : ''
}

const mean = (list: PhotoMarker[]): [number, number] => [
  list.reduce((s, p) => s + p.longitude, 0) / list.length,
  list.reduce((s, p) => s + p.latitude, 0) / list.length,
]

/** 一座城市的照片分成几盏灯：每次在剩下的照片最密的小格放一盏，收走附近的照片 */
function splitCity(city: string, photos: PhotoMarker[]): NightLight[] {
  const cells = new Map<string, PhotoMarker[]>()
  for (const p of photos) {
    const key = `${Math.floor(p.longitude / CELL_DEG)}:${Math.floor(p.latitude / CELL_DEG)}`
    const cell = cells.get(key)
    if (cell) cell.push(p)
    else cells.set(key, [p])
  }
  // 一次排好序即可：格子只会被前面的灯收走一部分，剩下的仍以原来的疏密为准
  const seeds = [...cells.values()].sort((a, b) => b.length - a.length)
  const lights: NightLight[] = []
  let rest = photos
  const left = new Set(photos)
  for (const cell of seeds) {
    const seed = cell.filter((p) => left.has(p))
    if (!seed.length) continue
    const lngLat = mean(seed)
    const near: PhotoMarker[] = []
    const far: PhotoMarker[] = []
    for (const p of rest) (distanceKm(lngLat, [p.longitude, p.latitude]) <= LIGHT_RADIUS_KM ? near : far).push(p)
    for (const p of near) left.delete(p)
    rest = far
    lights.push({ name: lightName(city, near), count: near.length, lngLat, photos: near })
  }
  return lights
}

/** 全部照片合并成灯，张数少的在前（画在下面） */
export function buildLights(markers: PhotoMarker[]): NightLight[] {
  const cities = new Map<string, { city: string; photos: PhotoMarker[] }>()
  for (const p of markers) {
    const city = lightCity(p)
    const key = `${p.country?.trim() ?? ''}|${city}`
    const entry = cities.get(key)
    if (entry) entry.photos.push(p)
    else cities.set(key, { city, photos: [p] })
  }
  return [...cities.values()].flatMap((c) => splitCity(c.city, c.photos)).sort((a, b) => a.count - b.count)
}

// 以编号最小的照片为固定中心。球面直角坐标分桶，跨格、跨日期变更线也能找到近邻。
export function buildSpots(markers: PhotoMarker[]): NightLight[] {
  const size = 0.005 // 公里
  const r = EARTH_KM / size
  // y、z 的绝对值不超过 r + 1，留出相邻格的空间后仍能用安全整数作键。
  const stride = 2 * Math.ceil(r) + 5
  const bins = new Map<number, Map<number, NightLight[]>>()
  const spots: NightLight[] = []
  for (const p of [...markers].sort((a, b) => a.id.localeCompare(b.id))) {
    const lat = p.latitude * DEG, lon = p.longitude * DEG
    const x = Math.floor(Math.cos(lat) * Math.cos(lon) * r)
    const y = Math.floor(Math.cos(lat) * Math.sin(lon) * r)
    const z = Math.floor(Math.sin(lat) * r)
    const key = y * stride + z
    const own = bins.get(x)?.get(key)
    // 只有与固定中心重合才能直接复用。普通成员附近以后可能出现更近的中心。
    let nearest = own?.find(s => s.lngLat[0] === p.longitude && s.lngLat[1] === p.latitude)
    if (!nearest) {
      const lngLat: [number, number] = [p.longitude, p.latitude]
      let best = size
      for (let i = x - 1; i <= x + 1; i++) {
        const plane = bins.get(i)
        if (!plane) continue
        for (let j = y - 1; j <= y + 1; j++) {
          for (let k = z - 1; k <= z + 1; k++) {
            const candidates = plane.get(j * stride + k)
            if (!candidates) continue
            for (const spot of candidates) {
              const d = distanceKm(spot.lngLat, lngLat)
              if (d <= best) { best = d; nearest = spot }
            }
          }
        }
      }
      if (!nearest) {
        nearest = { lngLat, photos: [], count: 0, name: '' }
        if (own) own.push(nearest)
        else {
          if (!bins.has(x)) bins.set(x, new Map())
          bins.get(x)!.set(key, [nearest])
        }
        spots.push(nearest)
      }
    }
    nearest.photos.push(p)
    nearest.count++
  }
  for (const spot of spots) {
    if (spot.count > 1) {
      spot.photos = spot.photos.map(p => ({ p, time: takenMs(p) ?? Infinity }))
        .sort((a, b) => a.time - b.time).map(entry => entry.p)
    }
    spot.name = spot.photos.find(p => p.locationName?.trim())?.locationName?.trim() || ''
  }
  return spots
}

export const lightLabel = (l: Pick<NightLight, 'name' | 'count'>): string => {
  const count = photoCountText(l.count)
  return l.name ? `${l.name} · ${count}` : count
}

/** 张数换成 0–1 的强度：取对数压住差距，1 张为 0，2000 张以上为 1 */
export const lightStrength = (count: number): number => Math.min(1, Math.log10(Math.max(1, count)) / Math.log10(2000))

export function lightsGeoJSON(lights: NightLight[]) {
  return {
    type: 'FeatureCollection' as const,
    features: lights.map((l) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: l.lngLat },
      properties: { s: lightStrength(l.count) },
    })),
  }
}

/** 当前缩放下灯光还剩多少（1 = 全是灯光，0 = 全是位置光点） */
export function lightsShare(zoom: number, lowMotion: boolean): number {
  if (lowMotion) return zoom < FADE_MID ? 1 : 0
  return Math.min(1, Math.max(0, (FADE_END - zoom) / (FADE_END - FADE_START)))
}

// —— 地图图层 ——

export const LIGHTS_SOURCE_ID = 'night-lights'

const s: ExpressionSpecification = ['get', 's']
const byStrength = (weak: number, strong: number): ExpressionSpecification => ['+', weak, ['*', strong - weak, s]]
// 远看缩小，避免密集地区糊成一片
const radius = (weak: number, strong: number): ExpressionSpecification => [
  'interpolate', ['linear'], ['zoom'],
  1, byStrength(weak * 0.6, strong * 0.45),
  4, byStrength(weak, strong * 0.8),
  8, byStrength(weak * 1.4, strong * 1.5),
]
// 亮度写进颜色的透明度；图层不透明度只管淡入淡出，这样改它不用重算每盏灯
const color = (rgb: string, weak: number, strong: number): ExpressionSpecification => [
  'interpolate', ['linear'], s, 0, `rgba(${rgb}, ${weak})`, 1, `rgba(${rgb}, ${strong})`,
]

const layer = (id: string, paint: CircleLayerSpecification['paint']): CircleLayerSpecification => ({
  id,
  type: 'circle',
  source: LIGHTS_SOURCE_ID,
  slot: 'top',
  maxzoom: FADE_END,
  // 自发光，不被夜间光照压暗
  paint: { 'circle-emissive-strength': 1, 'circle-opacity': 0, ...paint },
})

/** 由外到内：橙黄光晕、暖黄光团、偏白灯芯 */
export const LIGHT_LAYERS: readonly CircleLayerSpecification[] = [
  layer('night-lights-halo', { 'circle-radius': radius(9, 38), 'circle-color': color('255, 150, 50', 0.32, 0.55), 'circle-blur': 1 }),
  layer('night-lights-glow', { 'circle-radius': radius(4.5, 15), 'circle-color': color('255, 190, 90', 0.6, 0.9), 'circle-blur': 0.9 }),
  layer('night-lights-core', { 'circle-radius': radius(1.7, 4.2), 'circle-color': color('255, 244, 218', 0.95, 1), 'circle-blur': 0.35 }),
]

export const SPOTS_SOURCE_ID = 'night-spots'
export const SPOT_LAYERS: CircleLayerSpecification[] = LIGHT_LAYERS.map((l, i) => ({
  ...l, id: l.id.replace('lights', 'spots'), source: SPOTS_SOURCE_ID,
  minzoom: FADE_START, maxzoom: 24,
  paint: { ...l.paint, 'circle-radius': [byStrength(9, 17), byStrength(4, 8), byStrength(1.6, 3)][i] },
}))

export const NIGHT_PLACES_SOURCE_ID = 'night-places'
export const NIGHT_PLACES_SOURCE = { type: 'vector' as const, url: 'mapbox://mapbox.mapbox-streets-v8' }
export const NIGHT_RELIEF_SOURCE_ID = 'night-relief'
export const NIGHT_RELIEF_SOURCE = { type: 'vector' as const, url: 'mapbox://mapbox.mapbox-terrain-v2' }

// 有争议的地名和边界按地区分了几份，只取一份，与标准样式的默认取法一致，避免重复
const ONE_WORLDVIEW: ExpressionSpecification = ['match', ['get', 'worldview'], ['all', 'US'], true, false]

/**
 * 夜景的陆地和水面，各用一种颜色盖住样式自带的地表。
 * 自带的植被会按类别变色，冰雪固定是白色，都不能用样式配置改成同一种颜色；
 * 放在 bottom 插槽：盖住地表，不盖河流。
 * 盖色会连山体明暗一起盖掉，拉近后补一层很淡的，3D 地形才看得出起伏；自带国界的底线颜色改不了、偏亮，也另画
 */
export const NIGHT_GROUND_LAYERS: readonly (BackgroundLayerSpecification | FillLayerSpecification | LineLayerSpecification)[] = [
  {
    id: 'night-land',
    type: 'background',
    slot: 'bottom',
    paint: { 'background-color': 'rgb(17, 27, 48)', 'background-emissive-strength': 1 },
  },
  {
    id: 'night-relief',
    type: 'fill',
    source: NIGHT_RELIEF_SOURCE_ID,
    'source-layer': 'hillshade',
    slot: 'bottom',
    minzoom: 5,
    paint: {
      'fill-color': ['match', ['get', 'class'], 'shadow', 'rgba(2, 5, 14, 0.22)', 'rgba(130, 160, 220, 0.05)'],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0, 7, 1, 14, 1, 16, 0],
      'fill-emissive-strength': 1,
      'fill-antialias': false,
    },
  },
  {
    id: 'night-water',
    type: 'fill',
    source: NIGHT_PLACES_SOURCE_ID,
    'source-layer': 'water',
    slot: 'bottom',
    paint: { 'fill-color': 'rgb(5, 10, 24)', 'fill-emissive-strength': 1, 'fill-antialias': false },
  },
  {
    id: 'night-roads', type: 'line', source: NIGHT_PLACES_SOURCE_ID, 'source-layer': 'road',
    slot: 'middle', minzoom: FADE_START,
    filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'street', 'street_limited']]],
    paint: {
      'line-color': '#859ac2', 'line-emissive-strength': 1,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], FADE_START, 0, 12, 0.17],
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.45, 16, 1.2],
    },
  },
  {
    id: 'night-borders',
    type: 'line',
    source: NIGHT_PLACES_SOURCE_ID,
    'source-layer': 'admin',
    slot: 'bottom',
    filter: ['all', ONE_WORLDVIEW, ['==', ['get', 'maritime'], 'false'], ['<=', ['get', 'admin_level'], ['step', ['zoom'], 0, 4, 1]]],
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': ['match', ['get', 'admin_level'], 0, 'rgb(58, 76, 112)', 'rgb(34, 47, 76)'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 8, 1.4],
      // 有争议的边界画虚线
      'line-dasharray': ['match', ['get', 'disputed'], 'true', ['literal', [2, 2]], ['literal', [1]]],
      'line-emissive-strength': 1,
    },
  },
]

/** 夜景的地点文字：远看只有国家名，拉近后逐步加上主要城市；放在灯的下方，不压住灯芯。语言跟随地图 */
export const NIGHT_PLACES_LAYER: SymbolLayerSpecification = {
  id: 'night-places',
  type: 'symbol',
  source: NIGHT_PLACES_SOURCE_ID,
  'source-layer': 'place_label',
  slot: 'top',
  filter: ['all',
    ONE_WORLDVIEW,
    ['match', ['get', 'class'],
      ['country', 'disputed_country'], ['<', ['zoom'], 6],
      'settlement', ['<=', ['get', 'symbolrank'], ['step', ['zoom'], 0, 3.5, 6, 4.5, 8, 6, 10, 7.5, 12, 9, 15]],
      false]],
  layout: {
    // Streets v8 的 name 已由地图语言本地化，缺失时用当地名称。
    'text-field': ['coalesce', ['get', 'name'], ['get', 'name_local'], ''],
    'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
    'text-size': ['interpolate', ['linear'], ['zoom'], 2, 11, 6, 13, 10, 15],
    'text-anchor': 'top',
    'text-offset': [0, 0.9],
    'text-letter-spacing': 0.06,
    'text-padding': 12,
    'symbol-sort-key': ['get', 'symbolrank'],
  },
  paint: {
    'text-color': 'hsl(220, 16%, 68%)',
    'text-opacity': 0.85,
    'text-halo-color': 'hsla(222, 40%, 6%, 0.8)',
    'text-halo-width': 1,
    'text-emissive-strength': 1,
  },
}

export const lightsOpacity = (visible: boolean, lowMotion: boolean, spots = false): number | ExpressionSpecification => {
  if (!visible) return 0
  // 只随缩放压低位置光点的底亮度，指针进出不修改地图图层。
  if (spots) return lowMotion
    ? ['step', ['zoom'], 0, FADE_MID, 0.55]
    : ['interpolate', ['linear'], ['zoom'], FADE_START, 0, FADE_END, 0.72, 11, 0.55]
  if (lowMotion) return ['step', ['zoom'], 1, FADE_MID, 0]
  return ['interpolate', ['linear'], ['zoom'], FADE_START, 1, FADE_END, 0]
}
