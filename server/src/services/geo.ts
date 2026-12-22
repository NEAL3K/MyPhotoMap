import crypto from 'node:crypto'
import { getAmapCreds } from './apiKeys'
import { wgs2gcj, distanceMeters } from '../utils/gcj02'
import { reserveApiCall, QuotaExceededError } from './apiUsage'
import { regionCode } from './region'

/**
 * 地点命名的地理编码：国内用高德，其他地区用 Mapbox v6（区域名）+ Google Places Nearby（景点）。
 * 只负责“给一个坐标，返回区域名 + 全部候选 + 自动挑选的名字”，不碰地点组表；
 * 原始响应放进 raw，由调用方写入 place_raw。API 计数在 apiUsage 里（每次请求前 reserve）。
 */

// 自动挑选规则版本：规则变化后加一，再用 recomputeAutoNames 只重算 autoName
export const RULES_VERSION = 2

const UA = 'MyPhotoMap/0.1 (personal photo map)'

export type PlaceCandidate = {
  name: string
  source: 'amap-aoi' | 'amap-poi' | 'amap-far' | 'google' | 'google-far' | 'area'
  kind?: string // 高德 type 码 / Google primaryType
  label?: string // 给人看的类别
  distance?: number // 米，0 = 包含拍摄点
  placeId?: string // Google place id
  rank?: number // Google 人气排名（0 起），同一次请求内
  parentId?: string // Google containingPlaces[0].id
  area?: number // 高德 area（m²），仅供排序
  // 旧版（OSM）数据兼容，新代码不再写入
  wikidata?: string
  sitelinks?: number
  landmark?: boolean
}

export type RawRecord = { provider: 'amap' | 'mapbox' | 'google'; kind: 'near' | 'far'; request: unknown; response: string }

export type GeocodeResult = {
  countryCode: string | null
  provider: 'amap' | 'google'
  country: string | null
  city: string | null
  district: string | null
  candidates: PlaceCandidate[]
  autoName: string | null
  autoSource: string | null
  raw: RawRecord[]
  warning?: string // 非致命问题（如 Google 失败 / 额度用完），写入 geocodeError
  partial?: boolean // 只拿到区域名（景点查询失败）：先写入，组保持待重试
  quotaExceeded?: boolean // 额度用完：调用方应停止本轮
}

export type AutoPick = { name: string | null; source: string | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------- 通用 ----------

// 同名只保留一条（保留 distance 小的）
export function dedupe(list: PlaceCandidate[]): PlaceCandidate[] {
  const map = new Map<string, PlaceCandidate>()
  for (const c of list) {
    const old = map.get(c.name)
    if (!old || (c.distance ?? Infinity) < (old.distance ?? Infinity)) map.set(c.name, c)
  }
  return [...map.values()]
}

function areaCandidates(district: string | null, city: string | null): PlaceCandidate[] {
  const out: PlaceCandidate[] = []
  if (district) out.push({ name: district, source: 'area', label: '区县' })
  if (city) out.push({ name: city, source: 'area', label: '城市' })
  return out
}

// ---------- 国内：高德 ----------

// 高德 type 文本 → 类型码前缀，仅在接口返回文本而非编码时兜底
const AMAP_TEXT_TO_CODE: Record<string, string> = {
  住宿服务: '10',
  风景名胜: '11',
  公园广场: '1101',
  科教文化服务: '14',
  交通设施服务: '15',
}

function normalizeAmapKind(type: unknown): string {
  const s = String(type ?? '')
  if (/^\d+$/.test(s)) return s
  const parts = s.split(';')
  return AMAP_TEXT_TO_CODE[parts[1] ?? ''] ?? AMAP_TEXT_TO_CODE[parts[0]] ?? ''
}

const AMAP_LABELS: [string, string][] = [
  ['14', '科教文化'],
  ['1102', '风景名胜'],
  ['1101', '公园广场'],
  ['11', '风景名胜'],
  ['06', '购物'],
  ['12', '商务住宅'],
  ['10', '住宿'],
  ['15', '交通设施'],
]

function amapLabel(kind: string): string | undefined {
  return AMAP_LABELS.find(([p]) => kind.startsWith(p))?.[1]
}

// 高德 GET 请求：每次尝试（含重试）都先 reserve；返回解析后的 JSON 与原始文本
async function amapGet(path: string, sku: 'regeo' | 'place_around', baseParams: Record<string, string>, errPrefix: string): Promise<{ data: any; text: string }> {
  let lastErr = ''
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(1000 * i)
    const { key } = reserveApiCall('amap', sku) // 额度用完时抛 QuotaExceededError，不发请求
    const params: Record<string, string> = { key, ...baseParams }
    const { secret } = getAmapCreds()
    if (secret) {
      const raw = Object.keys(params)
        .sort()
        .map((k) => `${k}=${params[k]}`)
        .join('&')
      params.sig = crypto.createHash('md5').update(raw + secret).digest('hex')
    }
    try {
      const res = await fetch(`https://restapi.amap.com${path}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`
        continue
      }
      const text = await res.text()
      const data: any = JSON.parse(text)
      if (data?.status !== '1') {
        lastErr = `status=${data?.status} ${data?.info ?? ''}`
        continue
      }
      return { data, text }
    } catch (e: any) {
      lastErr = e?.message || String(e)
    }
  }
  throw new Error(`${errPrefix}：${lastErr}`)
}

