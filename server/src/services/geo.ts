import crypto from 'node:crypto'
import { getAmapCreds, getGoogleKeys } from './apiKeys'
import { gcj2wgs, wgs2gcj, distanceMeters } from '../utils/gcj02'
import { reserveApiCall, reserveForKey, accountCount, accountFingerprints, skuPeriod, fingerprint as keyFingerprint, QuotaExceededError, type Provider } from './apiUsage'
import { GeoError, amapError, googleError, mapboxError, httpError, networkError, quotaError, noKeyError, invalidKeyError } from './geoErrors'
import { regionCode } from './region'

/**
 * 地点命名的地理编码：国内用高德，其他地区用 Mapbox v6（区域名）+ Google Places Nearby（景点）。
 * 只负责“给一个坐标，返回区域名 + 全部候选 + 自动挑选的名字”，不碰地点组表；
 * 原始响应放进 raw，由调用方写入 place_raw。API 计数在 apiUsage 里（每次请求前 reserve）。
 * 失败一律抛 GeoError（分类和中文原因见 geoErrors.ts）。
 */

// 自动挑选规则版本：规则变化后加一，再用 recomputeAutoNames 只重算 autoName
export const RULES_VERSION = 2

const UA = 'MyPhotoMap/0.1 (personal photo map)'

export type PlaceCandidate = {
  lat?: number
  lng?: number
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

function coordinates(lat: number, lng: number) {
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
}

function amapPoint(location: unknown) {
  if (typeof location !== 'string') return
  const pair = location.split(',')
  if (pair.length !== 2 || pair.some(v => !v.trim())) return
  const [x, y] = pair.map(Number)
  if (!coordinates(y, x)) return
  const [lng, lat] = gcj2wgs(x, y)
  return coordinates(lat, lng)
}

function amapNearRows(reg: any) {
  const list: PlaceCandidate[] = []
  for (const a of reg?.aois ?? []) {
    if (!a?.name) continue
    const kind = normalizeAmapKind(a.type)
    list.push({
      ...amapPoint(a.location),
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
      ...amapPoint(p.location),
      name: p.name,
      source: 'amap-poi',
      kind,
      label: segs[1] || segs[0] || amapLabel(kind),
      distance: Number(p.distance) || 0,
    })
  }
  return list
}

function amapFarRows(data: any) {
  const candidates: PlaceCandidate[] = []
  for (const p of data.pois ?? []) {
    if (!p?.name) continue
    // 高德会放宽 types，混进公司、培训机构等；只留风景名胜（11）和博物馆 / 展览馆 / 会展中心 / 美术馆（1401~1404）
    const code = String(p.typecode ?? '')
    if (!/^(11|140[1-4])/.test(code)) continue
    const segs = String(p.type ?? '').split(';')
    candidates.push({
      ...amapPoint(p.location),
      name: p.name,
      source: 'amap-far',
      kind: normalizeAmapKind(p.typecode ?? p.type),
      label: segs[1] || segs[0] || undefined,
      distance: Number(p.distance) || undefined,
    })
  }
  return candidates
}

/** Google 只在中国大陆返回 GCJ-02。按每个候选所在地区判断，搜索与附近 / 远处共用。 */
export function googlePoint(lat: number, lng: number) {
  const region = regionCode(lat, lng)
  if (region === 'CN') [lng, lat] = gcj2wgs(lng, lat)
  return { lat, lng, region }
}

function googleRows(data: any, kind: 'near' | 'far', lat: number, lng: number) {
  const places: any[] = data?.places ?? []
  const candidates: PlaceCandidate[] = []
  places.forEach((p, rank) => {
    const name = p?.displayName?.text
    if (!name) return
    const loc = coordinates(p.location?.latitude, p.location?.longitude)
    const point = loc && googlePoint(loc.lat, loc.lng)
    candidates.push({
      ...(point && { lat: point.lat, lng: point.lng }),
      name,
      source: kind === 'near' ? 'google' : 'google-far',
      kind: p.primaryType,
      label: p.primaryTypeDisplayName?.text ?? p.googleMapsTypeLabel?.text,
      distance: point ? Math.round(distanceMeters(lat, lng, point.lat, point.lng)) : undefined,
      placeId: p.id,
      rank,
      parentId: p.containingPlaces?.[0]?.id,
    })
  })
  return candidates
}

// 从原文恢复历史候选的坐标和对应距离，不改变原有排序、名字或自动选择。重用在线解析，防止同名 POI 串点。
export function restoreCandidatePoints(candidates: PlaceCandidate[], raw: Pick<RawRecord, 'provider' | 'kind' | 'response'>, lat: number, lng: number) {
  try {
    const data = JSON.parse(raw.response)
    const rows = raw.provider === 'google' ? googleRows(data, raw.kind, lat, lng)
      : raw.kind === 'far' ? amapFarRows(data) : amapNearRows(data.regeocode)
    for (const c of candidates) {
      // 旧版 Google 候选可能已存下未换算的坐标，从原文重算，避免对已换算的结果再算一次。
      if (c.lat != null && c.lng != null && raw.provider !== 'google') continue
      const matches = rows.filter(r => r.source === c.source && (c.placeId ? r.placeId === c.placeId : r.name === c.name))
      const row = matches.length === 1 ? matches[0] : matches.find(r => r.distance === c.distance && r.rank === c.rank)
      if (row?.lat == null || row.lng == null) continue
      c.lat = row.lat
      c.lng = row.lng
      if (raw.provider === 'google') c.distance = row.distance
    }
  } catch { /* 缺失或损坏的旧响应不影响地名显示 */ }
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
  failure?: GeoError // partial 时景点查询失败的原因
}

/** 一次查询任务里跨地点记住的东西：被拒绝的 Google 密钥（指纹 → 原因），后面的地点不再用它 */
export type GeoContext = { rejected: Map<string, GeoError> }
export const newGeoContext = (): GeoContext => ({ rejected: new Map() })

export type AutoPick = { name: string | null; source: string | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const RETRY = { delayMs: 1000 } // 第 n 次重试前等 n × delayMs；测试里设 0

// 可重试的失败最多试 3 次；密钥、额度、认定重试也没用的失败直接抛出
async function withRetry<T>(attempt: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await attempt()
    } catch (e) {
      if (i >= 3 || !(e instanceof GeoError) || !e.retry) throw e
    }
    await sleep(RETRY.delayMs * i)
  }
}

