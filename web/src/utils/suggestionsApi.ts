import { displayError } from '../locales/errors'
import { ui, isEnglish } from '../composables/uiText'
/**
 * 自动建议与预设的接口封装（相册墙「建议」面板、「管理预设」用）。
 * 修改类接口带本次启动的令牌；令牌的取法与相册接口相同（GET /api/session，被拒绝时重取一次）。
 * 另外提供 useSuggestionEvents：预设、建议、相册变化时通知界面刷新。
 */
import { onUnmounted } from 'vue'
import type { FocalRange } from './focalRanges'
import { created, type AlbumSummary } from './albumsApi'
import { markAlbumCreated } from './pendingAlbumCreate'

// ---------- 类型 ----------

export type PresetParams = {
  minDays: number
  maxDays: number | null
  maxGapDays: number
  awayOnly: boolean
  maxSpreadMeters: number | null
  denseWindowHours: number | null
  denseMinPhotos: number | null
  minPhotos: number
  editedOnly: boolean
  naming: 'city_ym' | 'venue_date'
}

export const PARAM_KEYS: (keyof PresetParams)[] = [
  'minDays',
  'maxDays',
  'maxGapDays',
  'awayOnly',
  'maxSpreadMeters',
  'denseWindowHours',
  'denseMinPhotos',
  'minPhotos',
  'editedOnly',
  'naming',
]

export type Preset = {
  id: string
  name: string
  description: string | null
  builtin: boolean
  enabled: boolean
  params: PresetParams
  defaultParams: PresetParams | null
  modified: boolean
  createdAt: string
  updatedAt: string
  draftCount?: number // withCount 时才有
}

export type DateRange = { from: string; to: string }
export type FocalBandKey = 'ultra' | 'wide' | 'standard' | 'mid-tele' | 'tele'
export type LightSlotKey = 'dawn' | 'morning' | 'afternoon' | 'dusk' | 'night'
export type OrientationKey = 'landscape' | 'portrait' | 'square'

export type CameraLens = { camera: string; lenses?: string[]; noLens?: boolean }

export type PhotoFilter = {
  dateFrom?: string
  dateTo?: string
  dateRanges?: DateRange[]
  countries?: string[]
  placeGroupIds?: number[]
  placeGroupScopes?: Record<number, string[] | { exclude: string[] }>
  placeNames?: string[]
  cities?: string[]
  edited?: boolean
  /** 1～5 = 这么多星及以上，0 = 没打星 */
  rating?: number
  /** 主人加的标签，完全匹配，有其中任意一个就算 */
  tags?: string[]
  /** 相机品牌（EXIF Make 归一化后的名称）：该品牌的所有相机 */
  cameraBrands?: string[]
  /** 相机型号（EXIF Model）：这台相机的所有照片 */
  cameras?: string[]
  /** 相机 + 镜头组合：这台相机配这些镜头（noLens：没有镜头信息）拍的照片 */
  cameraLenses?: CameraLens[]
  /** 旧条件：镜头型号，不限相机，与上面三项是「并且」；界面不再写入，读出时换算成组合 */
  lenses?: string[]
  focalBands?: FocalBandKey[]
  focalRanges?: FocalRange[]
  focalMin?: number
  focalMax?: number
  timeSlots?: LightSlotKey[]
  orientations?: OrientationKey[]
  /** 文件夹路径前缀（规范化绝对路径，含子文件夹，按目录边界匹配，多个之间为「或者」） */
  folders?: string[]
  /** 有 RAW 文件的照片（同时有 JPG 的也算） */
  hasRaw?: true
  /** 文件名包含的文字（含扩展名，不分大小写，多个之间为「并且」） */
  fileNames?: string[]
  /** 文件名或所在文件夹的名字包含的文字（文件夹从图库自己的那一层算起），其余同 fileNames */
  pathNames?: string[]
}

export type Draft = {
  draftId: string
  presetId: string
  presetName: string
  title: string
  reason: string
  dateFrom: string
  dateTo: string
  photoCount: number
  countedPhotos: number
  editedCount: number
  cities: string[]
  suggestedFilter: PhotoFilter
  previewPhotoIds: string[]
  metrics: {
    days: number
    activeDays: number
    awayDays: number | null
    unknownDays: number | null
    densePeak: { windowHours: number; photos: number; from: string } | null
    spreadMeters: number | null
    placeGroupCount: number
    topCities: { city: string; count: number }[]
    topPlaces: { name: string; count: number }[]
  }
  coveredBy: { albumId: number; name: string; overlap: number } | null
  dismissed: { id: number; dismissedAt: string; overlap: number } | null
}

