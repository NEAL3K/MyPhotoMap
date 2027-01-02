import { ui, isEnglish } from '../composables/uiText'
import type { PhotoPlacePatch } from '../composables/appEvents'
import type { PlaceGroupSummary } from '../stores/photos'
import { usePhotosStore } from '../stores/photos'
import { distanceMeters } from './photoPoint'

/** 没有 GPS 的照片填地点、常用地点、按名字搜地点：接口和界面共用的规则 */

export type LatLng = { lat: number; lng: number }

export interface PlaceSuggestion extends LatLng {
  photoId: string
  groupId: number | null
  name: string | null
  country: string | null
  city: string | null
  /** 参考照片比这张早（负）或晚（正）多少毫秒 */
  offsetMs: number
}

export interface UnplacedPhoto {
  id: string
  thumbnailUrl: string | null
  dateTaken: string | null
}

export interface UnplacedGroup {
  id: string
  day: string | null
  startTime: string | null
  endTime: string | null
  photoCount: number
  photos: UnplacedPhoto[]
  suggestions: Pick<PlaceSuggestion, 'name'>[]
}

export interface FavoritePlace extends LatLng {
  id: number
  name: string
  radius: number
  photoCount: number
  coverThumbnailUrl: string | null
  originalNames: string[]
  excludedNames: string[]
}

export interface PlaceHit extends LatLng {
  name: string
  city: string | null
  country: string | null
  provider: 'amap' | 'google'
}

/** 主人手动写过的地名；坐标是用着它的最近那张照片的 */
export interface HandName extends LatLng {
  name: string
  city: string | null
  country: string | null
  groupId: number | null
}

/** 选中的一个地点；lat 为 null 是只写名字 */
export interface PlaceChoice {
  key: string
  kind: 'reference' | 'map' | 'suggestion' | 'favorite' | 'hand' | 'candidate' | 'far' | 'album' | 'web' | 'name' | 'current'
  name: string | null
  lat: number | null
  lng: number | null
  city: string | null
  country: string | null
  groupId: number | null
  meta: string
  /** 自动挑选的那个地名 */
  auto?: boolean
}

export type FillPlace = Pick<PlaceChoice, 'name' | 'lat' | 'lng' | 'city' | 'country' | 'groupId'>
export type FillItem = { photoIds: string[]; place: FillPlace | null }

/** 拖动时即时限制常用地点的半径范围（米），与服务端 favoritePlaces.ts 的 FAVORITE_RADIUS 一致 */
export const FAVORITE_RADIUS = { min: 50, max: 500, step: 10, default: 200 }
/** 未命名的地点在界面上的叫法 */
export const UNNAMED_PLACE = '未命名'

async function request<T>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const path = `/api/places${url}`
  const init = {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }
  const res = signal ? await usePhotosStore().requestPlaceWrite(path, init, signal) : await fetch(path, init)
  if (!res.ok) {
    let msg = ''
    try { msg = (await res.json()).error } catch { /* 非 JSON */ }
    throw Object.assign(new Error(msg || (isEnglish.value ? `Request failed (${res.status})` : `请求失败（${res.status}）`)), { status: res.status })
  }
  return await res.json()
}

type Changed = { updated: PhotoPlacePatch[]; rev: string }
/** 改动写到已读进来的照片上（同一编号的推送不再处理） */
async function change<T extends Changed>(url: string, method: string, body: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const store = usePhotosStore()
  const revision = store.libraryRevision
  const r = await request<T>(url, method, body, signal)
  signal?.throwIfAborted()
  if (revision === store.libraryRevision) store.applyPlaces(r.rev, r.updated)
  return r
}

export const nearbyAt = (point: LatLng, far = false) => request<{
  candidates: { name: string; label?: string; lat?: number; lng?: number }[]; city: string | null; country: string | null; warning?: string
}>('/nearby', 'POST', { ...point, far })
type Stamp = string | number | null
type SegmentRow = [string, number, Stamp, Stamp, number, number, number, ...string[]]
const time = (s: Stamp) => typeof s === 'number' ? new Date(s * 1000).toISOString().slice(0, -1) : s
export async function fetchUnplaced(keep: string | null, target: string | null) {
  const query = new URLSearchParams({ keep: keep ?? '', target: target ?? '' })
  const { version, strings, rows } = await request<{ version: string; strings: (string | null)[]; rows: SegmentRow[] }>('/unplaced?' + query)
  return { version, groups: rows.map(([id, day, start, end, photoCount, thumb, name, ...extra]) => ({
    id, day: strings[day], startTime: time(start), endTime: time(typeof start === 'number' && typeof end === 'number' ? start + end : end), photoCount,
    photos: [id, ...extra].map(id => ({ id, thumbnailUrl: strings[thumb], dateTaken: time(start) })),
    suggestions: name < 0 ? [] : [{ name: strings[name] }],
  })) }
}
export type SegmentLayout = { id: string; width: number | null; height: number | null; aspectRatio: number | null }[]
export const fetchSegmentLayout = (version: string, id: string) =>
  request<{ layout: SegmentLayout; suggestions: PlaceSuggestion[] }>('/unplaced/layout?' + new URLSearchParams({ version, id }))