// 计数（本地额度用完、没配密钥时不发请求）
function reserve(provider: Provider, sku: string, exclude?: ReadonlySet<string>) {
  try {
    return reserveApiCall(provider, sku, exclude)
  } catch (e: any) {
    if (e instanceof QuotaExceededError) throw quotaError(provider, e.period)
    if (/^缺少 /.test(e?.message ?? '')) throw noKeyError(provider)
    throw e
  }
}

/**
 * 发一次请求并取回响应文本。fetch 自己抛的错误信息可能带网址或请求头（里面有密钥），
 * 一律换成固定文案。
 */
async function send(service: Provider, url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; ok: boolean; text: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    return { status: res.status, ok: res.ok, text: await res.text() }
  } catch (e: any) {
    throw networkError(service, e?.name === 'TimeoutError' || e?.name === 'AbortError')
  }
}

function parseBody(service: Provider, text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    throw httpError(service, 502) // 200 却不是 JSON：网络登录页、代理出错等
  }
}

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

// search：高德「基础搜索服务」整类（周边、关键字等）合用一份月额度，新接的搜索接口也记在它上面
type AmapSku = 'regeo' | 'search'

// 发一次高德请求；返回解析后的 JSON 与原始文本
async function amapOnce(path: string, sku: AmapSku, key: string, secret: string, baseParams: Record<string, string>, timeoutMs: number): Promise<{ data: any; text: string }> {
  const params: Record<string, string> = { key, ...baseParams }
  if (secret) {
    const raw = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&')
    params.sig = crypto.createHash('md5').update(raw + secret).digest('hex')
  }
  const res = await send('amap', `https://restapi.amap.com${path}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': UA } }, timeoutMs)
  if (!res.ok) throw httpError('amap', res.status)
  const data = parseBody('amap', res.text)
  if (data?.status !== '1') throw amapError(data, skuPeriod('amap', sku))
  return { data, text: res.text }
}

// 高德 GET 请求：每次尝试（含重试）都先计数
const amapGet = (path: string, sku: AmapSku, params: Record<string, string>) =>
  withRetry(() => amapOnce(path, sku, reserve('amap', sku).key, getAmapCreds().secret, params, 15000))

// 高德字段为空时常是 [] 而不是字符串
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

async function geocodeAmap(lat: number, lng: number): Promise<GeocodeResult> {
  const [gLng, gLat] = wgs2gcj(lng, lat)
  const request = { location: `${gLng.toFixed(6)},${gLat.toFixed(6)}`, extensions: 'all', radius: '300', roadlevel: '0' }
  const { data, text } = await amapGet('/v3/geocode/regeo', 'regeo', request)
  const reg = data.regeocode
  const comp = reg?.addressComponent ?? {}
  const city = str(comp.city) ?? str(comp.province) // 直辖市 city 为 []
  const district = str(comp.district)

  const list = amapNearRows(reg)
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
  const { data, text } = await amapGet('/v3/place/around', 'search', request)
  const candidates = amapFarRows(data)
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

// 按名字搜只要这几项（都是 Pro 档，多写不多收费，但用不上）
const GOOGLE_TEXT_FIELD_MASK = ['displayName', 'location', 'addressComponents'].map((f) => `places.${f}`).join(',')

// 发一次 Google 地点搜索（周边或按名字），返回原始响应文本
async function googleOnce(key: string, request: unknown, fieldMask: string, timeoutMs: number, method: 'searchNearby' | 'searchText' = 'searchNearby'): Promise<string> {
  // 请求头放不进去的字符（中文等）：这个密钥肯定不对，不用发
  if (/[^\x21-\x7e]/.test(key)) throw invalidKeyError('google')
  const res = await send(
    'google',
    `https://places.googleapis.com/v1/places:${method}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fieldMask }, body: JSON.stringify(request) },
    timeoutMs,
  )
  if (!res.ok) throw googleError(res.status, res.text)
  return res.text
}

