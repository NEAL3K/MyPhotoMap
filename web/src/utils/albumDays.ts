import type { Photo } from '../stores/photos'
import type { AlbumDay } from '../components/album/types'
import { dayPlaceLabel } from './dayPlaceLabel'
import { photoDayKey } from './localDay'
import { inPortfolio } from './portfolio'

function takenTime(p: Photo): number {
  const t = p.dateTaken ? new Date(p.dateTaken).getTime() : NaN
  return isNaN(t) ? Infinity : t
}

/** 按拍摄时间升序（缺日期的排最后），时间相同保持原顺序 */
export function sortByTime(photos: Photo[]): Photo[] {
  return photos
    .map((p, i) => ({ p, i, t: takenTime(p) }))
    .sort((a, b) => (a.t === b.t ? a.i - b.i : a.t - b.t))
    .map((x) => x.p)
}

/**
 * 把一本相册的照片按天聚成团（时间正序）。
 * onlyEdited 时只保留成片，没有成片的日子整天不出现；地点按当天全部照片取，与是否筛选无关。
 */
export function groupAlbumDays(photos: Photo[], onlyEdited: boolean): AlbumDay[] {
  const map = new Map<string, Photo[]>()
  for (const p of sortByTime(photos)) {
    // “一天”与画廊、服务端同一规则（拍摄地当地日期）
    const key = photoDayKey(p) ?? '未知日期'
    const list = map.get(key)
    if (list) list.push(p)
    else map.set(key, [p])
  }
  const out: AlbumDay[] = []
  for (const [key, all] of map) {
    const shown = onlyEdited ? all.filter(inPortfolio) : all
    if (!shown.length) continue
    out.push({
      key,
      dateLabel: key.replace(/-/g, '.'),
      place: dayPlaceLabel(all),
      photos: shown,
      editedCount: onlyEdited ? shown.length : all.filter(inPortfolio).length,
    })
  }
  return out
}