// 卡片和确认页共用接口已经统计的结果。中文保留原说明，英文不解析预设名称或改写建议标题。
export function suggestionReason(
  draft: Pick<Draft, 'reason' | 'metrics' | 'countedPhotos'>,
  params: Pick<PresetParams, 'maxSpreadMeters' | 'awayOnly' | 'editedOnly'>,
) {
  if (!isEnglish.value) return draft.reason.replace(/^按「[^」]*」识别[：:]\s*/, '')
  const { days, activeDays, awayDays, unknownDays, densePeak, spreadMeters, placeGroupCount } = draft.metrics
  const duration = days === 1 ? '1 day' : days + ' days'
  const parts: string[] = []
  if (params.maxSpreadMeters != null) {
    parts.push(duration, placeGroupCount > 1 ? `${placeGroupCount} places within about ${spreadMeters ?? 0} m` : 'One place')
    if (densePeak) {
      const { photos, windowHours } = densePeak
      parts.push(`Up to ${photos} ${photos === 1 ? 'photo' : 'photos'} in ${windowHours} ${windowHours === 1 ? 'hour' : 'hours'}`)
    }
  } else if (params.awayOnly) {
    parts.push(duration + ' away from home', `Mostly away on ${awayDays} ${awayDays === 1 ? 'day' : 'days'}`)
    if (unknownDays) parts.push(`Includes ${unknownDays} intervening ${unknownDays === 1 ? 'day' : 'days'} without GPS`)
  } else {
    parts.push(activeDays === days ? 'Photos on ' + duration : `Photos on ${activeDays} of ${duration}`)
  }
  if (params.editedOnly) parts.push(`${draft.countedPhotos} edited ${draft.countedPhotos === 1 ? 'photo' : 'photos'}`)
  return parts.join(' · ')
}

export type SuggestionGroup = {
  preset: { id: string; name: string; builtin: boolean; enabled: boolean }
  params: PresetParams
  overridden: boolean
  notice: string | null
  drafts: Draft[]
  hidden: { coveredByAlbums: number; dismissed: number }
}

export type SuggestionsResult = { residence: string[]; groups: SuggestionGroup[] }

export type PresetPreview = {
  params: PresetParams
  notice: string | null
  draftCount: number
  hidden: { coveredByAlbums: number; dismissed: number }
  drafts: { draftId: string; title: string; dateFrom: string; dateTo: string; photoCount: number; reason: string }[]
}

export type DismissedSuggestion = {
  id: number
  presetId: string
  title: string
  dateFrom: string
  dateTo: string
  filter: PhotoFilter
  dismissedAt: string
}

export type BriefPhoto = {
  id: string
  thumbnailUrl: string | null
  miniThumbnailUrl?: string | null
  isFinal: number
  localDay: string | null
}

export type FacetDimKey = 'date' | 'place' | 'gear' | 'focal' | 'slot' | 'orientation' | 'edited' | 'rating' | 'tag' | 'folder' | 'raw' | 'name' | 'path'
/** value 仅 name、path：要去掉的是哪一个文字 */
export type ZeroHint = { dim: FacetDimKey; label: string; count: number; value?: string }
export type ZeroPairHint = { dims: [FacetDimKey, FacetDimKey]; labels: [string, string]; count: number; values?: [string | undefined, string | undefined] }
export type StaleFilterField =
  | 'folders'
  | 'dateRanges'
  | 'dateFrom'
  | 'dateTo'
  | 'countries'
  | 'cities'
  | 'placeNames'
  | 'placeGroupIds'
  | 'cameraBrands'
  | 'cameras'
  | 'cameraLenses'
  | 'lenses'
  | 'focalBands'
  | 'timeSlots'
  | 'orientations'
  | 'hasRaw'
  | 'fileNames'
  | 'pathNames'
export type StaleFilterValue = {
  dim: FacetDimKey
  field: StaleFilterField
  value: string | number
  subValue?: string
  label: string
  unnamed?: true
}

