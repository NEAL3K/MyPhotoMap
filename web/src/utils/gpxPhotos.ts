import type { Photo } from '../stores/photos'
import { matchTrack, type GpxTrack, type LinkProblem } from './gpx'
import { parseOffsetMinutes, photoDayKey, takenMs } from './localDay'
import { isUnplaced } from './photoPoint'

/** 照片和 GPX 轨迹对时：照片用什么时刻去找位置，为什么找不到。校时只用于匹配，不改拍摄时间 */

/** 一台相机的校时：zone 只用于没有时区的照片；seconds 是相机时钟偏了多少，fast 为真是快了，否则是慢了 */
export type CameraClock = { zone: string; fast: boolean; seconds: number }

type GpxPhoto = Pick<Photo, 'id' | 'dateTaken' | 'tzOffset' | 'timeFromFile' | 'timePending' | 'timeMayBeFromName' | 'cameraName' | 'bodySerial' | 'exif'>

/** 同一台机身算一台相机；没有机身序列号时按相机名。两样都没有的认不出是哪台，各算各的，不共用校时 */
export const cameraKey = (p: GpxPhoto) => JSON.stringify(p.bodySerial || p.cameraName ? [p.bodySerial || null, p.cameraName || null] : [p.id])

/**
 * 拍摄时间能不能用来对轨迹。文件修改时间、升级后还没从原图补读的、可能只是从文件名推的都不行；
 * 既没有时区也没有任何相机信息的，时间来历不明，同样不用
 */
export function hasReliableTime(p: GpxPhoto): boolean {
  if (!p.dateTaken || p.timeFromFile || p.timePending || p.timeMayBeFromName) return false
  return !!(p.tzOffset || p.cameraName || p.exif?.ExposureTime)
}

/** 只在本机按轨迹首尾 UTC 日期各放宽一天，容纳跨日时区和相机误差。
 * 文件日期只用于把待跳过的照片列出来，能否填写仍由 matchPhoto 判断。 */
export function trackPhotos(items: Photo[], track: GpxTrack): Photo[] {
  const { t, order } = track
  const day = (i: number, delta: number) => new Date(t[order[i]] + delta * 86_400_000).toISOString().slice(0, 10)
  const first = day(0, -1), last = day(order.length - 1, 1)
  const rows: { photo: Photo; at: number }[] = []
  for (const photo of items) {
    const date = photoDayKey(photo)
    if (!date || date < first || date > last) continue
    const at = hasReliableTime(photo) ? takenMs(photo) : null
    rows.push({ photo, at: at ?? Infinity })
  }
  return rows.sort((a, b) => a.at - b.at || a.photo.id.localeCompare(b.photo.id)).map(r => r.photo)
}

/** 校时、调间隔和图库变化只能缩小勾选；重新可填时也要用户重新选。 */
export function keepReady(picked: Set<string>, ready: Set<string>) {
  return new Set([...picked].filter(id => ready.has(id)))
}

/** 照片自己的有效时区优先，没有才用给这台相机选的 */
export const zoneOf = (p: GpxPhoto, clock?: CameraClock) => (parseOffsetMinutes(p.tzOffset) != null ? p.tzOffset! : clock?.zone || null)

export const drift = (c?: CameraClock) => (c ? (c.fast ? 1 : -1) * c.seconds * 1000 : 0)

/** 校时后的拍摄时刻（毫秒）；时间不可靠或缺时区为 null */
export function photoInstant(p: GpxPhoto, clock?: CameraClock): number | null {
  const zone = zoneOf(p, clock)
  const at = zone && hasReliableTime(p) ? takenMs({ dateTaken: p.dateTaken, tzOffset: zone }) : null
  return at == null ? null : at - drift(clock)
}

export type SkipReason = 'placed' | 'time' | 'zone' | 'outside' | LinkProblem
export type PhotoMatch = { ok: true; at: number; lat: number; lng: number; before: number; after: number } | { ok: false; why: SkipReason }

/** 可填照片按校时后的时刻排列。其余缺位置的紧随其后，已有位置的置底，各组内保留原顺序。 */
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
export function matchPhoto(p: Photo, track: GpxTrack | null, clock: CameraClock | undefined, limitMs: number): PhotoMatch | null {
  if (!isUnplaced(p)) return { ok: false, why: 'placed' }
  if (!hasReliableTime(p)) return { ok: false, why: 'time' }
  const at = photoInstant(p, clock)
  if (at == null) return { ok: false, why: 'zone' }
  if (!track) return null
  const m = matchTrack(track, at, limitMs)
  return m.ok === false ? m : { ...m, at }
}

/** 让这张照片正好对上某个轨迹时刻，相机时钟要按多少算；相差超过一天返回 null */
export function alignClock(p: GpxPhoto, clock: CameraClock, trackMs: number): CameraClock | null {
  const at = photoInstant(p, { ...clock, seconds: 0 })
  if (at == null) return null
  const seconds = Math.round((at - trackMs) / 1000)
  return Math.abs(seconds) < 86400 ? { ...clock, fast: seconds > 0, seconds: Math.abs(seconds) } : null
}
