import type { Photo } from '../../stores/photos'

// 相册概览画布的一天：一个簇
export interface AlbumDay {
  key: string // 'YYYY-MM-DD'，唯一，已按时间升序
  dateLabel: string // 如 '2026.07.04'
  place: string // 可为空
  photos: Photo[] // 已筛选、按时间排好，不会为空
  editedCount: number
}
