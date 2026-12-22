import type { PhotoMarker } from './clustering'
import { takenMs } from './localDay'

// 足迹页入场动画：入场参数的默认值与本地读写、「当前所在地」的解析、占屏比例到 zoom 的换算。
// 地图与动画的驱动都在 MapGlobe.vue，这里只放不依赖地图实例的纯逻辑。

// —— 入场参数 ——

export interface IntroParams {
  targetGlobeRatio: number // 落定后地球直径占视口短边的比例
  startZoom: number // 起始镜头缩放（越小地球越远）
  startLngOffset: number // 起始镜头比目标经度偏西多少度，入场时沿自转方向转过去
  fadeDurationMs: number // 地球从深空渐显的时长
  flyDurationMs: number // 旋转并推近到目标的时长
  markerFadeDelayMs: number // 照片气泡在入场开始后多久开始淡入
}

export type IntroParamKey = keyof IntroParams

export interface IntroField {
  key: IntroParamKey
  label: string
  hint: string
  min: number
  max: number
  step: number
  unit: '' | '%' | '°' | 'ms'
}

export const DEFAULT_INTRO_PARAMS: Readonly<IntroParams> = Object.freeze({
  targetGlobeRatio: 0.8,
  startZoom: 0.85,
  startLngOffset: 75,
  fadeDurationMs: 1000,
  flyDurationMs: 2200,
  markerFadeDelayMs: 1600,
})

// 调试面板按这个顺序渲染滑块；范围和步进同时用于读取本地覆盖时的校正
export const INTRO_FIELDS: readonly IntroField[] = [
  { key: 'targetGlobeRatio', label: '地球占屏', hint: '落定后地球直径占屏幕短边的比例', min: 0.4, max: 1.1, step: 0.05, unit: '%' },
  { key: 'startZoom', label: '起始远近', hint: '入场起点的镜头缩放，越小地球越远', min: 0.2, max: 1.8, step: 0.05, unit: '' },
  { key: 'startLngOffset', label: '起始偏角', hint: '起点比目标偏西的经度，镜头从这里转向目标', min: 0, max: 180, step: 5, unit: '°' },
  { key: 'fadeDurationMs', label: '渐显时长', hint: '地球从深空淡入的时间', min: 200, max: 2500, step: 100, unit: 'ms' },
  { key: 'flyDurationMs', label: '旋转时长', hint: '镜头旋转并推近到目标的时间', min: 500, max: 4500, step: 100, unit: 'ms' },
  { key: 'markerFadeDelayMs', label: '气泡延迟', hint: '入场开始后多久照片气泡开始淡入', min: 0, max: 3000, step: 100, unit: 'ms' },
]

const PARAMS_KEY = 'footprint-intro-params'

// 把任意输入收敛到范围内并对齐步进；不是有限数字就退回默认值
const clampField = (f: IntroField, v: unknown): number => {
  const n = typeof v === 'number' ? v : Number.NaN
  if (!Number.isFinite(n)) return DEFAULT_INTRO_PARAMS[f.key]
  const stepped = Math.round((n - f.min) / f.step) * f.step + f.min
  const clamped = Math.min(f.max, Math.max(f.min, stepped))
  return Number(clamped.toFixed(4))
}

export function sanitizeIntroParams(raw: unknown): IntroParams {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_INTRO_PARAMS } as IntroParams
  for (const f of INTRO_FIELDS) out[f.key] = clampField(f, src[f.key])
  return out
}

export function loadIntroParams(): IntroParams {
  try {
    const text = localStorage.getItem(PARAMS_KEY)
    return sanitizeIntroParams(text ? JSON.parse(text) : null)
  } catch {
    return { ...DEFAULT_INTRO_PARAMS }
  }
}

// 与默认值完全一致时不留本地覆盖（等同于恢复默认），之后默认值再调整也能生效
export function saveIntroParams(p: IntroParams): void {
  const clean = sanitizeIntroParams(p)
  try {
    if (INTRO_FIELDS.every((f) => clean[f.key] === DEFAULT_INTRO_PARAMS[f.key])) localStorage.removeItem(PARAMS_KEY)
    else localStorage.setItem(PARAMS_KEY, JSON.stringify(clean))
  } catch { /* 本地存储不可用时忽略 */ }
}

// —— 占屏比例 → zoom ——

// Mapbox 透视相机的垂直视场角（弧度），与 MapGlobe 里判断地球背面用的是同一个值
const FOV = 0.6435011087932844
const TILE_SIZE = 512

