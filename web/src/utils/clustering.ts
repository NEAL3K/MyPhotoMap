export interface PhotoMarker {
  id: string
  latitude: number
  longitude: number
  isFinal?: number
  title?: string
  thumbnailUrl?: string
  miniThumbnailUrl?: string | null
  thumbnailHash?: string
  dateTaken?: string
  tzOffset?: string | null
  localDay?: string // 拍摄地当地日期 YYYY-MM-DD
  city?: string | null
  country?: string | null
  locationName?: string | null
  // exif?: any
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
      miniThumbnailUrl: p.miniThumbnailUrl,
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
