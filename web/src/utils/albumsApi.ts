import { watch } from 'vue'
import { displayError } from '../locales/errors'
import { ui } from '../composables/uiText'
/** 相册接口的读取与修改封装，以及相册墙用到的文字格式化。修改类接口需要令牌（见下方 mutate） */
import type { PhotoFilter } from './suggestionsApi'
import { markAlbumCreated } from './pendingAlbumCreate'

export type AlbumSummary = {
  id: number
  name: string
  description: string | null
  filter: PhotoFilter | null // null = 没有收纳范围，只含手动加入的照片
  position: number | null
  coverPhotoId: string | null // 实际封面
  coverSelectedId: string | null // 手动选的封面；暂时不在相册里时仍保留
  photoCount: number
  editedCount: number
  dateFrom: string | null // 'YYYY-MM-DD'
  dateTo: string | null
  topCities: { city: string; count: number }[]
  previewPhotoIds: string[] // 第一张是封面
  manualAddedCount: number // 手动加入的张数
  manualRemovedCount: number // 手动移出的张数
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
    super(ui('相册不存在'))
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal })
  if (res.status === 404) throw new AlbumNotFoundError()
  if (!res.ok) {
    let msg = ''
    try {
      msg = (await res.json())?.error ?? ''
    } catch { /* 响应不是 JSON */ }
    throw new Error(displayError(msg) || ui('读取失败（{0}）', res.status))
  }
  return res.json() as Promise<T>
}

export const fetchAlbums = (signal?: AbortSignal) => getJson<AlbumSummary[]>('/api/albums', signal)
export const fetchLoose = (signal?: AbortSignal) => getJson<LooseSummary>('/api/albums/loose', signal)
export type WallThumbnail = { id: string; thumbnailUrl: string; aspectRatio: number | null }
export const fetchWallThumbnails = (ids: string[], signal: AbortSignal) =>
  getJson<WallThumbnail[]>(`/api/albums/thumbnails?${new URLSearchParams(ids.map(id => ['id', id]))}`, signal)
export const fetchBackdropSample = (groups: string[], total: number, signal: AbortSignal) =>
  getJson<WallThumbnail[]>(`/api/albums/backdrop?total=${total}&groups=${groups.join(',')}`, signal)
export const fetchAlbum = (id: number, signal?: AbortSignal) => getJson<AlbumSummary>(`/api/albums/${id}`, signal)

/** 被手动移出的照片（含移出时间与清除记录后是否符合当前筛选条件） */
export type RemovedPhoto = {
  recorded: boolean
  restoreKey?: string
  id: string
  title: string | null
  dateTaken: string | null
  localDay: string | null
  width: number | null
  height: number | null
  aspectRatio: number | null
  thumbnailUrl: string | null
  city: string | null
  locationName: string | null
  isFinal: number
  removedAt: string | null
  matchesFilter: boolean
}

export type RemovedPhotosPage = { total: number; photos: RemovedPhoto[] }

/** 分页获取相册里被手动移出的照片 */
export function fetchRemovedPhotos(id: number, opts: { limit?: number; offset?: number; order?: 'asc' | 'desc' } = {}) {
  const q = new URLSearchParams()
  if (opts.limit != null) q.set('limit', String(opts.limit))
  if (opts.offset != null) q.set('offset', String(opts.offset))
  if (opts.order) q.set('order', opts.order)
  const qs = q.toString()
  return getJson<RemovedPhotosPage>(`/api/albums/${id}/removed${qs ? `?${qs}` : ''}`)
}

/** 分页拉取相册里全部被手动移出的照片（按拍摄时间正序） */
export async function fetchAllRemovedPhotos(id: number): Promise<RemovedPhotosPage> {
  const PAGE = 500
  const photos: RemovedPhoto[] = []
  let total = 0
  for (;;) {
    const r = await fetchRemovedPhotos(id, { limit: PAGE, offset: photos.length })
    total = r.total
    photos.push(...r.photos)
    if (!r.photos.length || photos.length >= total) return { total, photos }
  }
}

/** 取一本相册（或散页）里全部照片的 id，按拍摄时间正序；分页拉完 */
export async function fetchMemberIds(id: number | 'loose', signal?: AbortSignal): Promise<string[]> {
  if (id !== 'loose') return getJson<string[]>(`/api/albums/${id}/member-ids`, signal)
  const base = '/api/albums/loose/photos'
  const PAGE = 5000
  const ids: string[] = []
  for (;;) {
    const r = await getJson<{ total: number; photos: { id: string }[] }>(`${base}?limit=${PAGE}&offset=${ids.length}`, signal)
    for (const p of r.photos) ids.push(p.id)
    if (!r.photos.length || ids.length >= r.total) return ids
  }
}