// 高德字段为空时常是 [] 而不是字符串
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

async function geocodeAmap(lat: number, lng: number): Promise<GeocodeResult> {
  const [gLng, gLat] = wgs2gcj(lng, lat)
  const request = { location: `${gLng.toFixed(6)},${gLat.toFixed(6)}`, extensions: 'all', radius: '300', roadlevel: '0' }
  const { data, text } = await amapGet('/v3/geocode/regeo', 'regeo', request, '高德逆地理编码失败')
  const reg = data.regeocode
  const comp = reg?.addressComponent ?? {}
  const city = str(comp.city) ?? str(comp.province) // 直辖市 city 为 []
  const district = str(comp.district)

  const list: PlaceCandidate[] = []
  for (const a of reg?.aois ?? []) {
    if (!a?.name) continue
    const kind = normalizeAmapKind(a.type)
    list.push({
      name: a.name,
      source: 'amap-aoi',
      kind,
      label: amapLabel(kind),
      distance: Number(a.distance) || 0,
      area: Number(a.area) || undefined,
    })
  }
  for (const p of (reg?.pois ?? []).slice(0, 15)) {
    if (!p?.name) continue
    const kind = normalizeAmapKind(p.typecode ?? p.type)
    const segs = String(p.type ?? '').split(';')
    list.push({
      name: p.name,
      source: 'amap-poi',
      kind,
      label: segs[1] || segs[0] || amapLabel(kind),
      distance: Number(p.distance) || 0,
    })
  }
  const candidates = dedupe([...list, ...areaCandidates(district, city)])
  const pick = pickAutoName('amap', candidates, { city, district })
  return {
    countryCode: 'CN',
    provider: 'amap',
    country: '中国',
    city,
    district,
    candidates,
    autoName: pick.name,
    autoSource: pick.source,
    raw: [{ provider: 'amap', kind: 'near', request, response: text }],
  }
}

// 国内远处知名景点：周边搜索 3 km 内的风景名胜 / 科教文化，按权重排序
export async function fetchAmapFar(lat: number, lng: number): Promise<{ candidates: PlaceCandidate[]; raw: RawRecord }> {
  const [gLng, gLat] = wgs2gcj(lng, lat)
  const request = { location: `${gLng.toFixed(6)},${gLat.toFixed(6)}`, radius: '3000', types: '110000|140000', sortrule: 'weight', offset: '20', page: '1', extensions: 'base' }
  const { data, text } = await amapGet('/v3/place/around', 'place_around', request, '高德周边搜索失败')
  const candidates: PlaceCandidate[] = []
  for (const p of data.pois ?? []) {
    if (!p?.name) continue
    // 高德会放宽 types，混进公司、培训机构等；只留风景名胜（11）和博物馆 / 展览馆 / 会展中心 / 美术馆（1401~1404）
    const code = String(p.typecode ?? '')
    if (!/^(11|140[1-4])/.test(code)) continue
    const segs = String(p.type ?? '').split(';')
    candidates.push({
      name: p.name,
      source: 'amap-far',
      kind: normalizeAmapKind(p.typecode ?? p.type),
      label: segs[1] || segs[0] || undefined,
      distance: Number(p.distance) || undefined,
    })
  }
  return { candidates, raw: { provider: 'amap', kind: 'far', request, response: text } }
}