// 实测校准系数：Mapbox Globe 画出来的球半径是「世界像素宽 / 2π」的 √2 倍（等价于 zoom 偏移 0.5）。
// 在 1920×1080 下于 zoom 1 / 2 / 3、纬度 0 / 23 / 45 / 60 实测轮廓半径，比值恒为 1.41（与纬度无关）；其他视口尺寸见 PR 说明
const GLOBE_RADIUS_CALIBRATION = Math.SQRT2

// 世界像素宽 / 2π 再乘校准系数：zoom 对应的球半径（像素）
const sphereRadiusPx = (zoom: number) => (GLOBE_RADIUS_CALIBRATION * TILE_SIZE * Math.pow(2, zoom)) / (2 * Math.PI)

// zoom 对应的地球轮廓半径（屏幕像素）。
// 相机到画面中心的像素距离 f = 0.5 * H / tan(fov/2)，相机距球心 R + f，轮廓切线半角 α 满足 sinα = R / (R + f)，
// 轮廓半径 = f * tanα。
export function globeRadiusPx(zoom: number, viewH: number): number {
  const f = 0.5 * viewH / Math.tan(FOV / 2)
  const R = sphereRadiusPx(zoom)
  const sinA = R / (R + f)
  return f * sinA / Math.sqrt(1 - sinA * sinA)
}

// 让地球直径占视口短边 ratio 时需要的 zoom：globeRadiusPx 的闭式反函数
export function zoomForGlobeRatio(ratio: number, viewW: number, viewH: number): number {
  const f = 0.5 * viewH / Math.tan(FOV / 2)
  const tanA = (ratio * Math.min(viewW, viewH)) / 2 / f
  const sinA = tanA / Math.sqrt(1 + tanA * tanA)
  const R = (f * sinA) / (1 - sinA)
  return Math.log2((2 * Math.PI * R) / (GLOBE_RADIUS_CALIBRATION * TILE_SIZE))
}

// —— 当前所在地 ——

export type IntroTargetSource = 'cache' | 'geo' | 'ip' | 'residence' | 'latest' | 'default'

export interface IntroTarget {
  lng: number
  lat: number
  source: IntroTargetSource
}

export const DEFAULT_TARGET: IntroTarget = { lng: 113.26, lat: 23.13, source: 'default' }

const GEO_CACHE_KEY = 'footprint-geo-cache'
const GEO_FAIL_KEY = 'footprint-geo-fail'
const IP_FAIL_KEY = 'footprint-ip-fail'
const GEO_TIMEOUT_MS = 2500 // 浏览器定位的等待上限
const GEO_FAIL_COOLDOWN_MS = 6 * 3600 * 1000 // 定位失败（拒绝、超时、不可用）后这段时间内不再尝试
const GEO_CACHE_TTL_MS = 6 * 3600 * 1000 // 定位缓存有效期，过期后重新定位
const IP_GEO_URL = 'https://get.geojs.io/v1/ip/geo.json' // 免 Key 的全球 IP 地理接口
const IP_TIMEOUT_MS = 1500 // IP 定位的请求上限
const IP_FAIL_COOLDOWN_MS = 10 * 60 * 1000 // IP 定位失败后的短冷却，避免断网时每次进页都白等
export const GEO_WAIT_MS = 700 // 地图就绪后最多再等浏览器定位这么久，之后直接用兜底开播
export const IP_WAIT_MS = 1200 // 浏览器定位已失败时，再多等 IP 定位这么久

type GeoCacheSource = 'geo' | 'ip'

const validLngLat = (lng: unknown, lat: unknown): boolean =>
  typeof lng === 'number' && typeof lat === 'number' &&
  Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90

// 读取 6 小时内的有效缓存；过期、损坏都当作没有。老格式缓存没有 source 字段，按浏览器定位处理
export function readGeoCache(): { lng: number; lat: number; updatedAt: number; source: GeoCacheSource } | null {
  try {
    const c = JSON.parse(localStorage.getItem(GEO_CACHE_KEY) || 'null')
    if (!c || !validLngLat(c.lng, c.lat)) return null
    const updatedAt = Number(c.updatedAt) || 0
    if (!(Date.now() - updatedAt < GEO_CACHE_TTL_MS)) return null
    return { lng: c.lng, lat: c.lat, updatedAt, source: c.source === 'ip' ? 'ip' : 'geo' }
  } catch { /* 忽略 */ }
  return null
}

const writeGeoCache = (lng: number, lat: number, source: GeoCacheSource) => {
  // 低精度的 IP 结果不覆盖仍有效的浏览器定位
  if (source === 'ip' && readGeoCache()?.source === 'geo') return
  try { localStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ lng, lat, source, updatedAt: Date.now() })) } catch { /* 忽略 */ }
}

