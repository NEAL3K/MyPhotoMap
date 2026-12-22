import { defineStore } from 'pinia'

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
  id: string
  title?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string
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
  // 按真实内容识别的 MIME 类型
  mimeType?: string
  latitude?: number | null
  longitude?: number | null
  country?: string | null
  city?: string | null
  locationName?: string | null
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
  id: string
  thumbnailUrl: string | null
  dateTaken: string | null
  locationName: string | null
  placeOverride: string | null
}

export interface PlaceGroup {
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
  geocodedAt: string | null
  geocodeError: string | null
  startTime: string | null
  startDay: string | null // 最早那张照片的拍摄地当地日期
  endTime: string | null
  photoCount: number
  candidates: PlaceCandidate[]
  // 远处知名景点的获取时间（空 = 尚未获取）
  farFetchedAt?: string | null
  photos?: PlaceGroupPhoto[]
}

// 地点组列表项（「地点」对话框左栏）：不含候选和照片全量
export interface PlaceGroupSummary {
  id: number
  overrideName: string | null
  autoName: string | null
  city: string | null
  country: string | null
  district: string | null
  startTime: string | null
  startDay: string | null // 最早那张照片的拍摄地当地日期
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

export const usePhotosStore = defineStore('photos', {
  state: () => ({
    items: [] as Photo[],
    loading: false,
    error: '' as string | null,
    markVersion: 0, // 手动成片标记改过几次；按成片筛选的结果据此重新查询
  }),
  actions: {
    /** 把服务端返回或广播的成片标记结果写到已读进来的照片上 */
    applyMark(mark: { id: string; portfolioPick: number | null; isFinal: number }) {
      const photo = this.items.find((p) => p.id === mark.id)
      if (photo) Object.assign(photo, { portfolioPick: mark.portfolioPick, isFinal: mark.isFinal })
    },
    /**
     * 设置照片的手动成片标记，接口成功后同步本地对象
     */
    async setPortfolioPick(id: string, pick: 'add' | 'exclude' | 'auto') {
      const res = await fetch(`/api/photos/${encodeURIComponent(id)}/portfolio`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pick }),
      })
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      const photo = this.items.find((p) => p.id === id)
      this.applyMark(data)
      this.markVersion++
    },
    /**
     * 读取全部地点组的轻量信息（不含候选和照片）
     */
    async fetchPlaceGroups(): Promise<PlaceGroupSummary[]> {
      const res = await fetch('/api/places/groups')
      if (!res.ok) throw new Error(await res.text())
      return await res.json()
    },
    /**
     * 读取地点组（含全部候选）
     */
    async fetchPlaceGroup(id: number): Promise<PlaceGroup> {
      const res = await fetch(`/api/places/groups/${id}`)
      if (!res.ok) throw new Error(await res.text())
      return await res.json()
    },
    /**
     * 修改地名：scope 为 photo 只改这张，group 改整组；name 为 null 表示恢复自动。
     * 成功后用返回的 updated 同步本地照片，并返回最新的地点组
     */
    async setPlace(photoId: string, scope: 'photo' | 'group' | 'photos', name: string | null, photoIds?: string[]): Promise<PlaceGroup> {
      const res = await fetch(`/api/photos/${encodeURIComponent(photoId)}/place`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, name, photoIds }),
      })
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      for (const u of data.updated || []) {
        const photo = this.items.find((p) => p.id === String(u.id))
        if (photo) {
          photo.locationName = u.locationName
          photo.placeOverride = u.placeOverride
        }
      }
      return data.group as PlaceGroup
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
    async regeocodePlaceGroup(id: number): Promise<PlaceGroup> {
      const res = await fetch(`/api/places/groups/${id}/regeocode`, { method: 'POST' })
      if (!res.ok) {
        let msg = ''
        try { msg = (await res.json()).error } catch { /* 非 JSON */ }
        throw new Error(msg || `请求失败（${res.status}）`)
      }
      return await res.json()
    },
    /**
     * 从后端加载全部照片信息
     * 同时将 exif 字段从字符串安全解析为对象
     */
    async fetchAll() {
      this.loading = true
      this.error = null
      try {
        const res = await fetch('/api/photos')
        if (!res.ok) throw new Error(await res.text())
        const data = await res.json()

        // 统一在 Store 中解析 exif，避免各个组件重复解析
        this.items = (data || []).map((row: any) => {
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
      } catch (e: any) {
        this.error = e?.message || String(e)
      } finally {
        this.loading = false
      }
    },
  },
})

