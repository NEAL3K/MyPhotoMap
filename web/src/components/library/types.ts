import { ui } from '../../composables/uiText'
export type PreviewMode = 'eager' | 'on-demand' | 'off'
export type FeatureKey = 'mini-thumb' | 'thumbhash' | 'heic' | 'geocode'
export type DisabledFeaturesMap = Record<FeatureKey, boolean>

/** 图库的缓存设置和由它得出的跳过原因，都由后端给出（server/src/services/cacheSkip.ts），界面只显示 */
export type SkipReason = 'on-demand' | 'off' | 'disabled'
export type LibrarySettingsState = {
  previewMode: PreviewMode
  disabledFeatures: DisabledFeaturesMap
  /** 批量补齐 / 重新生成时这一项为什么跳过这个图库；null 表示不跳过 */
  cacheSkip: Record<'mini-thumb' | 'thumbhash' | 'heic' | 'preview', SkipReason | null>
}

/** 封面的一格。照片不够 9 张时有几张给几张，第一格是大的那张 */
export type LibraryCover = {
  slot: number
  hasPin: boolean
  pinCount: number
  id: string
  thumbnailUrl: string
  previewUrl: string | null
  aspectRatio: number | null
  /** 主人自己选的 */
  pinned: boolean
}

export type LibraryInfo = LibrarySettingsState & {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  placeGroups: number
  pendingGroups: number
  namedGroups: number
  /** 按「还出现在哪些图库」分堆的地点数；合计用 placeTotals.ts */
  placeBuckets: { key: string; groups: number; pending: number }[]
  lastScanAt: string | null
  scanErrorCount?: number
  covers: LibraryCover[]
  /** 正在扫描、还没有照片入库的占位行（后端放进列表、排好位置） */
  pending?: boolean
}

export type LibraryMaintSummary = {
  root: string | null
  photoCount: number
  /** xxDone：已有几张（以硬盘上的文件为准）；null 表示后台还没统计完，界面显示「统计中…」 */
  thumbDone: number | null
  miniDone: number | null
  thumbhashDone: number | null
  thumbhashBytes: number
  heicEligible: number
  heicDone: number | null
  previewEligible: number
  previewDone: number | null
  /** xxBlocked：缺着但补齐不了的张数（缩略图、HEIC、高像素预览缺原图，迷你缩略图、占位图缺缩略图） */
  thumbBlocked: number | null
  miniBlocked: number | null
  thumbhashBlocked: number | null
  heicBlocked: number | null
  previewBlocked: number | null
  /** 界面叠加：这几项正在清理 / 生成中，新张数到达前不显示旧数（见 cachePending.ts） */
  busy?: Partial<Record<'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', string>>
  /** 仅在硬盘快照未就绪时作兜底；展示一律优先取 /api/libraries/storage 快照 */
  previewBytes: number
}

/** 文件夹浏览目录项（与后端 /api/fs/dirs 一致） */
export interface FsDirItem {
  name: string
  path: string
}

/**
 * GET /api/fs/dirs 的返回结构
 * path 为 null 表示磁盘列表根视图（仅 Windows）；parent 为 null 表示没有上一级；
 * shortcuts 仅在根视图返回
 */
export interface FsDirsResponse {
  path: string | null
  parent: string | null
  entries: FsDirItem[]
  shortcuts?: FsDirItem[]
}

import { pathCompareKey } from '../../utils/folderPath'

/** 空间条上的五类缓存 */
export type CacheSpaceKey = 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
/** 「空间与维护」列表里的各行 */
export type SpaceKey = CacheSpaceKey | 'scan' | 'geocode'

export const keyOf = (l: { root: string | null }) => (l.root === null ? '' : pathCompareKey(l.root))
export const nameOf = (l: { root: string | null; name: string | null }) => (l.root === null ? ui('未归属') : l.name || l.root)

export { formatBytes, formatSize } from '../../utils/fileSize'

export function formatLastScan(iso: string | null): string {
  if (!iso) return ui('未记录上次扫描时间')
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ui('未记录上次扫描时间')
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (sameDay) return ui('上次 今天 {0}:{1}', hh, mm)
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) {
    return ui('上次 昨天 {0}:{1}', hh, mm)
  }
  const mon = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  if (d.getFullYear() === now.getFullYear()) return ui('上次 {0}-{1} {2}:{3}', mon, day, hh, mm)
  return ui('上次 {0}-{1}-{2}', d.getFullYear(), mon, day)
}