const geoCooling = (): boolean => {
  try {
    const t = Number(localStorage.getItem(GEO_FAIL_KEY))
    return Number.isFinite(t) && t > 0 && Date.now() - t < GEO_FAIL_COOLDOWN_MS
  } catch { return false }
}

const markGeoFailed = () => {
  try { localStorage.setItem(GEO_FAIL_KEY, String(Date.now())) } catch { /* 忽略 */ }
}

// 请求一次浏览器定位并写入缓存；成功返回坐标，失败（含冷却中、已被拒绝）返回 null，永不抛错
export async function requestBrowserGeo(): Promise<IntroTarget | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation || geoCooling()) return null
  try {
    // 权限已被明确拒绝时不再发起请求，免得每次进页都触发一次失败回调
    const perm = await navigator.permissions?.query({ name: 'geolocation' as PermissionName }).catch(() => null)
    if (perm?.state === 'denied') { markGeoFailed(); return null }
  } catch { /* Permissions API 不可用时直接请求 */ }
  return new Promise<IntroTarget | null>((resolve) => {
    let settled = false
    const done = (t: IntroTarget | null) => { if (!settled) { settled = true; resolve(t) } }
    // getCurrentPosition 的 timeout 在权限弹窗等待期间不计时，所以再加一道自己的上限
    setTimeout(() => done(null), GEO_TIMEOUT_MS + 500)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { longitude: lng, latitude: lat } = pos.coords
        if (!validLngLat(lng, lat)) return done(null)
        writeGeoCache(lng, lat, 'geo')
        done({ lng, lat, source: 'geo' })
      },
      () => { markGeoFailed(); done(null) },
      { enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS, maximumAge: 10 * 60 * 1000 },
    )
  })
}

const ipCooling = (): boolean => {
  try {
    const t = Number(localStorage.getItem(IP_FAIL_KEY))
    return Number.isFinite(t) && t > 0 && Date.now() - t < IP_FAIL_COOLDOWN_MS
  } catch { return false }
}

async function fetchIpGeo(): Promise<IntroTarget | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), IP_TIMEOUT_MS)
  try {
    const res = await fetch(IP_GEO_URL, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!res.ok) throw new Error(`ip geo ${res.status}`)
    const data = await res.json()
    const lng = Number(data?.longitude)
    const lat = Number(data?.latitude)
    if (!validLngLat(lng, lat)) throw new Error('ip geo invalid')
    writeGeoCache(lng, lat, 'ip')
    return { lng, lat, source: 'ip' }
  } catch {
    try { localStorage.setItem(IP_FAIL_KEY, String(Date.now())) } catch { /* 忽略 */ }
    return null
  } finally {
    clearTimeout(timer)
  }
}

// 进行中的 IP 请求：启动预热与进足迹页的请求并发时共用同一次，不重复访问外网接口
let inflightIpGeo: Promise<IntroTarget | null> | null = null

// IP 定位：精度到城市级；成功写入缓存，失败（含超时、断网、冷却中）返回 null，永不抛错
export function requestIpGeo(): Promise<IntroTarget | null> {
  if (typeof fetch === 'undefined' || ipCooling()) return Promise.resolve(null)
  inflightIpGeo ??= fetchIpGeo().finally(() => { inflightIpGeo = null })
  return inflightIpGeo
}

// 应用启动时静默预热 IP 定位，用户第一次点进足迹页时缓存多半已就绪。
// 只走免 Key 的 IP 接口，绝不触发浏览器定位（以免在首页、相册页弹出权限窗）；
// 已有 6 小时内的有效缓存、或 IP 定位处于失败冷却时直接跳过
export function prewarmIpGeo(): void {
  if (readGeoCache()) return
  void requestIpGeo()
}

// 若干经纬度的球面质心（先转单位向量再平均，跨 180° 经线也不会算歪）
export function centroid(points: Array<{ lng: number; lat: number }>): { lng: number; lat: number } | null {
  if (!points.length) return null
  const D = Math.PI / 180
  let x = 0, y = 0, z = 0
  for (const p of points) {
    const la = p.lat * D, lo = p.lng * D
    x += Math.cos(la) * Math.cos(lo)
    y += Math.cos(la) * Math.sin(lo)
    z += Math.sin(la)
  }
  const n = points.length
  x /= n; y /= n; z /= n
  if (Math.hypot(x, y, z) < 1e-9) return null
  return { lng: Math.atan2(y, x) / D, lat: Math.atan2(z, Math.hypot(x, y)) / D }
}

