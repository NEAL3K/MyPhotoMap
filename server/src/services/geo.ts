import { MAPBOX } from '../config'

export interface GeoResult {
  country?: string | null
  city?: string | null
  locationName?: string | null
}

export async function reverseGeocode(lng?: number, lat?: number, lang: 'zh' | 'en' = 'zh'): Promise<GeoResult> {
  if (!MAPBOX.TOKEN || lng == null || lat == null) return {}
  const url = new URL(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json`)
  url.searchParams.set('access_token', MAPBOX.TOKEN)
  url.searchParams.set('language', lang)
  url.searchParams.set('limit', '1')
  try {
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } })
    if (!res.ok) return {}
    const data = await res.json()
    const feat = data?.features?.[0]
    if (!feat) return {}
    const context: Array<{ id: string; text: string }> = feat.context || []
    const country = (context.find(c => c.id.startsWith('country'))?.text || null) as string | null
    const place = (context.find(c => c.id.startsWith('place'))?.text || null) as string | null
    const region = (context.find(c => c.id.startsWith('region'))?.text || null) as string | null
    const city = place || region || null
    return { country, city, locationName: (feat.text as string) || city || country || null }
  } catch {
    return {}
  }
}