/** 预览网格里的一张：只有网格要用的字段 */
export type PreviewTile = {
  id: string
  thumbnailUrl: string | null
  miniThumbnailUrl: string | null
  isFinal: number
  localDay: string | null
}

export type FilterPreview = {
  total: number
  editedCount: number
  dateFrom: string | null
  dateTo: string | null
  sample: BriefPhoto[]
  zeroHint?: ZeroHint | null
}

export type DayFacet = { day: string; count: number; totalCount: number; topCity: string | null }
export type PlaceNode = {
  name: string
  count: number
  cities?: {
    name: string
    count: number
    places: { name: string; count: number }[]
  }[]
}
export type PlaceGroupFacet = {
  id: number
  label: string
  unnamed?: true
  country: string | null
  city: string | null
  startTime: string | null
  endTime: string | null
  count: number
}
export type ValueLabelFacet = { value: string; label: string; count: number }
/** 器材分面：品牌 → 相机 → 镜头，数量排除器材自身条件 */
export type GearLensFacet = { value: string; label: string; count: number; none?: boolean }
export type GearCameraFacet = { value: string; label: string; name: string; count: number; lenses: GearLensFacet[] }
export type GearBrandFacet = { brand: string; count: number; cameras: GearCameraFacet[] }
export type FocalHistBin = { label: string; min: number; max: number | null; count: number; band: FocalBandKey }

export type FolderNode = {
  path: string
  name: string
  count: number
  directCount: number
  children: FolderNode[]
}

export type LibraryFolderTree = {
  root: string | null
  name: string
  count: number
  directCount: number
  children: FolderNode[]
}

export type AlbumFacetsResult = {
  total: number
  editedCount: number
  dates: DayFacet[]
  countries: PlaceNode[]
  placeGroups: PlaceGroupFacet[]
  gear: GearBrandFacet[]
  focalBands: { key: FocalBandKey; label: string; range: string; count: number }[]
  focalHistogram: FocalHistBin[]
  superTeleCounts: number[]
  focalBounds: { min: number; max: number } | null
  timeSlots: { key: LightSlotKey; label: string; range: string; count: number }[]
  hourHistogram: number[]
  orientations: { key: OrientationKey; label: string; count: number }[]
  edited: { yes: number; no: number }
  /** 有 RAW 文件的照片张数 */
  raw: number
  folders: LibraryFolderTree[]
  zeroHint: ZeroHint | null
  zeroHints?: ZeroHint[]
  zeroPairHints?: ZeroPairHint[]
  staleValues?: StaleFilterValue[]
}

// ---------- 请求 ----------

/** 服务端的提示面向命令行，几种常见的换成界面上的说法 */
function plain(msg: string): string {
  if (msg.includes('找不到草稿')) return ui('建议已更新，请重新操作')
  if (msg.includes('令牌')) return ui('服务已重启，请刷新页面')
  if (msg.includes('预设 id 已被占用')) return ui('已有同名预设')
  return displayError(msg)
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const msg = (await res.json())?.error
    if (typeof msg === 'string' && msg) return plain(msg)
  } catch { /* 响应不是 JSON */ }
  return res.status >= 500 ? ui('{0}，请稍后再试', fallback) : fallback
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(await errorMessage(res, ui('读取失败')))
  return res.json() as Promise<T>
}

/** 只读但要带参数的接口（POST 只是为了装下参数），不需要令牌 */
async function postRead<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) throw Object.assign(new Error(await errorMessage(res, ui('读取失败'))), { status: res.status })
  return res.json() as Promise<T>
}

// 令牌每次启动软件随机生成：取一次缓存起来，被拒绝（软件重启过）时重取一次再重试
let tokenPromise: Promise<string> | null = null

function getToken(force = false): Promise<string> {
  if (force || !tokenPromise) {
    tokenPromise = fetch('/api/session')
      .then(async (res) => {
        if (!res.ok) throw new Error(await errorMessage(res, ui('获取令牌失败')))
        const t = (await res.json())?.token
        if (typeof t !== 'string' || !t) throw new Error(ui('获取令牌失败'))
        return t
      })
      .catch((e) => {
        tokenPromise = null
        throw e
      })
  }
  return tokenPromise
}