/** 一批照片在每本相册里的成员情况：memberIds 只含传入的 id 中属于该相册的那些 */
export type AlbumMembership = { albumId: number; memberIds: string[] }

const ID_CHUNK = 5000

/** 一批照片各自在哪些相册里；id 较多时分块请求再合并 */
export async function fetchMembership(ids: string[]): Promise<AlbumMembership[]> {
  const merged = new Map<number, string[]>()
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const part = ids.slice(i, i + ID_CHUNK)
    const res = await fetch('/api/albums/membership', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: part }),
    })
    if (!res.ok) throw new Error(await errorMessage(res, ui('读取相册归属失败')))
    for (const m of (await res.json()) as AlbumMembership[]) {
      const list = merged.get(m.albumId) ?? []
      for (const id of m.memberIds) list.push(id)
      merged.set(m.albumId, list)
    }
  }
  return [...merged].map(([albumId, memberIds]) => ({ albumId, memberIds }))
}

// ---------- 修改（需要令牌） ----------

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const msg = (await res.json())?.error
    if (typeof msg === 'string' && msg) return displayError(msg)
  } catch { /* 响应不是 JSON */ }
  return `${fallback}（${res.status}）`
}

// 令牌每次启动软件随机生成：取一次缓存起来，被拒绝（软件重启过）时重取一次再重试
let tokenPromise: Promise<string> | null = null

export function getToken(force = false): Promise<string> {
  if (force || !tokenPromise) {
    tokenPromise = fetch('/api/session')
      .then(async (res) => {
        if (!res.ok) throw new Error(await errorMessage(res, ui('获取令牌失败')))
        const t = (await res.json())?.token
        if (typeof t !== 'string' || !t) throw new Error(ui('获取令牌失败'))
        return t
      })
      .catch((e) => {
        tokenPromise = null // 失败不缓存，下次重新取
        throw e
      })
  }
  return tokenPromise
}

/** 带令牌的修改请求 */
export async function mutate<T>(method: string, url: string, body: unknown, check?: () => void, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await getToken(attempt > 0)
    check?.() // 等待令牌或重试期间也可能换库
    const res = await fetch(url, {
      method,
      signal,
      headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token },
      body: JSON.stringify(body),
    })
    if (res.status === 401 && attempt === 0) continue
    if (!res.ok) throw Object.assign(new Error(await errorMessage(res, ui('操作失败'))), { status: res.status })
    return res.json() as Promise<T>
  }
}

/** 普通重读不打断建册。失效后即使重试成功，也不能再使用发起时的编号。 */
export function albumPhotoGuard(store: { libraryRevision: number; writesInvalid: boolean }) {
  const revision = store.libraryRevision
  let failed = store.writesInvalid
  const stop = watch(() => store.writesInvalid, value => { if (value) failed = true }, { flush: 'sync' })
  const invalid = () => failed || revision !== store.libraryRevision
  const check = () => {
    if (invalid()) throw new Error(ui('无法确认照片仍在当前图库'))
  }
  return { check, invalid, stop }
}

/** 新建相册（只有名称，没有筛选条件：只含手动加入的照片） */
export const createAlbum = (name: string, check?: () => void) => mutate<AlbumSummary>('POST', '/api/albums', { name }, check).then(created)

/** 新建成功：登记给相册墙，让它播新建动画（见 pendingAlbumCreate） */
export function created<T extends { id: number }>(album: T): T {
  markAlbumCreated(album.id)
  return album
}

/** 修改相册：只改带上的字段；description、filter 传 null 表示清除 */
export const updateAlbum = (id: number, patch: { name?: string; description?: string | null; filter?: PhotoFilter | null; coverPhotoId?: string | null; autoCoverId?: string }) =>
  mutate<AlbumSummary>('PATCH', `/api/albums/${id}`, patch)

/** 删除相册：只删相册和它的手动记录，照片不动 */
export const deleteAlbum = (id: number) => mutate<{ deleted: true; manualRecordsRemoved: number }>('DELETE', `/api/albums/${id}`, undefined)

async function setMembers(albumId: number, path: 'photos' | 'photos/remove', ids: string[], check?: () => void): Promise<number> {
  let changed = 0
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const r = await mutate<{ changed: number }>('POST', `/api/albums/${albumId}/${path}`, { ids: ids.slice(i, i + ID_CHUNK) }, check)
    changed += r.changed
  }
  return changed
}

/** 手动加入：返回实际写入的张数（库里不存在的 id 被忽略） */
export const addToAlbum = (albumId: number, ids: string[], check?: () => void) => setMembers(albumId, 'photos', ids, check)

