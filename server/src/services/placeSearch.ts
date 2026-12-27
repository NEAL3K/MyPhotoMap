import { ApiError } from '../utils/apiError'
import { gcj2wgs } from '../utils/gcj02'
import { getAmapCreds, getGoogleKeys } from './apiKeys'
import { searchAmapText, searchGoogleText } from './geo'
import { GeoError } from './geoErrors'
import { regionCode, usesAmap } from './region'

// 搜索只请求选中的一家。地区判断和密钥可用性由服务端给出，浏览器不接触密钥。
export function searchOptions(lat?: number, lng?: number) {
  const amap = !!getAmapCreds().key
  const google = getGoogleKeys().length > 0
  const mainland = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && usesAmap(lat, lng)
  return { amap, google, provider: amap && (mainland || !google) ? 'amap' : 'google' }
}

export type PlaceHit = {
  name: string
  lat: number // WGS-84
  lng: number
  city: string | null
  country: string | null
  provider: 'amap' | 'google'
}

export type PlaceSearchResult = { results: PlaceHit[]; warnings: string[] }

const MAX_QUERY = 60

async function amap(query: string): Promise<PlaceHit[]> {
  return (await searchAmapText(query)).flatMap((h) => {
    const [lng, lat] = gcj2wgs(h.lng, h.lat)
    // 港澳台和国外由 Google 负责
    return usesAmap(lat, lng) ? [{ name: h.name, lat, lng, city: h.city, country: '中国', provider: 'amap' as const }] : []
  })
}

async function google(query: string): Promise<PlaceHit[]> {
  return (await searchGoogleText(query)).flatMap((h) => {
    const region = regionCode(h.lat, h.lng)
    // 香港、澳门没有城市一级，Google 给的是「九龍」之类的分区。港澳台的坐标就是 WGS-84（用公开地标核对过），不用换算
    const city = region === 'HK' || region === 'MO' ? h.country : h.city
    if (region !== 'CN') return [{ name: h.name, lat: h.lat, lng: h.lng, city, country: h.country, provider: 'google' as const }]
    // Google 在中国大陆给的也是 GCJ-02
    const [lng, lat] = gcj2wgs(h.lng, h.lat)
    return [{ name: h.name, lat, lng, city: h.city, country: h.country, provider: 'google' as const }]
  })
}

export async function searchPlaces(raw: unknown, provider?: unknown): Promise<PlaceSearchResult> {
  const query = typeof raw === 'string' ? raw.trim() : ''
  if (!query) throw new ApiError(400, '请输入要搜索的地名')
  if (query.length > MAX_QUERY) throw new ApiError(400, `搜索内容不能超过 ${MAX_QUERY} 个字符`)
  const options = searchOptions()
  if (!options.amap && !options.google) throw new ApiError(409, '尚未配置高德地图或 Google Places 密钥，请到「接口与额度」填写')
  const selected = provider ?? options.provider
  if (selected !== 'amap' && selected !== 'google') throw new ApiError(400, '请选择高德或 Google')
  if (!options[selected]) throw new ApiError(409, '尚未配置所选地图服务的密钥')
  try {
    return { results: await (selected === 'amap' ? amap(query) : google(query)), warnings: [] }
  } catch (e) {
    if (e instanceof GeoError) throw new ApiError(502, e.message)
    throw e
  }
}
