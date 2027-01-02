import type { PhotoMarker } from './clustering'

type Point = PhotoMarker & { seq: number }
type Delta = {
  full: boolean
  version: string
  names: string[]
  removed: string[]
  rows: [number,string,number,number,number,string,number,number,number,number,number,number,(string | number | null)?][]
}

export function mergeLocations(previous: Point[], { full, names, rows, removed }: Delta): Point[] {
  const points = rows.map(([seq,id,isFinal,latitude,longitude,dateTaken,tz,day,country,city,name,thumb,mini]) => ({
    seq, id, isFinal, latitude, longitude, dateTaken, tzOffset: names[tz], localDay: names[day],
    country: names[country], city: names[city], locationName: names[name], thumbnailUrl: names[thumb],
    // server/src/services/locationData.ts 将标准地址压缩为版本字符串。
    miniThumbnailUrl: mini == null ? null : typeof mini === 'number' ? names[mini] : `/mini-thumb/${id}.webp?v=${mini}`,
  }))
  if (full) return points
  if (!removed.length && !points.length) return previous
  const byId = new Map(previous.map(p => [p.id, p]))
  for (const id of removed) byId.delete(id)
  for (const p of points) byId.set(p.id, p)
  return [...byId.values()].sort((a, b) => a.seq - b.seq)
}

let cache: { version: string; points: Point[] } = { version: '', points: [] }
export async function requestLocations(signal: AbortSignal) {
  const old = cache
  const response = await fetch('/api/photos/locations?since=' + encodeURIComponent(old.version), { signal })
  if (!response.ok) return null
  const patch: Delta = await response.json()
  const result = { version: patch.version, points: mergeLocations(old.points, patch) }
  if (!signal.aborted && cache === old) cache = result
  return result
}