// 常驻地照片质心：先取常驻城市，再取这些城市里带坐标的照片求球面质心
async function residenceCentroid(): Promise<IntroTarget | null> {
  const res = await fetch('/api/config/residence')
  if (!res.ok) return null
  const cities: unknown = (await res.json())?.cities
  if (!Array.isArray(cities) || !cities.length) return null
  const q = await fetch('/api/photos/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filter: { cities }, limit: 5000 }),
  })
  if (!q.ok) return null
  const photos: any[] = (await q.json())?.photos ?? []
  const c = centroid(photos.filter((p) => validLngLat(p.longitude, p.latitude)).map((p) => ({ lng: p.longitude, lat: p.latitude })))
  return c ? { ...c, source: 'residence' } : null
}

// 最近拍摄地：拍摄时间最新的一张带坐标的照片
const latestPhotoSpot = (markers: PhotoMarker[]): IntroTarget | null => {
  let best: PhotoMarker | null = null
  let bestT = -Infinity
  for (const m of markers) {
    if (!validLngLat(m.longitude, m.latitude)) continue
    const t = takenMs(m) ?? Number.NaN
    if (Number.isFinite(t) && t > bestT) { best = m; bestT = t }
  }
  best ??= markers.find((m) => validLngLat(m.longitude, m.latitude)) ?? null
  return best ? { lng: best.longitude, lat: best.latitude, source: 'latest' } : null
}

// 兜底链：常驻地照片质心 → 最近拍摄地 → 默认视角。每一步失败都顺延，不抛错
export async function resolveFallbackTarget(getMarkers: () => Promise<PhotoMarker[]>): Promise<IntroTarget> {
  const [resident, markers] = await Promise.all([
    residenceCentroid().catch(() => null),
    getMarkers().catch(() => [] as PhotoMarker[]),
  ])
  return resident ?? latestPhotoSpot(markers) ?? DEFAULT_TARGET
}

export interface IntroTargetSession {
  // 有效缓存（6 小时内）；有则立刻可用，没有为 null
  cached: IntroTarget | null
  // 浏览器定位；失败为 null
  browser: Promise<IntroTarget | null>
  // IP 定位：与浏览器定位并行发起（复用启动预热中的同一次请求），成功时结果同时写入缓存；失败为 null
  ip: Promise<IntroTarget | null>
  // 兜底目标
  fallback: Promise<IntroTarget>
}

// 进页时立刻开始解析，与地图样式加载并行：
// - 缓存有效（6 小时内）：直接用缓存，不再发起任何定位请求
// - 无有效缓存：浏览器定位与 IP 定位同时发起（不等浏览器定位超时才开始 IP），并行准备兜底，由 pickIntroTarget 在地图就绪后限时等待
export function startIntroTargetSession(getMarkers: () => Promise<PhotoMarker[]>): IntroTargetSession {
  const cache = readGeoCache()
  if (cache) {
    const cached: IntroTarget = { lng: cache.lng, lat: cache.lat, source: 'cache' }
    return { cached, browser: Promise.resolve(null), ip: Promise.resolve(null), fallback: Promise.resolve(cached) }
  }
  return { cached: null, browser: requestBrowserGeo(), ip: requestIpGeo(), fallback: resolveFallbackTarget(getMarkers) }
}

const TIMEOUT = Symbol('timeout')
const sleep = (ms: number) => new Promise<typeof TIMEOUT>((r) => setTimeout(() => r(TIMEOUT), ms))

// 地图就绪后挑出入场目标，不会无限等待：
// 缓存 > 限时等到的浏览器定位 > 限时等到的 IP 定位 > 兜底
// 浏览器定位在 geoWaitMs 内失败或没出结果（如 Windows 无 GPS 时会一直卡到超时），就转去等并行进行中的 IP 定位，
// 而不是直接用兜底开播；IP 也失败或超时才用兜底。没等到的定位仍在后台继续，结果写入缓存供下次使用
export async function pickIntroTarget(
  s: IntroTargetSession, geoWaitMs = GEO_WAIT_MS, ipWaitMs = IP_WAIT_MS,
): Promise<IntroTarget> {
  if (s.cached) return s.cached
  const b = await Promise.race([s.browser, sleep(geoWaitMs)])
  if (b && b !== TIMEOUT) return b
  const i = await Promise.race([s.ip, sleep(ipWaitMs)])
  return (i === TIMEOUT ? null : i) ?? (await s.fallback)
}
