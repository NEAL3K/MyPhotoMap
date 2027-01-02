import { toRaw } from 'vue'
import { galleryViewerOrder } from '../utils/galleryViewer'
import { groupPhotosByDate } from '../utils/groupPhotosByDate'
import { defineStore } from 'pinia'
import type { PhotoMark, PhotoPlacePatch } from '../composables/appEvents'
import { awaitingReconnect, subscribeAppEvents, subscribeTaskEvents } from '../composables/appEvents'
import { coalesce, isFullChange, mergePhotos, patchPhotos, transientReadError } from '../utils/photoSync'
import { countTags, type TagCount } from '../utils/photoTags'
import type { FocalBandKey, LightSlotKey, OrientationKey } from '../utils/suggestionsApi'

/**
 * 照片的 EXIF 信息结构
 * 说明：保持与服务端 NeededExif 字段名称一致，方便直接解析使用
 */
export interface PhotoExif {
  DateTimeOriginal?: string
  DateTimeDigitized?: string
  OffsetTime?: string
  OffsetTimeOriginal?: string
  OffsetTimeDigitized?: string
  ImageWidth?: number
  ImageHeight?: number
  GPSLatitude?: number
  GPSLongitude?: number
  Orientation?: number
  Make?: string
  Model?: string
  LensMake?: string
  LensModel?: string
  ColorSpace?: string
  // 入库时可能是字符串，如 "1/2500"
  ExposureTime?: number | string
  FNumber?: number
  ISO?: number
  // 入库时可能是字符串，如 "31.0 mm"
  FocalLength?: number | string
  // 对焦点，归一化 0..1，左上角为原点，已按显示方向（含 EXIF 旋转）换算
  FocusPoint?: { x: number; y: number }
  // 拍摄参数：文字类为 exiftool 英文原文（界面翻译见 utils/shootingInfo）
  // 曝光补偿 EV
  ExposureCompensation?: number
  ExposureProgram?: string
  MeteringMode?: string
  Flash?: string
  WhiteBalance?: string
  // 色温（开尔文）
  ColorTemperature?: number
  // 对焦距离（米），'inf' 为无穷远
  FocusDistance?: number | 'inf'
  // 防抖是否开启
  Stabilization?: boolean
  // 相机风格名：Sony Creative Look / Canon Picture Style / Nikon Picture Control / Fuji 胶片模拟
  CreativeStyle?: string
}