async function mutate<T>(method: string, url: string, body?: unknown, signal?: AbortSignal, databaseId?: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await getToken(attempt > 0)
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json', 'X-PhotoMap-Token': token,
        ...(databaseId && { 'X-PhotoMap-Database': databaseId }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
    if (res.status === 401 && attempt === 0) continue
    if (databaseId && res.status === 412) throw Object.assign(new Error('Database changed'), { status: res.status })
    if (!res.ok) throw new Error(await errorMessage(res, ui('操作失败')))
    return res.json() as Promise<T>
  }
}

const enc = encodeURIComponent

// ---------- 预设 ----------

export const fetchPresets = (withCount = false, signal?: AbortSignal) => getJson<Preset[]>(`/api/presets${withCount ? '?withCount=1' : ''}`, signal)

export const createPreset = (body: { name: string; description?: string | null; enabled?: boolean; params: PresetParams }) =>
  mutate<Preset>('POST', '/api/presets', body)

export const duplicatePreset = (id: string, body: { name?: string } = {}) => mutate<Preset>('POST', `/api/presets/${enc(id)}/duplicate`, body)

export const updatePreset = (
  id: string,
  body: { name?: string; description?: string | null; enabled?: boolean; params?: Partial<PresetParams> },
) => mutate<Preset>('PATCH', `/api/presets/${enc(id)}`, body)

export const resetPreset = (id: string) => mutate<Preset>('POST', `/api/presets/${enc(id)}/reset`, {})

export const deletePreset = (id: string) => mutate<{ deleted: true; dismissedRemoved: number }>('DELETE', `/api/presets/${enc(id)}`)

/** 表单实时预览：给 presetId 时 params 是在它当前参数上的部分修改；不给时 params 必须是完整的一组 */
export const previewPreset = (body: { presetId?: string; params?: Partial<PresetParams> }, signal?: AbortSignal) =>
  postRead<PresetPreview>('/api/presets/preview', body, signal)

// ---------- 建议 ----------

/** 草稿出自哪个预设、用了哪些临时条件；确认、合并、忽略时要带上同样的，草稿 id 才对得上 */
export type DraftScope = { presetId?: string; overrides?: Partial<PresetParams> }

export const querySuggestions = (body: DraftScope & { includeDismissed?: boolean } = {}, signal?: AbortSignal) =>
  postRead<SuggestionsResult>('/api/suggestions/query', body, signal)

export const confirmSuggestion = (body: DraftScope & { draftId: string; name?: string; description?: string; coverPhotoId?: string }) =>
  mutate<{ draft: Draft; album: AlbumSummary }>('POST', '/api/suggestions/confirm', body).then((r) => ({ ...r, album: created(r.album) }))

export type BatchConfirmScopeItem = DraftScope & { draftId: string; name?: string; description?: string }
export type BatchConfirmCommitResult = { items: { draft: Draft; album: AlbumSummary }[] }

export const batchConfirmSuggestions = (items: BatchConfirmScopeItem[]) =>
  mutate<BatchConfirmCommitResult>('POST', '/api/suggestions/batch-confirm', { items }).then((r) => {
    markAlbumCreated(...r.items.map((x) => x.album.id))
    return r
  })

export type MergePreviewResult = {
  dryRun: true
  drafts: Draft[]
  wouldCreate: { name: string; description: string | null; filter: PhotoFilter | null; photoCount: number }
  preview: FilterPreview
}

export type MergeCommitResult = { drafts: Draft[]; album: AlbumSummary }

export function mergeSuggestions(
  body: DraftScope & { draftIds: string[]; name: string; description?: string; dryRun: true },
  signal?: AbortSignal,
): Promise<MergePreviewResult>
export function mergeSuggestions(
  body: DraftScope & { draftIds: string[]; name: string; description?: string; dryRun?: false },
  signal?: AbortSignal,
): Promise<MergeCommitResult>
export function mergeSuggestions(
  body: DraftScope & { draftIds: string[]; name: string; description?: string; dryRun?: boolean },
  signal?: AbortSignal,
) {
  return mutate<MergePreviewResult | MergeCommitResult>('POST', '/api/suggestions/merge', body, signal).then((r) => {
    if (!('dryRun' in r)) created(r.album) // 预览不会建相册，正式合并才登记
    return r
  })
}

export const dismissSuggestion = (body: DraftScope & { draftId: string }) =>
  mutate<{ dismissed: DismissedSuggestion; draft: Draft }>('POST', '/api/suggestions/dismiss', body)