/**
 * 有多个账号时，一个账号的密钥无效或额度用完就换下一个，都用不了才抛出。
 * 被拒绝的密钥记在 ctx 里，本轮后面的地点不再试。
 */
async function googleSearch(request: unknown, ctx: GeoContext, by: 'nearby' | 'text' = 'nearby'): Promise<{ text: string; data: any }> {
  for (;;) {
    let used: { account: string; fingerprint: string } | null = null
    try {
      return await withRetry(async () => {
        const r = reserve('google', by === 'text' ? 'text_search_pro' : 'nearby_pro', new Set(ctx.rejected.keys()))
        used = r
        const text = by === 'text' ? await googleOnce(r.key, request, GOOGLE_TEXT_FIELD_MASK, 15000, 'searchText') : await googleOnce(r.key, request, GOOGLE_FIELD_MASK, 15000)
        return { text, data: parseBody('google', text) }
      })
    } catch (e) {
      if (!(e instanceof GeoError)) throw e
      // 本地额度都满了、剩下没有可用的密钥：之前有密钥被拒绝的，报那个（它需要用户处理）
      if (!used) throw [...ctx.rejected.values()].find((x) => x.kind === 'key') ?? e
      if (e.kind !== 'key' && e.kind !== 'quota') throw e
      const { account, fingerprint } = used as { account: string; fingerprint: string }
      const reason = accountCount('google') > 1 ? new GeoError(e.service, e.kind, `${e.problem}（账号 ${account}）`, e.action) : e
      // 额度按账号算：整个账号跳过；密钥问题只跳过这一个
      for (const fp of e.kind === 'quota' ? accountFingerprints('google', account) : [fingerprint]) ctx.rejected.set(fp, reason)
      if (!hasUsableGoogleKey(ctx)) throw [...ctx.rejected.values()].find((x) => x.kind === 'key') ?? reason
    }
  }
}

const hasUsableGoogleKey = (ctx: GeoContext) => getGoogleKeys().some((k) => !ctx.rejected.has(keyFingerprint(k.key)))

export async function googleNearby(lat: number, lng: number, radius: number, kind: 'near' | 'far', ctx: GeoContext = newGeoContext()): Promise<{ candidates: PlaceCandidate[]; raw: RawRecord }> {
  const request = {
    languageCode: 'zh-CN',
    rankPreference: 'POPULARITY',
    maxResultCount: 20,
    includedTypes: GOOGLE_INCLUDED_TYPES,
    locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
  }
  const { text, data } = await googleSearch(request, ctx)
  const candidates = googleRows(data, kind, lat, lng)
  return { candidates, raw: { provider: 'google', kind, request, response: text } }
}

async function mapboxOnce(token: string, params: Record<string, string>, timeoutMs: number): Promise<{ text: string; data: any }> {
  const url = new URL('https://api.mapbox.com/search/geocode/v6/reverse')
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set('access_token', token)
  const res = await send('mapbox', String(url), { headers: { 'User-Agent': UA, Accept: 'application/json' } }, timeoutMs)
  if (!res.ok) throw mapboxError(res.status)
  return { text: res.text, data: parseBody('mapbox', res.text) }
}