export interface Photo {
  hasExposure?: boolean
  layoutOnly?: boolean
  pickVersion?: string
  id: string
  title?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string // 照片里记录的钟点，不带时区
  tzOffset?: string | null // "+08:00"；不知道为空
  tzInferred?: number | null // 1 = 时区是推断的
  timeFromFile?: number | null // 1 = 用的是文件修改时间
  timePending?: number | null // 1 = 升级后还没从原图补读，时间未必准
  timeMayBeFromName?: boolean // 没有时区，时间又和文件名里的相同：可能只是从文件名推的，服务端算好
  bodySerial?: string | null // 机身序列号
  originalUrl?: string
  // 屏幕尺寸预览：像素很多的照片才有，查看器平时显示它；没有则直接用原图
  previewUrl?: string | null
  thumbnailUrl?: string
  // 迷你缩略图档（长边 160px WebP），供相册内页照片墙按屏幕大小选档
  miniThumbnailUrl?: string | null
  // 平均色 avg(r,g,b)，保留供聚类与占位回退使用
  thumbnailHash?: string | null
  // thumbhash 占位（base64 字符串），用于模糊占位图与查看器背景
  thumbhash?: string | null
  // 原始文件的绝对路径（以 / 分隔）
  storageKey?: string
  // 所属图库的扫描根目录（以 / 分隔的绝对路径）；旧记录可能为空
  scanRoot?: string | null
  // 原始文件大小（字节）
  fileSize?: number
  // 有哪些文件：'jpg+raw' JPG 和同名 RAW 都有，'raw' 只有 RAW；普通照片为空（服务端 raw.ts 的 rawLabels）
  fileKind?: 'jpg+raw' | 'raw' | null
  // 1 = 实况照片，旁边有配好的 MOV（服务端 livePhotos.ts）
  isLivePhoto?: number
  // 只有 RAW 时照片本身的尺寸；此时 width / height 是自带预览图的
  shotWidth?: number | null
  shotHeight?: number | null
  // 按真实内容识别的 MIME 类型
  mimeType?: string
  // 照片自带的 GPS；要在地图上用位置时读 utils/photoPoint.ts，它还包括手动填的坐标
  latitude?: number | null
  longitude?: number | null
  geoLat?: number | null
  geoLng?: number | null
  manualLat?: number | null
  // 填地点时选中的地名；显示常用地点的名字时，原来的地名
  manualName?: string | null
  placeOriginalName?: string | null
  country?: string | null
  city?: string | null
  locationName?: string | null
  // 分类和名称，服务端算好（server/src/services/filterDefs.ts 的 photoLabels）。焦段、时段、构图是 key，名称见 utils/albumFilter
  focalMm?: number | null
  focalBand?: FocalBandKey | null
  lightSlot?: LightSlotKey | null
  orientation?: OrientationKey | null
  cameraName?: string | null
  lensName?: string | null
  // exif 字段在数据库中为 JSON 字符串，这里统一转换为对象，便于前端使用
  exif?: PhotoExif | null
  // 是否被自动识别为修过的照片（1 / 0）
  isEdited?: number | null // 自动识别结果，只用于修图信息；判断是不是成片用 isFinal
  isFinal?: number // 1 / 0，服务端算好的成片结果（含手动标记）
  // 识别命中的原因码（JSON 数组字符串）
  editReasons?: string | null
  // 修图软件线索（EXIF Software / XMP CreatorTool）、文件修改时间（ISO）、导出前的源文件名
  software?: string | null
  creatorTool?: string | null
  modifyDate?: string | null
  preservedFileName?: string | null
  // Camera Raw 实际处理的文件名；XMP 里是否有 DxO 命名空间字段（1/0）
  rawFileName?: string | null
  hasDxoXmp?: number | null
  // 成片配对到的原片 id；反向：指向这张原片的成片 id（服务端批量计算）
  originalPhotoId?: string | null
  editedPhotoIds?: string[]
  // 作品集手动挑选：1 手动加入 / -1 手动排除 / null 自动
  portfolioPick?: number | null
  // 星级 1～5，没打星为空
  rating?: number | null
  // 主人加的标签，按加上的先后排
  userTags?: string[]
  // 所属地点组（无 GPS 为空）与单张手动地名（空 = 跟随组）
  placeGroupId?: number | null
  placeOverride?: string | null
  // 连拍 / 包围曝光：所属组 id（不在任何组里为空）、类型、在组内按拍摄顺序的序号（1 起）
  seqGroupId?: string | null
  seqKind?: SequenceKind | null
  seqIndex?: number | null
  // 机身快门计数（相机写入，不是所有机型都有）
  shutterCount?: number | null
}

// 连拍（burst）/ 曝光包围 / 对焦包围
export type SequenceKind = 'burst' | 'exposure-bracket' | 'focus-bracket'

// 地点候选（与服务端 PlaceCandidate 一致）
export interface PlaceCandidate {
  lat?: number
  lng?: number
  name: string
  source: 'amap-aoi' | 'amap-poi' | 'amap-far' | 'google' | 'google-far' | 'osm' | 'osm-far' | 'area'
  kind?: string
  label?: string
  // 米，0 = 包含拍摄点
  distance?: number
  wikidata?: string
  // Wikidata 维基百科语言版本数（知名度）
  sitelinks?: number
  area?: number
  // Google 地点 id、同一次请求内的人气排名（0 起）、上级地点 id
  placeId?: string
  rank?: number
  parentId?: string
}

