import type { Photo } from '../stores/photos'
import type { YearGroup } from './groupPhotosByDate'

export type GalleryScope = 'results' | 'all'

// 两个范围都沿用画廊的卡片顺序。连拍 / 包围曝光在封面位置展开，成员跟随当天的正序 / 倒序。
export function galleryViewerOrder(groups: YearGroup[], ascending: boolean): Photo[] {
  return groups.flatMap((y) =>
    y.months.flatMap((m) =>
      m.days.flatMap((d) =>
        d.cards.flatMap((c) => c.seq ? (ascending ? c.seq.members : [...c.seq.members].reverse()) : [c.photo])
      )
    )
  )
}

// results 取自当前画廊仍有卡片的照片，不能直接拿可能已过期的查询 id。
export function resultPhotoId(
  gallery: readonly Pick<Photo, 'id'>[],
  results: ReadonlyMap<string, unknown>,
  current: string,
  origin: string,
  visited: ReadonlySet<string>,
): string | null {
  const at = gallery.findIndex((p) => p.id === current)
  if (at < 0 || !results.size) return null
  if (results.has(current)) return current
  if (results.has(origin)) return origin
  let recent = null
  for (const id of visited) if (results.has(id)) recent = id
  if (recent) return recent

  // 出发照片不再命中时，从它原来的位置向两边找，等距先取下一张。已被移除则从当前照片找。
  const start = gallery.findIndex((p) => p.id === origin)
  const anchor = start < 0 ? at : start
  for (let i = 1; i < gallery.length; i++) {
    const next = gallery[anchor + i]
    if (next && results.has(next.id)) return next.id
    const prev = gallery[anchor - i]
    if (prev && results.has(prev.id)) return prev.id
  }
  return null
}
