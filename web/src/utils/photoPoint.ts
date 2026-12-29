/**
 * 照片在地图上的位置，只从这里取：服务端算好的 geoLat / geoLng（手动优先，回退到自带 GPS），
 * 不要直接读 latitude / longitude 或 EXIF 里的坐标
 */
type Located = { geoLat?: number | null; geoLng?: number | null; latitude?: number | null; longitude?: number | null; manualLat?: number | null; locationName?: string | null }

export function photoPoint(p: Located): { lat: number; lng: number } | null {
  const { geoLat: lat, geoLng: lng } = p
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
}

/** 照片自带 GPS */
export const hasOwnGps = (p: Located) => p.latitude != null && p.longitude != null

/** 没有地点：没有坐标，也没有只写名字（与服务端 placeSuggest.ts 的 UNPLACED_SQL 一致） */
export const isUnplaced = (p: Located) => !photoPoint(p) && !p.locationName

/** 地点是手动填的：坐标是填的，或只写了名字 */
export const isFilled = (p: Located) => !hasOwnGps(p) && !isUnplaced(p)

/** 两点间球面距离（米），与服务端 utils/gcj02.ts 的 distanceMeters 是同一个公式 */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}