// 地点组内的照片（供多选照片修改地名）
export interface PlaceGroupPhoto {
  manualLat: number | null
  latitude: number | null
  longitude: number | null
  id: string
  thumbnailUrl: string | null
  dateTaken: string | null
  geoLat: number
  geoLng: number
  locationName: string | null
  placeOverride: string | null
  placeSource: string | null
  handName: string | null
  placeOriginalName: string | null
}

export interface NamedRow {
  moved: boolean
  favoriteNames: string[]
  name: string
  photoCount: number
  coverThumbnailUrl: string | null
  startWall: string | null
  endWall: string | null
}

export interface PlaceGroup {
  namedRows: NamedRow[]
  id: number
  lat: number
  lng: number
  countryCode: string | null
  provider: string | null
  country: string | null
  city: string | null
  district: string | null
  autoName: string | null
  autoSource: string | null
  overrideName: string | null
  name: string | null // 整组显示的名字，优先级由服务端定
  baseName: string | null // 不看常用地点时的名字
  favoriteName: string | null // 整组都在同一个常用地点里时它的名字
  geocodedAt: string | null
  geocodeError: string | null
  /** 上次查询失败的类型，界面只按此标识显示本地文案 */
  geocodeFailure: string | null
  /** 待取地名（服务端判断） */
  incomplete: boolean
  startTime: string | null
  startDay: string | null // 最早那张照片的拍摄地当地日期
  endTime: string | null
  photoCount: number
  references: { groupId: number; name: string; lat: number; lng: number; offsetMs: number; photoCount: number }[]
  candidates: PlaceCandidate[]
  // 远处知名景点的获取时间（空 = 尚未获取）
  farFetchedAt?: string | null
  photos?: PlaceGroupPhoto[]
}

// 地点组列表项（「地点」对话框左栏）：不含候选和照片全量
export interface PlaceGroupSummary {
  nameOnly?: { id: string; thumbnailUrl: string | null; dateTaken: string | null }[]
  namedRows: NamedRow[]
  id: number
  overrideName: string | null
  autoName: string | null
  name: string | null // 整组显示的名字，优先级由服务端定
  baseName: string | null // 不看常用地点时的名字
  favoriteName: string | null // 整组都在同一个常用地点里时它的名字
  lat: number
  lng: number
  city: string | null
  country: string | null
  district: string | null
  startTime: string | null
  startDay: string | null // 最早那张照片的拍摄地当地日期
  startWall: string | null // 最早、最晚那两张照片里记录的钟点
  endWall: string | null
  endTime: string | null
  photoCount: number
  // 组内有单张手动地名的照片数
  overrideCount: number
  coverThumbnailUrl: string | null
  // 组内排序第一的照片（保存接口用它定位组）
  firstPhotoId: string
  // 还没完成地理编码，或最近一次请求出错
  incomplete: boolean
}

// 只有最后发起的读取可以写入，包括较新的请求失败、旧请求随后成功的情况。
let requested = 0
// 读取还没回来时又有改动写进了本地：回来的结果可能是改动前的，需要再读一次
let inFlight = 0
let missed = false
let reloadSoon: (() => void) | null = null
let syncing = false
/** 要改成同一个星级的照片，0 是没打星 */
export type RatingGroup = { rating: number; ids: string[]; expected?: number }
/** 照片各自的标签 */
export type TagGroup = { tag: string; tags: string[]; ids: string[] }
// 打星、改标签按先后一个个发
let markQueue: Promise<unknown> = Promise.resolve()
// 已经处理过的改地名编号：自己发起的改动，接口返回和推送通知只处理先到的那一次
const seenRevs = new Set<string>()
// 整批通知先到时，在下一次读取发出前仍可直接应用接口返回的照片。
const pendingRevs = new Set<string>()
// 同一轮查看器操作（含撤销）共用信号。重试时不能给旧操作换上新库的身份。
const placeDatabases = new WeakMap<AbortSignal, string>()

/** 读取照片；给了 ids 就只读这几张 */
export async function requestPhotos(ids?: string[]): Promise<Photo[]> {
  return (await readPhotos(ids)).items
}

