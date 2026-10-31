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
}

export interface Photo {
  id: string
  title?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string
  originalUrl?: string
  thumbnailUrl?: string
  // 原始文件的绝对路径（以 / 分隔）
  storageKey?: string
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
  isEdited?: number | null
  // 识别命中的原因码（JSON 数组字符串）
  editReasons?: string | null
  // 作品集手动挑选：1 手动加入 / -1 手动排除 / null 自动
  portfolioPick?: number | null
  accentColor?: string | null
  // JSON 字符串：[{ hex, weight }]
  palette?: string | null
}

export const usePhotosStore = defineStore('photos', {
  state: () => ({
    items: [] as Photo[],
    loading: false,
    error: '' as string | null,
    // 每次扫描完成自增，页面监听它刷新数据
    scanVersion: 0,
  }),
  actions: {
    markScanned() {
      this.scanVersion++
    },
    /**
     * 设置照片的作品集挑选状态，接口成功后同步本地对象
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
      if (photo) photo.portfolioPick = data.portfolioPick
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

