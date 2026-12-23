import { ApiError } from '../utils/apiError'
import { gcj2wgs } from '../utils/gcj02'
import { getAmapCreds, getGoogleKeys } from './apiKeys'
import { searchAmapText, searchGoogleText } from './geo'
import { GeoError } from './geoErrors'
import { regionCode, usesAmap } from './region'

/**
 * 按名字搜地点：中国大陆用高德，其他地区用 Google，两家同时请求，没配密钥的那家跳过。
 * 只在用户按回车或点搜索时请求。搜不到时两家都可能给出不相关的地点，所以每条带上城市，由用户自己选
 */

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

async function google(query: string, mainlandToo: boolean): Promise<PlaceHit[]> {
  return (await searchGoogleText(query)).flatMap((h) => {
    const region = regionCode(h.lat, h.lng)
    // 香港、澳门没有城市一级，Google 给的是「九龍」之类的分区。港澳台的坐标就是 WGS-84（用公开地标核对过），不用换算
    const city = region === 'HK' || region === 'MO' ? h.country : h.city
    if (region !== 'CN') return [{ name: h.name, lat: h.lat, lng: h.lng, city, country: h.country, provider: 'google' as const }]
    if (!mainlandToo) return []
    // Google 在中国大陆给的也是 GCJ-02
    const [lng, lat] = gcj2wgs(h.lng, h.lat)
    return [{ name: h.name, lat, lng, city: h.city, country: h.country, provider: 'google' as const }]
  })
}

export async function searchPlaces(raw: unknown): Promise<PlaceSearchResult> {
  const query = typeof raw === 'string' ? raw.trim() : ''
  if (!query) throw new ApiError(400, '请输入要搜索的地名')
  if (query.length > MAX_QUERY) throw new ApiError(400, `搜索内容不能超过 ${MAX_QUERY} 个字符`)
  const hasAmap = !!getAmapCreds().key
  const hasGoogle = getGoogleKeys().length > 0
  if (!hasAmap && !hasGoogle) throw new ApiError(409, '尚未配置高德地图或 Google Places 密钥，请到「接口与额度」填写')

  const settled = await Promise.allSettled([hasAmap ? amap(query) : [], hasGoogle ? google(query, !hasAmap) : []])
  const warnings: string[] = []
  const results = settled.flatMap((s) => {
    if (s.status === 'fulfilled') return s.value
    if (!(s.reason instanceof GeoError)) throw s.reason
    warnings.push(s.reason.message)
    return []
  })
  if (warnings.length === Number(hasAmap) + Number(hasGoogle)) throw new ApiError(502, warnings.join('；'))
  return { results, warnings }
}