export const fetchDismissed = (presetId?: string, signal?: AbortSignal) =>
  getJson<DismissedSuggestion[]>(`/api/suggestions/dismissed${presetId ? `?presetId=${enc(presetId)}` : ''}`, signal)

export const restoreDismissed = (id: number) => mutate<{ restored: true; dismissed: DismissedSuggestion }>('DELETE', `/api/suggestions/dismissed/${id}`)

// ---------- 按自定义范围收入相册 ----------

/** 按筛选条件预览会收进多少张，并按时间均匀取样若干张缩略图 */
export const previewFilter = (filter: PhotoFilter, limit = 12, signal?: AbortSignal, albumId?: number) =>
  postRead<FilterPreview>('/api/albums/preview', { filter, limit, albumId }, signal)

/** 预览网格：命中的照片按拍摄时间顺序分批取（offset 起 limit 张） */
export const previewFilterPage = (filter: PhotoFilter, offset: number, limit = 60, signal?: AbortSignal, albumId?: number) =>
  postRead<{ photos: PreviewTile[] }>('/api/albums/preview/page', { filter, offset, limit, albumId }, signal)

export type CoverPreview = {
  restarted?: boolean
  historyLimit?: number
  coverPhotoId: string | null // 保存后实际用哪张
  reason: 'removed' | 'outside' | null // 所选封面暂时用不上的原因
  photos: { id: string; thumbnailUrl: string | null }[] // 相册墙上叠放的几张，第一张是封面
}

/** 保存前的封面预览；albumId 省略表示还没建的相册 */
export const previewCover = (body: { filter: PhotoFilter; albumId?: number; coverPhotoId: string | null; excludeCoverIds?: string[]; restoreAuto?: boolean }, signal?: AbortSignal) =>
  postRead<CoverPreview>('/api/albums/cover/preview', body, signal)

/** 按当前条件计算全部维度的分面计数（每个维度排除自身条件） */
export const fetchAlbumFacets = (filter: PhotoFilter, signal?: AbortSignal) =>
  postRead<AlbumFacetsResult>('/api/albums/facets', { filter }, signal)

/** 按筛选条件只查询匹配的照片 id（供画廊等已加载全量照片的页面过滤，筛选语义完全由服务端 PhotoFilter 决定） */
export const queryPhotoIds = (filter: PhotoFilter, signal?: AbortSignal) =>
  postRead<{ total: number; ids: string[] }>('/api/photos/query', { filter, idsOnly: true }, signal)

/** 当前条件（含已有的文件名条件）再加「文件名含 text」后还剩几张，带两个文件名例子 */
export const matchFileName = (filter: PhotoFilter, text: string, signal?: AbortSignal) =>
  postRead<{ count: number; examples: string[] }>('/api/photos/filename-match', { filter, text }, signal)

export type CityStat = { city: string; count: number }

/** 查询筛选条件范围内实际出现过的城市及张数（不含无城市信息的照片） */
export async function fetchCityStats(filter: PhotoFilter, signal?: AbortSignal): Promise<CityStat[]> {
  const r = await postRead<{ by: string; total: number; groups: { key: string | null; count: number }[] }>(
    '/api/photos/stats',
    { by: 'city', filter },
    signal,
  )
  return r.groups
    .filter((g): g is { key: string; count: number } => typeof g.key === 'string' && g.key.length > 0)
    .map((g) => ({ city: g.key, count: g.count }))
}

/** 用自定义的筛选条件新建正式相册（单条草稿改过收纳范围时用；不改动预设） */
export const createAlbumWithFilter = (body: { name: string; description?: string | null; filter: PhotoFilter; coverPhotoId?: string }, databaseId?: string) =>
  mutate<AlbumSummary>('POST', '/api/albums', body, undefined, databaseId).then(created)

// ---------- 参数工具 ----------

/** 相对 base 改了哪些参数；没改返回 null */
export function diffParams(base: PresetParams, next: PresetParams): Partial<PresetParams> | null {
  const out: Partial<PresetParams> = {}
  for (const k of PARAM_KEYS) if (base[k] !== next[k]) (out as Record<string, unknown>)[k] = next[k]
  return Object.keys(out).length ? out : null
}

