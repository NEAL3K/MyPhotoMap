import type { Photo } from '../../stores/photos'
import type { FocalRange } from '../../utils/focalRanges'
import type { FocalBandKey, OrientationKey } from '../../utils/suggestionsApi'

// 画布排布方式：按天（默认）/ 按光线时段 / 按地点 / 按镜头 / 按焦段
export type LayoutMode = 'day' | 'slot' | 'place' | 'lens' | 'focal'

// 相册概览画布的一团：可以是一天，也可以是一个时段、一处地点、一支镜头、一个焦段区间
export interface AlbumCluster {
  key: string // 在同一种排布下唯一
  title: string // 标签第一行的主文字：日期 / 时段 / 地名 / 镜头 / 焦段
  sub: string // 紧跟在主文字后面的补充（按天时是地点），可为空
  tag: string // 胶片条组间分隔上的简短标识，竖排，宽度有限
  photos: Photo[] // 已筛选、已排好顺序，不会为空
  editedCount: number
}

// 相册内页的精细筛选条件：维度之间取交集，同一维度内多选取并集
export interface AlbumFilter {
  cameras: string[]
  lenses: string[]
  focalBands: FocalBandKey[]
  focalRanges?: FocalRange[]
  focalMin: number | null // 精确焦段范围（mm），与 focalBands 二选一
  focalMax: number | null
  places: string[]
  days: string[] // 'YYYY-MM-DD'，或 '未知日期'
  slots: string[] // 光线时段的 key
  orientations: OrientationKey[]
  rating: number | null // 1～5 = 这么多星及以上，0 = 没打星，null = 不限
  tags: string[] // 主人加的标签
  hasRaw: boolean // 有 RAW 文件，同时有 JPG 的也算
  onlyEdited: boolean // 只看成片：和上面的维度一样，只管这次查看
}

// 一个可选项及它在本相册里的张数
export interface FacetOption {
  key: string
  label: string
  hint?: string // 区间的范围说明，如 '24–35mm'
  count: number
}

// 本相册里实际出现的各维度选项
export interface AlbumFacets {
  cameras: FacetOption[]
  lenses: FacetOption[]
  focalBands: FacetOption[]
  focalRange: { min: number; max: number } | null // 本相册已知焦段的最小 / 最大（mm）
  places: FacetOption[]
  days: FacetOption[]
  slots: FacetOption[]
  orientations: FacetOption[]
  tags: FacetOption[]
  raw: number // 有 RAW 文件的张数
}