async function readPhotos(ids?: string[]) {
  if (ids && !ids.length) return { items: [], databaseId: null }
  const res = ids ? await fetch(`/api/photos?ids=${ids.map(encodeURIComponent).join(',')}`)
    : await fetch('/api/photos', { headers: { 'X-PhotoMap-Layout': '1' } })
  if (!res.ok) throw Object.assign(new Error(await res.text().catch(() => res.statusText)), { status: res.status })
  const payload = await res.json()
  const layout = !ids && Array.isArray(payload?.columns) && Array.isArray(payload.rows)
  const marks = new Map<string, PhotoMark>((payload?.marks ?? []).map((mark: PhotoMark) => [mark.id, mark]))
  const data = layout ? payload.rows.map((row: unknown[]) => {
    if (!Array.isArray(row) || row.length !== payload.columns.length) throw new Error('Invalid layout row')
    const item: Record<string, unknown> = { layoutOnly: true }
    for (let i = 0; i < row.length; i++) item[payload.columns[i]] = row[i]
    // 模板由服务端提供，避免逐张传重复的图库路径、预览地址前后缀。
    if (typeof item.scanRoot === 'number') item.scanRoot = payload.roots[item.scanRoot]
    if (item.originalUrl === 1) item.originalUrl = item.thumbnailUrl
    if (item.previewUrl === 1) item.previewUrl = payload.screen.join(encodeURIComponent(String(item.id)))
    if (marks.size) Object.assign(item, marks.get(String(item.id)))
    return item
  }) : payload
  if (!Array.isArray(data)) throw new Error('Invalid photo list')
  const idsSeen = new Set<string>()
  for (const photo of data) {
    if (typeof photo?.id !== 'string' || !photo.id || idsSeen.has(photo.id)) throw new Error('Invalid photo id')
    idsSeen.add(photo.id)
  }
  return { items: layout ? data as Photo[] : parsePhotos(data), databaseId: res.headers.get('X-PhotoMap-Database') }
}

export function parsePhotos(data: unknown[]): Photo[] {
  // 统一在 Store 中解析 exif，避免各个组件重复解析
  return (data || []).map((row: any) => {
    let parsedExif: PhotoExif | null = null
    if (row && row.exif) {
      try {
        // 某些情况下后端可能已经返回对象，这里做一次类型兼容
        parsedExif = typeof row.exif === 'string' ? JSON.parse(row.exif) : row.exif
      } catch {
        // 如果解析失败，保持为空，避免影响页面渲染
        parsedExif = null
      }
    }
    return {
      ...row,
      exif: parsedExif,
    } as Photo
  })
}

const groupFields = new Set(['dateTaken', 'tzOffset', 'seqGroupId', 'seqKind', 'seqIndex'])