// 不进自动挑选的候选：住宿、交通设施（含停车）、展会（第N届）、单栋楼
function amapBlacklisted(c: PlaceCandidate): boolean {
  const k = c.kind ?? ''
  if (k.startsWith('10') || k.startsWith('15')) return true
  if (/第.+届/.test(c.name)) return true
  if (/([A-Za-z0-9一二三四五六七八九十]+(座|栋|幢|号楼))$/.test(c.name)) return true
  return false
}

// 优先级层，数字越小越优先
function amapTier(kind: string): number {
  if (kind.startsWith('14')) return 1 // 科教文化：博物馆/展览馆/会展中心/美术馆…
  if (kind.startsWith('1102')) return 2 // 风景名胜
  if (kind.startsWith('1101')) return 3 // 公园广场
  if (!kind.startsWith('1100')) return 4 // 购物、商务楼宇、住宅区等
  return 5 // 泛风景名胜（大片区域）
}

// ---------- 海外：Google Places（景点）+ Mapbox v6（区域名） ----------

// 景点 / 自然 / 宗教类（均已对照 Table A 核对存在），不含餐饮、购物、住宿等商业类
const GOOGLE_INCLUDED_TYPES = [
  'tourist_attraction', 'park', 'museum', 'buddhist_temple', 'shinto_shrine', 'historical_landmark',
  'art_gallery', 'art_museum', 'history_museum', 'amusement_park', 'aquarium', 'zoo', 'wildlife_park',
  'national_park', 'state_park', 'city_park', 'botanical_garden', 'garden', 'observation_deck',
  'monument', 'cultural_landmark', 'historical_place', 'castle', 'fountain', 'sculpture', 'opera_house',
  'church', 'hindu_temple', 'mosque', 'synagogue', 'beach', 'hiking_area', 'plaza', 'scenic_spot',
  'nature_preserve', 'island', 'lake', 'mountain_peak', 'ferris_wheel', 'planetarium', 'visitor_center',
]

// 字段掩码逐个列出（全是 Pro 档）；绝不能用 * / places.*，那会按 Enterprise 计费
const GOOGLE_FIELD_MASK = [
  'id', 'displayName', 'primaryType', 'primaryTypeDisplayName', 'googleMapsTypeLabel', 'types', 'containingPlaces',
  'location', 'viewport', 'formattedAddress', 'shortFormattedAddress', 'plusCode', 'googleMapsUri', 'timeZone',
  'utcOffsetMinutes', 'businessStatus', 'iconBackgroundColor',
]
  .map((f) => `places.${f}`)
  .join(',')

// Nearby Search：每次请求（含重试）先 reserve；403/400 不重试
export async function googleNearby(lat: number, lng: number, radius: number, kind: 'near' | 'far'): Promise<{ candidates: PlaceCandidate[]; raw: RawRecord }> {
  const request = {
    languageCode: 'zh-CN',
    rankPreference: 'POPULARITY',
    maxResultCount: 20,
    includedTypes: GOOGLE_INCLUDED_TYPES,
    locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
  }
  let lastErr = ''
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(1000 * i)
    const { key } = reserveApiCall('google', 'nearby_pro')
    try {
      const res = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': GOOGLE_FIELD_MASK },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(15000),
      })
      const text = await res.text()
      if (!res.ok) {
        lastErr = `HTTP ${res.status} ${text.replace(key, '***').slice(0, 200)}`
        if (res.status === 400 || res.status === 403) break
        continue
      }
      const places: any[] = JSON.parse(text)?.places ?? []
      const candidates: PlaceCandidate[] = []
      places.forEach((p, rank) => {
        const name = p?.displayName?.text
        if (!name) return
        const loc = p.location
        candidates.push({
          name,
          source: kind === 'near' ? 'google' : 'google-far',
          kind: p.primaryType,
          label: p.primaryTypeDisplayName?.text ?? p.googleMapsTypeLabel?.text,
          distance: loc ? Math.round(distanceMeters(lat, lng, loc.latitude, loc.longitude)) : undefined,
          placeId: p.id,
          rank,
          parentId: p.containingPlaces?.[0]?.id,
        })
      })
      return { candidates, raw: { provider: 'google', kind, request, response: text } }
    } catch (e: any) {
      lastErr = e?.message || String(e)
    }
  }
  throw new Error(`Google Places 失败：${lastErr}`)
}

