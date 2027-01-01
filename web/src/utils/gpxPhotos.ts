import type { Photo, usePhotosStore } from '../stores/photos'
import type { PhotoPlacePatch } from '../composables/appEvents'
import { matchTrack, type GpxTrack, type LinkProblem } from './gpx'
import { parseOffsetMinutes, photoDayKey, takenMs } from './localDay'
import { isUnplaced } from './photoPoint'

type GpxPhoto = Pick<Photo, 'id' | 'dateTaken' | 'tzOffset' | 'tzInferred' | 'timeFromFile' | 'timePending' | 'timeMayBeFromName' | 'cameraName' | 'bodySerial' | 'exif' | 'hasExposure'>

// 只有能辨认机身的照片才共用补充时区。同一型号可能来自不同机身。
export const zoneKey = (p: GpxPhoto) => JSON.stringify(p.bodySerial ? [p.bodySerial, p.cameraName || null] : [p.id])

/**
 * 拍摄时间能不能用来对轨迹。文件修改时间、升级后还没从原图补读的、可能只是从文件名推的都不行；
 * 既没有时区也没有任何相机信息的，时间来历不明，同样不用
 */
export function hasReliableTime(p: GpxPhoto): boolean {
  if (!p.dateTaken || p.timeFromFile || p.timePending || p.timeMayBeFromName) return false
  return !!(p.tzOffset || p.cameraName || p.hasExposure || p.exif?.ExposureTime)
}

/** 只在本机按轨迹首尾 UTC 日期各放宽一天，容纳跨日时区。
 * 文件日期只用于把待跳过的照片列出来，能否填写仍由 matchPhoto 判断。 */
export function trackCandidates(items: Photo[], track: GpxTrack): Photo[] {
  const { t, order } = track
  const day = (i: number, delta: number) => new Date(t[order[i]] + delta * 86_400_000).toISOString().slice(0, 10)
  const first = day(0, -1), last = day(order.length - 1, 1)
  return items.filter(photo => {
    const date = photoDayKey(photo)
    return !!date && date >= first && date <= last
  })
}

export function trackPhotos(items: Photo[], track: GpxTrack): Photo[] {
  return orderTrackPhotos(trackCandidates(items, track))
}

export function orderTrackPhotos(items: Photo[]): Photo[] {
  const rows: { photo: Photo; at: number }[] = []
  for (const photo of items) {
    const at = hasReliableTime(photo) ? takenMs(photo) : null
    rows.push({ photo, at: at ?? Infinity })
  }
  return rows.sort((a, b) => a.at - b.at || a.photo.id.localeCompare(b.photo.id)).map(r => r.photo)
}

/** 补时区、调间隔和图库变化只能缩小勾选；重新可填时也要用户重新选。 */
export function keepReady(picked: Set<string>, ready: Set<string>) {
  return new Set([...picked].filter(id => ready.has(id)))
}

export type GpxSave = {
  signal: AbortSignal; databaseId: string; trackId: number
  updated: PhotoPlacePatch[]; previous: unknown[]
}

// 同库重读时暂存回执，读完核对整批手动位置。是否还能撤销最终由服务端校验。
export function visibleGpxSaves(store: ReturnType<typeof usePhotosStore>, saves: GpxSave[]) {
  if (!saves.length || !store.databaseId || store.writesInvalid || store.refreshing) return []
  const byId = new Map(store.items.map(p => [p.id, p]))
  return saves.filter(s => !s.signal.aborted && s.databaseId === store.databaseId && s.updated.length && s.updated.every(saved => {
    const p = byId.get(saved.id)
    return p?.manualLat != null && p.manualLat === saved.manualLat && p.geoLng === saved.geoLng
      && p.placeOverride === saved.placeOverride && p.manualName === saved.manualName
  }))
}

// 推断时区也要用户选择，不根据附近的轨迹点调整照片时间。
export const zoneOf = (p: GpxPhoto, fallback?: string) => !p.tzInferred && parseOffsetMinutes(p.tzOffset) != null ? p.tzOffset! : fallback || null

// 提交核对的是原库记录，不能把本次估算选用的时区写进核对条件。
export const fillExpectation = (p: GpxPhoto) => ({
  id: p.id, dateTaken: p.dateTaken!, tzOffset: p.tzOffset ?? null, tzInferred: p.tzInferred ?? null,
})

export function photoInstant(p: GpxPhoto, fallback?: string): number | null {
  const zone = zoneOf(p, fallback)
  return zone && hasReliableTime(p) ? takenMs({ dateTaken: p.dateTaken, tzOffset: zone }) : null
}

export type SkipReason = 'placed' | 'time' | 'zone' | 'outside' | LinkProblem
export type PhotoMatch = { ok: true; at: number; lat: number; lng: number; before: number; after: number } | { ok: false; why: SkipReason }

/** 可填照片按拍摄时刻排列。其余缺位置的紧随其后，已有位置的置底，各组内保留原顺序。 */
export function reviewPhotos(photos: Photo[], results: ReadonlyMap<string, PhotoMatch | null>) {
  const ready: { p: Photo; m: Extract<PhotoMatch, { ok: true }> }[] = []
  const skipped: Photo[] = []
  const placed: Photo[] = []
  for (const p of photos) {
    const m = results.get(p.id)
    if (m?.ok) ready.push({ p, m })
    else if (m?.ok === false && m.why === 'placed') placed.push(p)
    else skipped.push(p)
  }
  ready.sort((a, b) => a.m.at - b.m.at)
  return { ready, ordered: [...ready.map(row => row.p), ...skipped, ...placed] }
}

/** 还没选轨迹时，能对时的照片返回 null */
export function matchPhoto(p: Photo, track: GpxTrack | null, fallback: string | undefined, limitMs: number): PhotoMatch | null {
  if (!isUnplaced(p)) return { ok: false, why: 'placed' }
  if (!hasReliableTime(p)) return { ok: false, why: 'time' }
  const at = photoInstant(p, fallback)
  if (at == null) return { ok: false, why: 'zone' }
  if (!track) return null
  const m = matchTrack(track, at, limitMs)
  return m.ok === false ? m : { ...m, at }
}
