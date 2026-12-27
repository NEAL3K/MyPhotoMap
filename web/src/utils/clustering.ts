export interface PhotoMarker {
  id: string
  latitude: number
  longitude: number
  isFinal?: number
  title?: string
  thumbnailUrl?: string
  thumbnailHash?: string
  dateTaken?: string
  tzOffset?: string | null
  localDay?: string // 拍摄地当地日期 YYYY-MM-DD
  city?: string | null
  country?: string | null
  locationName?: string | null
  // exif?: any
}

export interface ClusterPoint {
  type: 'Feature'
  geometry: { type: 'Point'; coordinates: [number, number] }
  properties: {
    cluster?: true
    point_count?: number
    point_count_abbreviated?: string
    marker?: PhotoMarker
    clusteredPhotos?: PhotoMarker[]
  }
}

export function clusterMarkers(markers: PhotoMarker[], zoom: number): ClusterPoint[] {
  if (!markers.length) return []
  if (zoom >= 15) {
    return markers.map((marker) => ({
      type: 'Feature' as const,
      properties: { marker },
      geometry: { type: 'Point' as const, coordinates: [marker.longitude, marker.latitude] },
    }))
  }

  const clusters: ClusterPoint[] = []
  const processed = new Set<string>()
  const threshold = Math.max(0.001, 0.01 / Math.pow(2, zoom - 10))

  for (const marker of markers) {
    if (processed.has(marker.id)) continue
    const nearby = [marker]
    processed.add(marker.id)
    for (const other of markers) {
      if (processed.has(other.id)) continue
      const distance = Math.hypot(marker.longitude - other.longitude, marker.latitude - other.latitude)
      if (distance < threshold) {
        nearby.push(other)
        processed.add(other.id)
      }
    }
    if (nearby.length === 1) {
      clusters.push({
        type: 'Feature',
        properties: { marker },
        geometry: { type: 'Point', coordinates: [marker.longitude, marker.latitude] },
      })
    } else {
      const centerLng = nearby.reduce((s, m) => s + m.longitude, 0) / nearby.length
      const centerLat = nearby.reduce((s, m) => s + m.latitude, 0) / nearby.length
      clusters.push({
        type: 'Feature',
        properties: {
          cluster: true,
          point_count: nearby.length,
          point_count_abbreviated: String(nearby.length),
          marker: nearby[0],
          clusteredPhotos: nearby,
        },
        geometry: { type: 'Point', coordinates: [centerLng, centerLat] },
      })
    }
  }
  return clusters
}

export function photosToMarkers(photos: any[]): PhotoMarker[] {
  return photos
    .filter((p) => p.latitude != null && p.longitude != null)
    .map((p) => ({
      id: p.id,
      latitude: p.latitude,
      longitude: p.longitude,
      isFinal: p.isFinal,
      title: p.title,
      thumbnailUrl: p.thumbnailUrl,
      thumbnailHash: p.thumbnailHash,
      dateTaken: p.dateTaken,
      tzOffset: p.tzOffset,
      localDay: p.localDay,
      city: p.city,
      country: p.country,
      locationName: p.locationName,
    }))
}

/** 标准、卫星气泡只使用原有字段，重读位置时复用未变化的对象。 */
export function bubbleMarker({ city, country, locationName, isFinal, ...marker }: PhotoMarker, previous?: PhotoMarker): PhotoMarker {
  if (previous && (Object.keys(marker) as (keyof typeof marker)[]).every(k => previous[k] === marker[k])) return previous
  return marker
}