export const fetchSegmentPage = (version: string, id: string, offset: number) =>
  request<UnplacedPhoto[]>('/unplaced/page?' + new URLSearchParams({ version, id, offset: String(offset) }))
export const fetchSuggestions = (photoId: string) => request<PlaceSuggestion[]>(`/suggest?photoId=${encodeURIComponent(photoId)}`)
export type SearchProvider = PlaceHit['provider']
export const searchOptions = (at?: LatLng) =>
  request<{ amap: boolean; google: boolean; provider: SearchProvider }>(`/search-options${at ? `?lat=${at.lat}&lng=${at.lng}` : ''}`)
export const searchPlaces = (query: string, provider?: SearchProvider) => request<{ results: PlaceHit[]; warnings: string[] }>('/search', 'POST', { query, provider })
/** 这一组和周围的照片用过的手写地名：给地点组 id，或几个坐标 */
export const fetchHandNames = (at: number | LatLng[]) =>
  request<HandName[]>(`/hand-names?${typeof at === 'number' ? `group=${at}` : `at=${at.map((p) => `${p.lat},${p.lng}`).join(';')}`}`)
export const fetchFavorites = () => request<FavoritePlace[]>('/favorites')

/** 按照片拍摄时间算出来的位置要带上它：照片已有地点或时间变了，服务端整批不写 */
export type FillExpect = { id: string; dateTaken: string; tzOffset: string | null; tzInferred: number | null }

/** previous 交给 restoreFill 就是撤销 */
export const fillPlaces = (items: FillItem[], signal?: AbortSignal, expected?: FillExpect[]) => change<Changed & { previous: unknown[] }>('/fill', 'POST', { items, expected }, signal)
export const restoreFill = (previous: unknown[], signal?: AbortSignal) => change('/fill/restore', 'POST', { previous }, signal)

/** 撤销改名：previous 来自改地名接口 */
export const restoreName = (previous: unknown, signal?: AbortSignal) => change('/rename/restore', 'POST', { previous }, signal)

export type FavoriteInput = LatLng & { name: string; radius: number; excludedNames?: string[] }
export type FavoritePhoto = LatLng & { id: string; thumbnailUrl: string | null; original: string; otherId: number | null }
export type FavoriteSummary = Map<number, Pick<FavoritePlace, 'photoCount' | 'coverThumbnailUrl'>>

/** 照片按拍摄时刻从新到旧。当前圈外的照片仍可能属于其他圈，移出后也要更新那一行。 */
export function favoriteSummary(favorites: FavoritePlace[], photos: FavoritePhoto[], editing: number, inside: Set<string>): FavoriteSummary {
  const rows: FavoriteSummary = new Map(favorites.map(f => [f.id, { photoCount: 0, coverThumbnailUrl: null }]))
  for (const p of photos) {
    const id = inside.has(p.id) ? editing : p.otherId
    const row = id == null ? null : rows.get(id)
    if (!row) continue
    if (!row.photoCount) row.coverThumbnailUrl = p.thumbnailUrl
    row.photoCount++
  }
  return rows
}

export const favoritePhotos = (id?: number) => request<FavoritePhoto[]>(`/favorite-photos${id ? '?skip=' + id : ''}`)
export type FavoriteChange = Changed & { favorite: FavoritePlace | null; albumsAffected: string[] }
export const createFavorite = (f: FavoriteInput & { id?: number }, signal?: AbortSignal) => change<FavoriteChange>('/favorites', 'POST', f, signal)
export const updateFavorite = (id: number, f: Partial<FavoriteInput>, signal?: AbortSignal) => change<FavoriteChange>(`/favorites/${id}`, 'PATCH', f, signal)
export const deleteFavorite = (id: number, signal?: AbortSignal) => change<FavoriteChange>(`/favorites/${id}`, 'DELETE', undefined, signal)

// ---------- 显示 ----------