/** 手动移出：一定不在相册里（筛选条件也拉不回来） */
export const removeFromAlbum = (albumId: number, ids: string[]) => setMembers(albumId, 'photos/remove', ids)

/** 拆到哪里：新建一本（只含这些照片），或一本已有的相册 */
export type SplitTarget =
  | { kind: 'new'; name: string; description?: string | null }
  | { kind: 'existing'; album: Pick<AlbumSummary, 'id' | 'name'> }

export type SplitResult = {
  album: AlbumSummary // 目标相册（新建的或已有的）
  created: boolean
  changed: number // 实际放进目标相册的张数
  skipped: string[] // 没处理的照片 id：库里没有的，或已经不在原相册里的
  undo?: { firstId: number; count: number; signature: string }
}

/**
 * 拆分：把一本相册里选中的照片放进另一本相册（新建的，或已有的）。
 * 目标相册对这些照片记「手动加入」，不改它的收纳范围；move 时原相册再记「手动移出」并留下移动记录（用于撤销），copy 时原相册不动。
 * 服务端在一个事务里完成（新建目标也在里面），失败时什么都不会留下，可以直接再试。
 */
export const splitAlbum = (source: number, ids: string[], action: 'move' | 'copy', target: SplitTarget) =>
  mutate<SplitResult>('POST', `/api/albums/${source}/split`, {
    ids,
    action,
    to: target.kind === 'new' ? { name: target.name, description: target.description ?? null } : target.album.id,
  }).then((r) => (r.created ? { ...r, album: created(r.album) } : r))

type SkippedPhoto = { id: string; code: string; reason: string }
export type UndoResult = { restored: number; returnedIds: string[]; skipped?: number; skips?: SkippedPhoto[] }

export type AlbumMove = {
  targetId: number
  skips: SkippedPhoto[]
  excludedIds: string[]
  firstId: number
  movedAt: string
  target: string | null
  count: number
  kept: number
  keptIds: string[]
  photoIds: string[]
  safeIds: string[]
  byRuleIds: string[]
  hiddenIds: string[]
  removal: boolean
  reason: string | null
  undo: SplitResult['undo'] | null
}

export const restoreEarlyRemoval = (source: number, { id, removedAt, restoreKey }: RemovedPhoto) =>
  mutate<{ returned: boolean }>('POST', `/api/albums/${source}/removed/restore`, { id, removedAt, restoreKey })

export const fetchAlbumMoves = (source: number, before?: number) =>
  getJson<{ moves: AlbumMove[]; hasMore: boolean }>(`/api/albums/${source}/moves${before ? '?before=' + before : ''}`)

export const undoAlbumMove = (source: number, undo: NonNullable<SplitResult['undo']>) =>
  mutate<UndoResult>('POST', `/api/albums/${source}/split/undo`, undo)

/** 相册墙的排序：最后一天新的在前，其次开始日新的在前；没有日期的最后 */
export function newestFirst(a: AlbumSummary, b: AlbumSummary): number {
  const c = (x: string | null, y: string | null) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? 1 : -1)
  return c(a.dateTo, b.dateTo) || c(a.dateFrom, b.dateFrom) || b.id - a.id
}

const dot = (d: string) => d.replace(/-/g, '.')

/** 日期范围：同一天只写一天；同一年写成 2025.08.18 – 09.05；跨年两端都写全 */
export function formatRange(from: string | null, to: string | null): string {
  if (!from && !to) return ''
  if (!from || !to || from === to) return dot((from || to) as string)
  return from.slice(0, 4) === to.slice(0, 4) ? `${dot(from)} – ${dot(to).slice(5)}` : `${dot(from)} – ${dot(to)}`
}

// ---------- 相册墙背景走马灯参数（日间 / 夜间各一套，存在照片库数据库里） ----------

export type BackdropTuning = {
  offsetX: number
  areaWidth: number
  cols: number
  colWidth: number
  heightScale: number
  blur: number
  opacity: number
  brightness: number
  midDensity: number
  topFade: number
  edgeFade: number
}

export type BackdropMode = 'dark' | 'light'

/** 已保存的参数，只含保存过的那个模式；没保存过时是 null */
export type SavedBackdropTuning = Partial<Record<BackdropMode, BackdropTuning>> | null

export const fetchBackdropTuning = () => getJson<SavedBackdropTuning>('/api/album-backdrop-tuning')

/** 保存一个模式的参数（另一个模式不受影响），返回保存后的全部 */
export const saveBackdropTuning = (mode: BackdropMode, tuning: BackdropTuning) =>
  mutate<NonNullable<SavedBackdropTuning>>('PUT', '/api/album-backdrop-tuning', { mode, tuning })