async function geocodeOverseas(lat: number, lng: number, countryCode: string | null): Promise<GeocodeResult> {
  // 区域名：Mapbox v6。失败则整组失败（抛出）
  const { key: token } = reserveApiCall('mapbox', 'geocode')
  // 港澳用 zh 会返回繁体（澳門、中西區），指定简体，和其他地名一致
  const language = countryCode === 'HK' || countryCode === 'MO' ? 'zh-Hans' : 'zh'
  const reqParams = { longitude: String(lng), latitude: String(lat), language, types: 'neighborhood,locality,place,region,country' }
  const url = new URL('https://api.mapbox.com/search/geocode/v6/reverse')
  for (const [k, v] of Object.entries(reqParams)) url.searchParams.set(k, v)
  url.searchParams.set('access_token', token)
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`Mapbox HTTP ${res.status}`)
  const mbText = await res.text()
  const mb: any = JSON.parse(mbText)
  const props = mb?.features?.[0]?.properties ?? {}
  const ctx: Record<string, any> = { ...(props.context ?? {}) }
  // 命中的要素自身不在 context 里，补上
  if (props.feature_type && props.name && !ctx[props.feature_type]) ctx[props.feature_type] = { name: props.name }
  const country: string | null = ctx.country?.name ?? null
  const city: string | null = ctx.place?.name ?? ctx.region?.name ?? null
  const district: string | null = ctx.locality?.name ?? ctx.neighborhood?.name ?? null
  const raw: RawRecord[] = [{ provider: 'mapbox', kind: 'near', request: reqParams, response: mbText }]

  // 景点：近处查询失败或额度用完时先用区域名顶上，标记 partial，组保持待重试
  let near: PlaceCandidate[] = []
  let warning: string | undefined
  let partial = false
  let quotaExceeded = false
  try {
    const r = await googleNearby(lat, lng, 300, 'near')
    near = r.candidates
    raw.push(r.raw)
  } catch (e: any) {
    partial = true
    if (e instanceof QuotaExceededError) {
      quotaExceeded = true
      warning = 'quota exceeded: google nearby_pro'
    } else {
      warning = `google failed: ${e?.message || e}`
    }
    console.warn(`[Places] ${e?.message || e}`)
  }

  const candidates = dedupe([...near, ...areaCandidates(district, city)])
  const pick = pickAutoName('google', candidates, { city, district })
  return { countryCode, provider: 'google', country, city, district, candidates, autoName: pick.name, autoSource: pick.source, raw, warning, partial, quotaExceeded }
}

// ---------- 自动挑选（可脱离请求，用已存候选重算） ----------

export function pickAutoName(
  provider: 'amap' | 'google',
  candidates: PlaceCandidate[],
  area: { city: string | null; district: string | null },
): AutoPick {
  if (provider === 'amap') {
    const aois = candidates
      .filter((c) => c.source === 'amap-aoi' && (c.distance ?? Infinity) <= 50 && !amapBlacklisted(c))
      .sort(
        (a, b) =>
          amapTier(a.kind ?? '') - amapTier(b.kind ?? '') ||
          (a.distance ?? 0) - (b.distance ?? 0) ||
          (a.area ?? Infinity) - (b.area ?? Infinity),
      )
    if (aois[0]) return { name: aois[0].name, source: `amap-aoi:${aois[0].kind ?? ''}` }
    const scenic = candidates
      .filter((c) => c.source === 'amap-poi' && (c.distance ?? Infinity) <= 100 && (c.kind ?? '').startsWith('11') && !amapBlacklisted(c))
      .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))[0]
    if (scenic) return { name: scenic.name, source: `amap-poi:${scenic.kind}` }
    const n = area.district ?? area.city
    return { name: n, source: n ? 'area' : null }
  }

  // google：人气最高的近处景点；它被另一个也在结果里的地点包含时改用父地点（三重塔 → 清水寺），最多往上 3 层
  const near = candidates.filter((c) => c.source === 'google').sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
  if (near[0]) {
    let cur = near[0]
    let up = 0
    const seen = new Set<string>([cur.placeId ?? cur.name])
    while (up < 3 && cur.parentId && !seen.has(cur.parentId)) {
      const parent = near.find((c) => c.placeId === cur.parentId)
      if (!parent) break
      seen.add(cur.parentId)
      cur = parent
      up++
    }
    return { name: cur.name, source: up ? 'google:parent' : 'google:top' }
  }
  const n = area.city ?? area.district
  return { name: n, source: n ? 'area' : null }
}

// ---------- 入口 ----------

export async function geocodePlace(lat: number, lng: number): Promise<GeocodeResult> {
  const code = regionCode(lat, lng)
  if (code === 'CN') return geocodeAmap(lat, lng)
  return geocodeOverseas(lat, lng, code)
}
