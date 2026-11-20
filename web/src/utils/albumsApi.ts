/** 相册接口的读取封装和相册墙用到的文字格式化（只读，不涉及令牌） */

export type AlbumSummary = {
  id: number
  name: string
  description: string | null
  position: number | null
  coverPhotoId: string | null
  photoCount: number
  editedCount: number
  dateFrom: string | null // 'YYYY-MM-DD'
  dateTo: string | null
  topCities: { city: string; count: number }[]
  previewPhotoIds: string[] // 第一张是封面
}

export type LooseSummary = {
  photoCount: number
  dateFrom: string | null
  dateTo: string | null
  previewPhotoIds: string[]
}

/** 相册不存在（已被删除）时抛出，页面据此显示友好提示 */
export class AlbumNotFoundError extends Error {
  constructor() {
    super('相册不存在')
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (res.status === 404) throw new AlbumNotFoundError()
  if (!res.ok) {
    let msg = ''
    try {
      msg = (await res.json())?.error ?? ''
    } catch { /* 响应不是 JSON */ }
    throw new Error(msg || `读取失败（${res.status}）`)
  }
  return res.json() as Promise<T>
}

export const fetchAlbums = () => getJson<AlbumSummary[]>('/api/albums')
export const fetchLoose = () => getJson<LooseSummary>('/api/albums/loose')
export const fetchAlbum = (id: number) => getJson<AlbumSummary>(`/api/albums/${id}`)

/** 取一本相册（或散页）里全部照片的 id，按拍摄时间正序；分页拉完 */
export async function fetchMemberIds(id: number | 'loose'): Promise<string[]> {
  const base = id === 'loose' ? '/api/albums/loose/photos' : `/api/albums/${id}/photos`
  const PAGE = 5000
  const ids: string[] = []
  for (;;) {
    const r = await getJson<{ total: number; photos: { id: string }[] }>(`${base}?limit=${PAGE}&offset=${ids.length}`)
    for (const p of r.photos) ids.push(p.id)
    if (!r.photos.length || ids.length >= r.total) return ids
  }
}

const dot = (d: string) => d.replace(/-/g, '.')

/** 日期范围：同一天只写一天；同一年写成 2025.08.18 – 09.05；跨年两端都写全 */
export function formatRange(from: string | null, to: string | null): string {
  if (!from && !to) return ''
  if (!from || !to || from === to) return dot((from || to) as string)
  return from.slice(0, 4) === to.slice(0, 4) ? `${dot(from)} – ${dot(to).slice(5)}` : `${dot(from)} – ${dot(to)}`
}

/** 相册墙卡片的第二行：城市（最多 3 个）· 张数 · 成片数 */
export function formatCounts(a: Pick<AlbumSummary, 'topCities' | 'photoCount' | 'editedCount'>): string {
  const parts = a.topCities.slice(0, 3).map((c) => c.city)
  parts.push(`${a.photoCount} 张`)
  if (a.editedCount > 0) parts.push(`成片 ${a.editedCount}`)
  return parts.join(' · ')
}