export const usePhotosStore = defineStore('photos', {
  state: () => ({
    items: [] as Photo[],
    // 只通知哪一组完成了查询。弹窗可能已换组或重开，不能直接把旧响应当作当前组。
    placeLookup: null as { id: number; applied?: boolean } | null,
    loading: false,
    error: '' as string | null,
    loadFailed: false,
    refreshing: false,
    mustVerify: false,
    databaseId: null as string | null, // 整库重读成功后才更新，失效和暂时断线期间留作比较
    layoutRevision: 0,
    libraryRevision: 0, // 清库、移除图库、访问失效时，连同在途的筛选请求一起作废
    version: 0, // 照片数据变过几次（重新读取、成片标记、星级、标签、地名）；按条件筛选的结果据此重新查询
  }),
  getters: {
    // 分组只跟着照片列表的引用更新。整库重读会换列表，局部写入统一走 applyPhotoPatches。
    timeline(): { years: ReturnType<typeof groupPhotosByDate>; byId: Map<string, Photo> } {
      return this.buildTimeline(this.items)
    },
    viewerOrder(): Photo[] {
      return galleryViewerOrder(this.timeline.years, false)
    },
    /** 用过的标签和张数，用得多的排前面。加标签的小窗口和各处筛选都用它 */
    tags: (s): TagCount[] => countTags(s.items),
    writesInvalid: (s) => s.loadFailed || s.mustVerify || awaitingReconnect.value,
  },
  actions: {
    buildTimeline(items: Photo[]) {
      // 只在读取排序字段时绕过逐张订阅。卡片、连拍成员和封面仍持有原响应式照片。
      const byId = new Map<string, Photo>()
      for (const photo of items) byId.set(toRaw(photo).id, photo)
      const years = groupPhotosByDate(items, false, toRaw)
      return { years, byId }
    },
    applyPhotoPatches(patches: ({ id: string } & Partial<Photo>)[], batch?: Map<string, Photo>) {
      let regroup = false
      const changed = patchPhotos(batch ?? this.items, patches, key => {
        if (groupFields.has(key)) regroup = true
      })
      if (regroup) this.items = this.items.slice()
      return changed
    },
    /**
     * 订阅服务端的改动通知（本窗口、别的窗口、命令行的改动都经这里），已读进来的照片跟着更新。
     * 整个应用只订阅这一次（App.vue），页面不用各自处理
     */
    startSync() {
      if (syncing) return
      syncing = true
      // 补缩略图只发任务通知。用户已经打开照片时，完成或取消后更新已写入的地址。
      subscribeTaskEvents(e => {
        if (e.type !== 'task') return
        const task = e.task as { kind: string; status: string; processed: number }
        if (task.kind === 'thumb' && task.processed && ['done', 'failed', 'cancelled'].includes(task.status)) this.reload()
      })
      subscribeAppEvents((e) => {
        if (e.type === 'albums-changed') {
          if (e.photos) this.applyMarks(e.photos)
        } else if (e.type === 'photos-changed' && e.invalidated) {
          if (!this.items.length && !this.version && !this.refreshing && !this.loadFailed) return
          this.invalidateLibrary()
          void this.fetchAll()
        } else if (e.type === 'photos-changed' && e.rev) {
          this.applyPlaces(e.rev, e.photos)
        } else if (isFullChange(e)) {
          // 断线期间可能错过移库或重置，重连验证失败时不能沿用旧库。
          if (e.type === 'reconnected' && (this.databaseId || this.items.length || this.loading || this.loadFailed)) void this.load(true).catch(() => {})
          else this.reload()
        }
      })
    },
    /** 静默重新读取（不显示加载状态）；短时间内的多次通知合并成一次。还没读过照片时不用读 */
    reload() {
      if (!this.items.length && !this.loading) return
      // 通知到达就暂停写入，合并等待期间旧请求返回也不能解锁。
      requested++
      this.refreshing = true
      const revision = this.libraryRevision
      reloadSoon ??= coalesce(async () => {
        if (revision === this.libraryRevision && this.refreshing) await this.load().catch(() => {})
      }, 250)
      reloadSoon()
    },
    invalidateLibrary() {
      requested++
      missed = false
      reloadSoon = null
      seenRevs.clear()
      pendingRevs.clear()
      this.loading = false
      this.loadFailed = true
      this.refreshing = false
      this.items = []
      this.layoutRevision++
      this.libraryRevision++
    },
    // 断线重连、扫描清理期间又发起了普通刷新，也必须等一次完整读取成功才能确认图库有效。
    async load(discardOnFailure = false) {
      const mine = ++requested
      // 这次快照已经涵盖先到的整批通知。迟到的回执只交还给编辑窗口，
      // 不再覆盖快照、也不当成读取期间的新改动再读一次。
      for (const rev of pendingRevs) seenRevs.add(rev)
      pendingRevs.clear()
      this.refreshing = true
      if (discardOnFailure) this.mustVerify = true
      inFlight++
      try {
        const { items: fresh, databaseId } = await readPhotos()
        if (mine === requested) {
          if (this.databaseId && !databaseId) throw new Error('Missing database identity')
          const replaced = this.databaseId && this.databaseId !== databaseId
          if (databaseId) this.databaseId = databaseId
          if (replaced || (!fresh.length && this.items.length)) {
            reloadSoon = null
            this.libraryRevision++
          }
          this.items = replaced ? fresh : mergePhotos(this.items, fresh)
          this.layoutRevision++
          this.mustVerify = false
          this.loadFailed = false
          this.error = null
          this.version++
        }
      } catch (e) {
        if (mine === requested) {
          if (this.loading) this.error = e instanceof Error ? e.message : String(e)
          if (this.mustVerify || !transientReadError(e)) this.invalidateLibrary()
          else this.loadFailed = true
        }
        throw e
      } finally {
        if (mine === requested) {
          this.refreshing = false
          this.loading = false
        }
        inFlight--
        if (!inFlight && missed) {
          missed = false
          this.reload()
        }
      }
    },
    /** 把服务端返回或广播的成片标记、星级、标签写到已读进来的照片上 */
    applyMarks(marks: PhotoMark[]) {
      if (inFlight) missed = true
      if (this.applyPhotoPatches(marks)) this.version++
    },
    /** 改地名的结果写到已读进来的照片上；rev 相同的只处理一次 */
    applyPlaces(rev: string, photos?: PhotoPlacePatch[]) {
      if (seenRevs.has(rev)) return
      if (!photos) {
        pendingRevs.add(rev)
        this.reload()
        return
      }
      seenRevs.add(rev)
      if (inFlight) missed = true
      this.applyPhotoPatches(photos)
      // 整组改名时照片字段可能都没变（都单独改过），筛选项里的组名仍然变了，照样算一次
      this.version++
    },
    /**
     * 设置照片的手动成片标记，接口成功后同步本地对象
     */
    async setPortfolioPick(id: string, pick: 'add' | 'exclude' | 'auto', expected?: number) {
      const revision = this.libraryRevision
      const res = await fetch(`/api/photos/${encodeURIComponent(id)}/portfolio`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pick, expected }),
      })
      if (res.status === 409 && expected !== undefined) return false
      if (!res.ok) throw new Error(await res.text())
      const mark = await res.json()
      if (revision === this.libraryRevision) this.applyMarks([mark])
      return true
    },
    /** 打星，0 清除。按先后一个个发，连着改时以最后一次为准 */
    setRating(id: string, rating: number): Promise<RatingGroup[]> {
      return this.setRatings([{ rating, ids: [id] }])
    },
    /** 一次给很多张打星，全部成功或全部不改。返回改了的照片各自原来的星级，再传进来就是撤销 */
    setRatings(groups: RatingGroup[]): Promise<RatingGroup[]> {
      return this.putMarks('ratings', { groups })
    },
    /** 给一张或很多张照片加上（on）或去掉一个标签，全部成功或全部不改。返回改了的照片各自原来的标签，传给 restoreTags 就是撤销 */
    setTag(ids: string[], tag: string, on: boolean): Promise<TagGroup[]> {
      return this.putMarks('tags', { ids, tag, on })
    },
    restoreTags(groups: TagGroup[]): Promise<TagGroup[]> {
      return this.putMarks('tags', { groups })
    },
    /** 改星级或标签：排队发出，把结果写到已读进来的照片上，返回撤销用的原值 */
    putMarks<T>(kind: 'ratings' | 'tags', body: unknown): Promise<T[]> {
      const revision = this.libraryRevision
      const sent = markQueue.then(async () => {
        const res = await fetch(`/api/photos/${kind}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error || String(res.status)), { status: res.status })
        const { changed, previous } = await res.json() as { changed: PhotoMark[]; previous: T[] }
        if (revision === this.libraryRevision) this.applyMarks(changed)
        return previous
      })
      markQueue = sent.catch(() => {})
      return sent
    },
    /**
     * 读取全部地点组的轻量信息（不含候选和照片）
     */
    async fetchPlaceGroups(): Promise<PlaceGroupSummary[]> {
      const res = await fetch('/api/places/groups?names=1')
      if (!res.ok) throw new Error(await res.text())
      return await res.json()
    },
    /**
     * 读取地点组（含全部候选）
     */
    async fetchPlaceGroup(id: number): Promise<PlaceGroup> {
      const res = await fetch(`/api/places/groups/${id}`)
      if (!res.ok) throw new Error('读取失败')
      return await res.json()
    },
    // GPX 从整库快照生成确认清单。独立窗口也在核对时绑定原库，保存和撤销都不能改用新库。
    bindPlaceWrite(signal = new AbortController().signal) {
      if (!this.databaseId || this.writesInvalid || this.refreshing || signal.aborted) return AbortSignal.abort()
      const bound = placeDatabases.get(signal)
      if (bound && bound !== this.databaseId) return AbortSignal.abort()
      placeDatabases.set(signal, this.databaseId)
      return signal
    },
    async requestPlaceWrite(url: string, init: RequestInit, signal?: AbortSignal) {
      if (!signal) return fetch(url, init)
      signal.throwIfAborted()
      const databaseId = placeDatabases.get(signal) ?? this.databaseId
      if (this.writesInvalid || databaseId !== this.databaseId) throw new DOMException('Aborted', 'AbortError')
      if (!databaseId) return fetch(url, init)
      placeDatabases.set(signal, databaseId)
      const res = await fetch(url, {
        ...init,
        headers: { ...init.headers, 'X-PhotoMap-Database': databaseId },
      })
      // 可能错过了重置通知。只重读核实，不向新库重发写入。
      if (res.status === 412 && databaseId === this.databaseId && !this.mustVerify) void this.fetchAll(true)
      return res
    },
    /**
     * 修改地名：scope 为 photo 只改这张，group 改整组；name 为 null 表示恢复自动。
     * 成功后用返回的 updated 同步本地照片，并返回最新的地点组，以及撤销用的 previous
     */
    async setPlace(photoId: string, scope: 'photo' | 'group' | 'photos' | 'selection', name: string | null, photoIds?: string[], signal?: AbortSignal): Promise<{ group: PlaceGroup; previous: unknown }> {
      const revision = this.libraryRevision
      const res = await this.requestPlaceWrite(`/api/photos/${encodeURIComponent(photoId)}/place`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, name, photoIds }),
      }, signal)
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      signal?.throwIfAborted()
      if (revision === this.libraryRevision) this.applyPlaces(data.rev, data.updated || [])
      return data
    },
    /**
     * 按需获取远处（3 公里内）的知名景点，结果存在组上
     */
    async fetchFarCandidates(groupId: number): Promise<PlaceGroup> {
      const res = await fetch(`/api/places/groups/${groupId}/far`, { method: 'POST' })
      if (!res.ok) {
        let msg = ''
        try { msg = (await res.json()).error } catch { /* 非 JSON */ }
        throw new Error(msg || `请求失败（${res.status}）`)
      }
      return await res.json()
    },
    /**
     * 重新请求该组的地理编码候选
     */
    async regeocodePlaceGroup(id: number, accept?: (group: PlaceGroup) => boolean): Promise<PlaceGroup> {
      const res = await fetch(`/api/places/groups/${id}/regeocode`, { method: 'POST' })
      // 查询失败也会返回最新组，可能已经取到区域名和部分候选。
      const data = await res.json()
      const group = res.ok ? data : res.status === 502 ? data?.group : null
      if (group?.id !== id || !Array.isArray(group.candidates) || (!res.ok && !group.incomplete)) throw new Error('获取失败')
      const result = res.ok ? group : { ...group, geocodeFailure: group.geocodeFailure || 'unknown' }
      this.placeLookup = { id, applied: accept?.(result) }
      return result
    },
    /**
     * 从后端加载排版索引（带加载状态，页面首次读取和手动刷新用）
     */
    async fetchAll(discardOnFailure = false) {
      this.loading = true
      this.error = null
      try {
        await this.load(discardOnFailure)
      } catch { /* 只有最新请求能更新错误和加载状态 */ }
    },
  },
})