/** 参数是否合理；不合理时返回一句给人看的提示 */
export function checkParams(p: PresetParams): string | null {
  const isInt = (v: number | null) => v != null && Number.isInteger(v)
  if (!isInt(p.minDays) || p.minDays < 1) return ui('天数至少为 1 天')
  if (p.maxDays != null && (!isInt(p.maxDays) || p.maxDays < p.minDays)) return ui('最多天数不能少于最少天数')
  if (p.minDays > 366 || (p.maxDays ?? 0) > 366) return ui('天数最多 366 天')
  if (!isInt(p.maxGapDays) || p.maxGapDays < 0 || p.maxGapDays > 30) return ui('中间空着的天数在 0 到 30 天之间')
  if (!isInt(p.minPhotos) || p.minPhotos < 1) return ui('最少张数至少为 1 张')
  if (p.maxSpreadMeters != null && !(p.maxSpreadMeters > 0 && p.maxSpreadMeters <= 100000)) return ui('范围在 1 米到 100 公里之间')
  if ((p.denseWindowHours == null) !== (p.denseMinPhotos == null)) return ui('拍摄密度的小时数和张数要一起填')
  if (p.denseWindowHours != null && !(p.denseWindowHours > 0 && p.denseWindowHours <= 72)) return ui('拍摄密度的时间在 72 小时以内')
  if (p.denseMinPhotos != null && (!isInt(p.denseMinPhotos) || p.denseMinPhotos < 1)) return ui('拍摄密度的张数至少为 1 张')
  return null
}

/** 新建预设时的起点：一组温和的默认参数 */
export const BLANK_PARAMS: PresetParams = {
  minDays: 1,
  maxDays: 2,
  maxGapDays: 0,
  awayOnly: true,
  maxSpreadMeters: null,
  denseWindowHours: null,
  denseMinPhotos: null,
  minPhotos: 20,
  editedOnly: false,
  naming: 'city_ym',
}

/** 服务端的提示是不是“还没有常驻地”（目前也只有这一种） */
export const NO_RESIDENCE = (notice: string | null) => !!notice && notice.includes('常驻地')

// ---------- 实时同步 ----------

export type SuggestionEvent =
  | { type: 'presets-changed'; presetId?: string }
  | { type: 'suggestions-changed' }
  | { type: 'albums-changed'; albumId?: number; photos?: import('../composables/appEvents').PhotoMark[] }
  | { type: 'reconnected' }

type Handler = (e: SuggestionEvent) => void

const handlers = new Set<Handler>()
let ws: WebSocket | null = null
let retry: number | null = null
let everOpened = false
const WATCHED = new Set(['presets-changed', 'suggestions-changed', 'albums-changed'])

function connect() {
  if (ws || !handlers.size) return
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const sock = new WebSocket(`${proto}//${window.location.host}/ws/events`)
  ws = sock
  sock.onmessage = (ev) => {
    let msg: any
    try {
      msg = JSON.parse(ev.data)
    } catch {
      return
    }
    if (msg?.type === 'connected') {
      if (everOpened) for (const h of [...handlers]) h({ type: 'reconnected' })
      everOpened = true
    } else if (WATCHED.has(msg?.type)) {
      for (const h of [...handlers]) h(msg as SuggestionEvent)
    }
  }
  sock.onclose = () => {
    if (ws === sock) ws = null
    if (handlers.size && retry == null) {
      retry = window.setTimeout(() => {
        retry = null
        connect()
      }, 3000)
    }
  }
  sock.onerror = () => sock.close()
}

/**
 * 订阅预设 / 建议 / 相册的变化（以及断线重连），组件卸载时自动取消。
 * 一次操作常常连发几条事件（确认建议 = 相册变了 + 建议变了），这里合并成一次回调
 */
export function useSuggestionEvents(handler: (events: SuggestionEvent[]) => void, delay = 120): () => void {
  let pending: SuggestionEvent[] = []
  let timer: number | null = null
  const h: Handler = (e) => {
    pending.push(e)
    if (timer != null) return
    timer = window.setTimeout(() => {
      timer = null
      const batch = pending
      pending = []
      handler(batch)
    }, delay)
  }
  handlers.add(h)
  connect()
  const off = () => {
    if (timer != null) clearTimeout(timer)
    handlers.delete(h)
    if (!handlers.size) {
      if (retry != null) {
        clearTimeout(retry)
        retry = null
      }
      const s = ws
      ws = null
      everOpened = false
      s?.close()
    }
  }
  onUnmounted(off)
  return off
}
