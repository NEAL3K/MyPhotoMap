// 足迹页的图层状态：底图（标准 / 卫星 / 夜景）、3D 地形开关、地形高程倍率。
// 只放不依赖地图实例的纯逻辑：默认值、范围校正、本地读写、气泡遮挡淡化的判定。
// 切换底图、挂载地形都在 useMapCommon.ts / MapGlobe.vue 里完成。

export type Basemap = 'standard' | 'satellite' | 'night'

export interface GlobeLayers {
  basemap: Basemap
  terrain3d: boolean
  terrainExaggeration: number // 地形高程倍率
}

export const BASEMAPS: readonly Basemap[] = ['standard', 'satellite', 'night']

export const BASEMAP_STYLES: Readonly<Record<Basemap, string>> = Object.freeze({
  standard: 'mapbox://styles/mapbox/standard',
  satellite: 'mapbox://styles/mapbox/standard-satellite',
  night: 'mapbox://styles/mapbox/standard',
})

const NIGHT_LAND = 'hsl(222, 24%, 40%)'
const NIGHT_ROAD = 'hsla(222, 24%, 40%, 0)'

// 「夜景」：标准样式的夜间光照，道路透明；陆地和水面由 nightLights.ts 的 NIGHT_GROUND_LAYERS 统一盖色，这里的配色只在它们加载前露出。
// 不用自带的 monochrome 配色：它会把地球外的星空也变成灰色。
// 自带的地点文字只能整体开关、不能减少，所以关掉，由 nightLights.ts 的 NIGHT_PLACES_LAYER 另画少量地名
const NIGHT_CONFIG = Object.freeze({
  lightPreset: 'night',
  showPlaceLabels: false,
  showAdminBoundaries: false,
  showRoadLabels: false,
  showTransitLabels: false,
  showPointOfInterestLabels: false,
  showPedestrianRoads: false,
  show3dObjects: false,
  colorMotorways: NIGHT_ROAD,
  colorTrunks: NIGHT_ROAD,
  colorRoads: NIGHT_ROAD,
  colorLand: NIGHT_LAND,
  colorGreenspace: NIGHT_LAND,
  colorCommercial: NIGHT_LAND,
  colorMedical: NIGHT_LAND,
  colorEducation: NIGHT_LAND,
  colorIndustrial: NIGHT_LAND,
  colorWater: 'hsl(222, 45%, 12%)',
})

// 底图用夜间光照还是日间光照：夜景始终是夜间，其余跟随软件外观
export const lightPresetFor = (basemap: Basemap, theme: 'day' | 'night'): 'day' | 'night' =>
  basemap === 'night' ? 'night' : theme

export const basemapConfig = (basemap: Basemap, theme: 'day' | 'night'): Record<string, unknown> =>
  basemap === 'night' ? { ...NIGHT_CONFIG } : { lightPreset: lightPresetFor(basemap, theme) }

export const EXAGGERATION_MIN = 0.5
export const EXAGGERATION_MAX = 3.0
export const EXAGGERATION_STEP = 0.1
export const DEFAULT_EXAGGERATION = 1.3

export const DEFAULT_LAYERS: Readonly<GlobeLayers> = Object.freeze({
  basemap: 'standard',
  terrain3d: false,
  terrainExaggeration: DEFAULT_EXAGGERATION,
})

// 地形数据源：Mapbox 官方全球高程瓦片
export const TERRAIN_SOURCE_ID = 'mapbox-dem'
export const TERRAIN_SOURCE = Object.freeze({
  type: 'raster-dem' as const,
  url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
  tileSize: 512,
  maxzoom: 14,
})

// 地形背面遮挡淡化只在近地、倾斜的视角下才有意义。
// 低缩放的俯视视角下，气泡落在画面中心（相机正下方）时会因舍入误差被 Mapbox 误判为被地形挡住。
export const OCCLUSION_MIN_ZOOM = 9
export const OCCLUSION_MIN_PITCH = 15
export const OCCLUDED_OPACITY = 0.25

const LAYERS_KEY = 'footprint-map-layers'

// 把任意输入收敛到范围内并对齐步进；不是有限数字就退回默认值
export function sanitizeExaggeration(v: unknown): number {
  const n = typeof v === 'number' ? v : Number.NaN
  if (!Number.isFinite(n)) return DEFAULT_EXAGGERATION
  const stepped = Math.round((n - EXAGGERATION_MIN) / EXAGGERATION_STEP) * EXAGGERATION_STEP + EXAGGERATION_MIN
  return Number(Math.min(EXAGGERATION_MAX, Math.max(EXAGGERATION_MIN, stepped)).toFixed(1))
}

export function sanitizeLayers(raw: unknown): GlobeLayers {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    basemap: BASEMAPS.includes(src.basemap as Basemap) ? (src.basemap as Basemap) : DEFAULT_LAYERS.basemap,
    terrain3d: typeof src.terrain3d === 'boolean' ? src.terrain3d : DEFAULT_LAYERS.terrain3d,
    terrainExaggeration: sanitizeExaggeration(src.terrainExaggeration),
  }
}

export function loadLayers(): GlobeLayers {
  try {
    const text = localStorage.getItem(LAYERS_KEY)
    return sanitizeLayers(text ? JSON.parse(text) : null)
  } catch {
    return { ...DEFAULT_LAYERS }
  }
}

export const isDefaultLayers = (l: GlobeLayers): boolean =>
  l.basemap === DEFAULT_LAYERS.basemap
  && l.terrain3d === DEFAULT_LAYERS.terrain3d
  && l.terrainExaggeration === DEFAULT_LAYERS.terrainExaggeration

// 与默认值完全一致时不留本地覆盖（等同于恢复默认），之后默认值再调整也能生效
export function saveLayers(l: GlobeLayers): void {
  const clean = sanitizeLayers(l)
  try {
    if (isDefaultLayers(clean)) localStorage.removeItem(LAYERS_KEY)
    else localStorage.setItem(LAYERS_KEY, JSON.stringify(clean))
  } catch { /* 本地存储不可用（隐私模式等）时只保留本次会话的状态 */ }
}

// 地形相关的子集，用于调试面板「复制参数」
export function serializeTerrain(l: GlobeLayers): string {
  return JSON.stringify({ terrain3d: l.terrain3d, terrainExaggeration: l.terrainExaggeration }, null, 2)
}

export function serializeLayers(l: GlobeLayers): string {
  return JSON.stringify(sanitizeLayers(l), null, 2)
}

// 当前视角下气泡是否需要「被地形挡住就变虚」
export const occlusionWanted = (l: GlobeLayers, zoom: number, pitch: number): boolean =>
  l.terrain3d && zoom > OCCLUSION_MIN_ZOOM && pitch > OCCLUSION_MIN_PITCH