/** 参考照片与这张的间隔：「前 4 分钟」「后 2 秒」 */
export function offsetText(ms: number, en = isEnglish.value): string {
  const s = Math.floor(Math.abs(ms) / 1000)
  if (!s) return en ? 'Within 1 min' : '1 分钟内'
  const min = Math.round(s / 60)
  const rest = min % 60
  if (en) {
    const duration = s < 60 ? `${s} sec` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} hr${rest ? ` ${rest} min` : ''}`
    return `${duration} ${ms < 0 ? 'earlier' : 'later'}`
  }
  const side = ms < 0 ? '前' : '后'
  if (s < 60) return `${side} ${s} 秒`
  if (min < 60) return `${side} ${min} 分钟`
  return `${side} ${Math.floor(min / 60)} 小时${rest ? ` ${rest} 分钟` : ''}`
}

export const suggestionPlace = (s: PlaceSuggestion): FillPlace => ({ name: s.name, lat: s.lat, lng: s.lng, city: s.city, country: s.country, groupId: s.groupId })

export const suggestionChoice = (s: PlaceSuggestion): PlaceChoice => ({
  ...suggestionPlace(s), key: `s:${s.photoId}`, kind: 'suggestion', meta: offsetText(s.offsetMs),
})
export const favoriteChoice = (f: FavoritePlace): PlaceChoice => ({
  key: `f:${f.id}`, kind: 'favorite', name: f.name, lat: f.lat, lng: f.lng, city: null, country: null, groupId: null, meta: '',
})
export const handChoice = (h: HandName): PlaceChoice => ({ key: `h:${h.name}`, kind: 'hand', name: h.name, lat: h.lat, lng: h.lng, city: h.city, country: h.country, groupId: h.groupId, meta: '' })
const albumChoice = (g: PlaceGroupSummary): PlaceChoice => ({
  key: `g:${g.id}`, kind: 'album', name: g.name, lat: g.lat, lng: g.lng, city: g.city, country: g.country, groupId: g.id, meta: g.city && g.city !== g.name ? g.city : '',
})
export const nameChoice = (name: string): PlaceChoice => ({
  key: `n:${name}`, kind: 'name', name, lat: null, lng: null, city: null, country: null, groupId: null, meta: '',
})
export const webChoice = (h: PlaceHit): PlaceChoice => ({
  key: `w:${h.provider}:${h.lat},${h.lng}:${h.name}`, kind: 'web', name: h.name, lat: h.lat, lng: h.lng, city: h.city, country: h.country, groupId: null,
  meta: h.city ?? h.country ?? '',
})

/** 这个选项是不是已经设成了常用地点：就是它，或者同名并在它的范围里 */
export const favoriteOf = (c: PlaceChoice, list: FavoritePlace[]) =>
  list.find((f) => c.key === `f:${f.id}` || (c.name === f.name && c.lat != null && distanceMeters(f, { lat: c.lat, lng: c.lng! }) <= f.radius)) ?? null

const has = (text: string | null | undefined, q: string) => !!text && text.toLowerCase().includes(q)

// 合并只影响显示，候选本身的名字、坐标、星标和保存值保持不变。
export function placeLabel(name: string, originals: readonly string[]) {
  const other = originals.filter(n => n !== name)
  return other.length ? `${name}（${other.join('、')}）` : name
}

type DisplayPhoto = { locationName: string | null; placeOriginalName?: string | null }

/** 每个常用地点只列本组实际被覆盖的原地名，按照片顺序去重。 */
export function coveredNames(photos: readonly DisplayPhoto[]) {
  const result = new Map<string, string[]>()
  for (const { locationName, placeOriginalName } of photos) {
    if (!locationName || !placeOriginalName || locationName === placeOriginalName) continue
    const names = result.get(locationName) ?? []
    if (!names.includes(placeOriginalName)) names.push(placeOriginalName)
    result.set(locationName, names)
  }
  return result
}

/** 先保留常用地点，再隐藏它在本组盖住的原名。推荐和异地搜索结果仍是独立的坐标。 */
export function choiceRows(sections: PlaceChoice[][], favorites: FavoritePlace[], originals: Map<string, string[]>) {
  const rows = sections.map(section => section.map(c => {
    const fav = favoriteOf(c, favorites)
    const names = fav ? originals.get(fav.name) ?? [] : []
    return { c, fav, names, label: placeLabel(c.name || ui(UNNAMED_PLACE), names) }
  }))
  // 粘贴完整标签时也不能再生成一个会把括号写入数据库的手写选项。
  const hidden = new Set(rows.flatMap(section => section.flatMap(r =>
    r.names.length ? [...r.names, r.label].map(n => n.toLowerCase()) : []
  )))
  return rows.map(section => section.filter(({ c, fav }) =>
    fav || !c.name || !hidden.has(c.name.toLowerCase()) || !['hand', 'candidate', 'far', 'name'].includes(c.kind)
  )).filter(section => section.length)
}

/** 输入文字时，从常用地点里找：名字和原地名都算 */
export const matchFavorites = (list: FavoritePlace[], query: string) => {
  const q = query.trim().toLowerCase()
  return q ? list.filter((f) => has(placeLabel(f.name, f.originalNames), q)) : list
}

/** 相册里已有的地点：同名同城市只留最近去的那次；常用地点另外列，不重复出现 */
export function matchAlbumPlaces(groups: PlaceGroupSummary[], query: string, limit = 8): PlaceChoice[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const out = new Map<string, PlaceChoice>()
  for (const g of groups) {
    if (g.favoriteName || !g.name || !(has(g.name, q) || has(g.city, q))) continue
    const key = `${g.name}\u0000${g.city ?? ''}`
    if (!out.has(key)) out.set(key, albumChoice(g))
  }
  // 名字匹配的排在只有城市匹配的前面
  return [...out.values()].sort((a, b) => Number(has(b.name, q)) - Number(has(a.name, q))).slice(0, limit)
}

export const matchNames = <T extends { name: string | null }>(list: T[], query: string) => {
  const q = query.trim().toLowerCase()
  return q ? list.filter((x) => has(x.name, q)) : list
}

/** 同名又在 1 公里内的算同一个地点。byName：只用名字、不用坐标时，同名就算 */
const SAME_PLACE = 1000
const samePlace = (a: PlaceChoice, b: PlaceChoice, byName: boolean) =>
  a.key === b.key || (a.kind !== 'reference' && b.kind !== 'reference' && !!a.name && a.name === b.name && (byName || a.lat == null || b.lat == null || distanceMeters({ lat: a.lat, lng: a.lng! }, { lat: b.lat, lng: b.lng! }) <= SAME_PLACE))

/** 几段选项合在一起：同一个地点只留最前面那个，空的段去掉 */
export function uniqueChoices(sections: PlaceChoice[][], byName: boolean): PlaceChoice[][] {
  const kept: PlaceChoice[] = []
  return sections
    .map((s) => s.filter((c) => !kept.some((k) => samePlace(k, c, byName)) && kept.push(c)))
    .filter((s) => s.length)
}

const choiceTitles = {
  reference: '同时段拍摄',
  map: '地图点选', suggestion: '推荐', favorite: '常用地点', hand: '手动命名', candidate: '附近地点',
  far: '远处景点', album: '相册地点', web: '搜索结果', current: '当前地点',
} as const

/** 远处景点单独展开。筛选时查全部，已选项即使不匹配也保留在原组。 */
export function visibleFar(places: PlaceChoice[], query: string, open: boolean, selected: string | null) {
  if (!query && open) return places
  const q = query.toLowerCase()
  return places.filter(c => c.name === selected || (!!q && has(c.name, q)))
}

/** 去重、合并原名之后再分组。筛选时补回的选中项与同来源的其他结果共用标题。 */
export function pickerGroups(sections: PlaceChoice[][], byName: boolean, favorites: FavoritePlace[], originals: Map<string, string[]>) {
  const rows = choiceRows(uniqueChoices(sections, byName), favorites, originals)
  const groups = new Map<keyof typeof choiceTitles, typeof rows[number]>()
  for (const row of rows.flat()) {
    const kind = row.c.kind === 'name' ? 'hand' : row.c.kind
    if (!groups.has(kind)) groups.set(kind, [])
    groups.get(kind)!.push(row)
  }
  return Array.from(groups, ([kind, items]) => ({ kind, title: ui(choiceTitles[kind]), items }))
}

/** 先合并和去重，再按组折叠。排在折叠范围内的已选项也要显示。 */
export function foldChoices(groups: ReturnType<typeof pickerGroups>, limits: Partial<Record<PlaceChoice['kind'], number>>,
  expanded: Set<PlaceChoice['kind']>, selected: (c: PlaceChoice) => boolean) {
  return groups.map(group => {
    const limit = limits[group.kind] ?? Infinity
    const open = expanded.has(group.kind)
    const more = group.items.some(({ c }, i) => i >= limit && (open || !selected(c)))
    const items = open || !more ? group.items : group.items.filter(({ c }, i) => i < limit || selected(c))
    return { ...group, items, more, open }
  })
}

/** 常用地点离这里多远以内算「附近」：圆的边缘再往外这么多米 */
const NEARBY_MARGIN = 500
export const nearbyFavorites = (list: FavoritePlace[], at: LatLng) =>
  list
    .map((f) => ({ f, d: distanceMeters(f, at) }))
    .filter(({ f, d }) => d <= f.radius + NEARBY_MARGIN)
    .sort((a, b) => a.d - b.d)
    .map(({ f }) => f)