async function geocodeOverseas(lat: number, lng: number, countryCode: string | null, gctx: GeoContext): Promise<GeocodeResult> {
  // 区域名：Mapbox v6。失败则整组失败（抛出）
  // 港澳用 zh 会返回繁体（澳門、中西區），指定简体，和其他地名一致
  const language = countryCode === 'HK' || countryCode === 'MO' ? 'zh-Hans' : 'zh'
  const reqParams = { longitude: String(lng), latitude: String(lat), language, types: 'neighborhood,locality,place,region,country' }
  const { text: mbText, data: mb } = await withRetry(() => mapboxOnce(reserve('mapbox', 'geocode').key, reqParams, 15000))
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
  let failure: GeoError | undefined
  let partial = false
  let warning: string | undefined
  try {
    const r = await googleNearby(lat, lng, 300, 'near', gctx)
    near = r.candidates
    raw.push(r.raw)
  } catch (e: any) {
    partial = true
    if (e instanceof GeoError) failure = e
    warning = e?.message || String(e)
    console.warn(`[Places] ${warning}`)
  }

  const candidates = dedupe([...near, ...areaCandidates(district, city)])
  const pick = pickAutoName('google', candidates, { city, district })
  return { countryCode, provider: 'google', country, city, district, candidates, autoName: pick.name, autoSource: pick.source, raw, warning, partial, failure }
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

// ---------- 按名字搜 ----------

/** 坐标是服务商给的原样，换算见 placeSearch.ts */
export type TextHit = { name: string; lat: number; lng: number; city: string | null; country: string | null }

export async function searchAmapText(query: string): Promise<TextHit[]> {
  const { data } = await amapGet('/v3/place/text', 'search', { keywords: query, offset: '10', page: '1', extensions: 'base' })
  const out: TextHit[] = []
  for (const p of data.pois ?? []) {
    const [lng, lat] = String(p?.location ?? '').split(',').map(Number)
    if (!p?.name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue
    out.push({ name: p.name, lat, lng, city: str(p.cityname) ?? str(p.pname), country: null })
  }
  return out
}

export async function searchGoogleText(query: string): Promise<TextHit[]> {
  const { data } = await googleSearch({ textQuery: query, languageCode: 'zh-CN', pageSize: 10 }, newGeoContext(), 'text')
  const out: TextHit[] = []
  for (const p of data?.places ?? []) {
    const { latitude: lat, longitude: lng } = p?.location ?? {}
    if (!p?.displayName?.text || !Number.isFinite(lat) || !Number.isFinite(lng)) continue
    const part = (type: string): string | null => str(p.addressComponents?.find((c: any) => c?.types?.includes(type))?.longText)
    out.push({ name: p.displayName.text, lat, lng, city: part('locality') ?? part('administrative_area_level_1'), country: part('country') })
  }
  return out
}

// ---------- 入口 ----------

export async function geocodePlace(lat: number, lng: number, ctx: GeoContext = newGeoContext()): Promise<GeocodeResult> {
  const code = regionCode(lat, lng)
  if (code === 'CN') return geocodeAmap(lat, lng)
  return geocodeOverseas(lat, lng, code, ctx)
}

// ---------- 保存密钥时的检查 ----------

export type KeyCheck = { status: 'ok' | 'rejected' | 'unknown'; message: string }

const CHECK_TIMEOUT = 10000

/** 用刚保存的那一个密钥发 1 次真实请求（计入用量，不重试） */
export async function checkApiKey(provider: Provider, account: string, key: string, secret: string | null): Promise<KeyCheck> {
  try {
    const sku = provider === 'amap' ? 'regeo' : provider === 'google' ? 'nearby_pro' : 'geocode'
    try {
      reserveForKey(provider, sku, account, key)
    } catch (e) {
      if (!(e instanceof QuotaExceededError)) throw e
      // 本地计数已到上限：没有发请求，密钥对不对不知道
      return { status: 'unknown', message: `已保存，未能检查密钥：${quotaError(provider, e.period).problem}` }
    }
    if (provider === 'amap') {
      await amapOnce('/v3/geocode/regeo', 'regeo', key, secret ?? '', { location: '116.397000,39.908000' }, CHECK_TIMEOUT)
    } else if (provider === 'google') {
      const request = { maxResultCount: 1, locationRestriction: { circle: { center: { latitude: 35.6812, longitude: 139.7671 }, radius: 50 } } }
      await googleOnce(key, request, 'places.id', CHECK_TIMEOUT)
    } else {
      await mapboxOnce(key, { longitude: '139.7671', latitude: '35.6812', types: 'country' }, CHECK_TIMEOUT)
    }
    return { status: 'ok', message: '已保存，密钥可以使用' }
  } catch (e) {
    if (!(e instanceof GeoError)) return { status: 'unknown', message: '已保存，未能检查密钥' }
    if (e.kind === 'key') {
      const action = e.action.includes('控制台') || e.action.includes('工单') ? e.action : e.action.includes('签名') ? '请检查签名密钥后重新保存' : '请检查后重新保存'
      return { status: 'rejected', message: `已保存，但密钥无法使用：${e.problem}，${action}` }
    }
    if (e.kind === 'quota') return { status: 'rejected', message: `已保存，但密钥暂时无法使用：${e.message}` }
    return { status: 'unknown', message: `已保存，未能检查密钥：${e.problem}` }
  }
}
