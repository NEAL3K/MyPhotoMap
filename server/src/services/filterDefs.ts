import { exifOffset, parseOffsetMinutes } from './days'

/**
 * 筛选条件共用定义：焦段区间、光线时段、构图、相机/镜头显示名。
 * 焦段区间与光线时段的边界与前端 web/src/utils/albumFilter.ts 保持一致（由服务端测试断言同步）。
 */

// ---------- 焦段 ----------

export type FocalBandKey = 'ultra' | 'wide' | 'standard' | 'mid-tele' | 'tele'

export type FocalBandDef = {
  key: FocalBandKey
  label: string
  range: string
}

/** 常用摄影焦段，由短到长；判断时先把焦距四舍五入到整数 mm，与区间写法一致 */
export const FOCAL_BANDS: FocalBandDef[] = [
  { key: 'ultra', label: '超广', range: '<24mm' },
  { key: 'wide', label: '广角', range: '24–35mm' },
  { key: 'standard', label: '标准', range: '36–70mm' },
  { key: 'mid-tele', label: '中长焦', range: '71–135mm' },
  { key: 'tele', label: '长焦', range: '>135mm' },
]

export const FOCAL_BAND_KEYS: FocalBandKey[] = FOCAL_BANDS.map((b) => b.key)

/** 解析焦距（mm）：EXIF 里可能是数字，也可能是 "31.0 mm" 这样的字符串；小于 0.5mm（四舍五入为 0，如异常值 "0.1 mm" / "0.0 mm"）视作无效返回 null */
export function parseFocalMmFromValue(v: unknown): number | null {
  if (v == null) return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0.5 ? n : null
}

function parseExifObject(exif: string | Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!exif) return null
  if (typeof exif === 'object') return exif
  try {
    const obj = JSON.parse(exif)
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function parseFocalMm(exif: string | Record<string, unknown> | null | undefined): number | null {
  const obj = parseExifObject(exif)
  return obj ? parseFocalMmFromValue(obj.FocalLength) : null
}

export function focalBandKeyOf(mm: number): FocalBandKey {
  const r = Math.round(mm)
  return r < 24 ? 'ultra' : r <= 35 ? 'wide' : r <= 70 ? 'standard' : r <= 135 ? 'mid-tele' : 'tele'
}

export function focalBandOfExif(exif: string | Record<string, unknown> | null | undefined): FocalBandKey | null {
  const mm = parseFocalMm(exif)
  return mm == null ? null : focalBandKeyOf(mm)
}

// ---------- 光线时段 ----------

export type LightSlotKey = 'dawn' | 'morning' | 'afternoon' | 'dusk' | 'night'

export type LightSlotDef = {
  key: LightSlotKey
  label: string
  range: string
}

export const LIGHT_SLOTS: LightSlotDef[] = [
  { key: 'dawn', label: '清晨', range: '05–08' },
  { key: 'morning', label: '上午', range: '08–12' },
  { key: 'afternoon', label: '午后', range: '12–17' },
  { key: 'dusk', label: '黄昏', range: '17–20' },
  { key: 'night', label: '夜晚', range: '20–05' },
]

export const LIGHT_SLOT_KEYS: LightSlotKey[] = LIGHT_SLOTS.map((s) => s.key)

/** 拍摄地当地时间的小时（0–23），规则与 days.ts 的“一天”一致：有时区偏移按偏移，没有按本机时区 */
export function localHour(dateTaken: string | null | undefined, exif: string | Record<string, unknown> | null | undefined): number | null {
  if (!dateTaken) return null
  const d = new Date(dateTaken)
  if (isNaN(d.getTime())) return null
  const min = parseOffsetMinutes(exifOffset(exif))
  return min != null ? new Date(d.getTime() + min * 60_000).getUTCHours() : d.getHours()
}

export function lightSlotKeyOfHour(h: number): LightSlotKey {
  return h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 20 ? 'dusk' : 'night'
}

export function lightSlotOf(dateTaken: string | null | undefined, exif: string | Record<string, unknown> | null | undefined): LightSlotKey | null {
  const h = localHour(dateTaken, exif)
  return h == null ? null : lightSlotKeyOfHour(h)
}

// ---------- 构图 ----------

export type OrientationKey = 'landscape' | 'portrait' | 'square'

export type OrientationDef = {
  key: OrientationKey
  label: string
}

/** 构图比例阈值（按 EXIF 转正后的宽高比）：> 1.05 为横、< 0.95 为竖，其余 [0.95, 1.05] 为方 */
export const ORIENTATION_LANDSCAPE_MIN = 1.05
export const ORIENTATION_PORTRAIT_MAX = 0.95

export const ORIENTATIONS: OrientationDef[] = [
  { key: 'landscape', label: '横构图' },
  { key: 'portrait', label: '竖构图' },
  { key: 'square', label: '方构图' },
]

export const ORIENTATION_KEYS: OrientationKey[] = ORIENTATIONS.map((o) => o.key)

/** 根据已转正的宽、高（或宽高比）判定构图；缺失或无效返回 null */
export function orientationOf(width: number | null | undefined, height: number | null | undefined, aspectRatio?: number | null): OrientationKey | null {
  let ratio: number | null = null
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    ratio = width / height
  } else if (typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0) {
    ratio = aspectRatio
  }
  if (ratio == null) return null
  if (ratio > ORIENTATION_LANDSCAPE_MIN) return 'landscape'
  if (ratio < ORIENTATION_PORTRAIT_MAX) return 'portrait'
  return 'square'
}

// ---------- 相机 / 镜头显示名（与 web/src/utils/cameraNames.ts 保持一致） ----------

export function cameraDisplayName(make: string | null | undefined, model: string | null | undefined): string | null {
  const m = model?.trim() || null
  const mk = make?.trim() || null
  if (m && mk && !m.toLowerCase().startsWith(mk.toLowerCase())) return `${mk} ${m}`
  return m || mk
}

export function lensDisplayName(lensMake: string | null | undefined, lensModel: string | null | undefined): string | null {
  return lensModel?.trim() || lensMake?.trim() || null
}

// ---------- 焦距直方图分桶（对数/常用摄影焦段感知，14 桶紧凑可读） ----------

export type FocalBin = { label: string; min: number; max: number | null }

export const FOCAL_HIST_BINS: FocalBin[] = [
  { label: '<16', min: 1, max: 15 },
  { label: '16–19', min: 16, max: 19 },
  { label: '20–23', min: 20, max: 23 },
  { label: '24–27', min: 24, max: 27 },
  { label: '28–34', min: 28, max: 34 },
  { label: '35', min: 35, max: 35 },
  { label: '36–49', min: 36, max: 49 },
  { label: '50', min: 50, max: 50 },
  { label: '51–69', min: 51, max: 69 },
  { label: '70–84', min: 70, max: 84 },
  { label: '85–104', min: 85, max: 104 },
  { label: '105–134', min: 105, max: 134 },
  { label: '135–199', min: 135, max: 199 },
  { label: '200+', min: 200, max: null },
]

export function focalHistBinIndex(mm: number): number {
  const r = Math.round(mm)
  for (let i = 0; i < FOCAL_HIST_BINS.length; i++) {
    const b = FOCAL_HIST_BINS[i]
    if (r >= b.min && (b.max == null || r <= b.max)) return i
  }
  return FOCAL_HIST_BINS.length - 1
}
