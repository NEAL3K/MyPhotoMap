import type { Photo, PhotoExif } from '../stores/photos'
import type { AlbumFilter, AlbumFacets, FacetOption } from '../components/album/types'
import { cameraName, lensName } from './cameraNames'
import { exifOffset, parseOffsetMinutes, photoDayKey } from './localDay'

/**
 * 相册内页的精细筛选：只在前端对已加载的照片做，不改相册成员。
 * 六个维度（相机、镜头、焦段、地点、日期、光线时段）之间取交集，同一维度内多选取并集；
 * 候选项全部从本相册的照片汇总，只列出实际出现的。
 */

export const UNKNOWN_DAY = '未知日期'

// ---------- 焦段 ----------

/** 焦距（mm）：EXIF 里可能是数字，也可能是 "31.0 mm" 这样的字符串；小于 0.5mm（四舍五入为 0，如异常值 "0.1 mm" / "0.0 mm"）视作无效返回 null */
export function parseFocalMm(exif: PhotoExif | null | undefined): number | null {
  const v = exif?.FocalLength
  if (v == null) return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0.5 ? n : null
}

export interface FocalBand {
  key: string
  label: string
  range: string
}

// 常用摄影焦段，由短到长；判断时先把焦距四舍五入到整数 mm，与区间写法一致
export const FOCAL_BANDS: FocalBand[] = [
  { key: 'ultra', label: '超广', range: '<24mm' },
  { key: 'wide', label: '广角', range: '24–35mm' },
  { key: 'standard', label: '标准', range: '36–70mm' },
  { key: 'mid-tele', label: '中长焦', range: '71–135mm' },
  { key: 'tele', label: '长焦', range: '>135mm' },
]

export function focalBandOf(mm: number): FocalBand {
  const r = Math.round(mm)
  const key = r < 24 ? 'ultra' : r <= 35 ? 'wide' : r <= 70 ? 'standard' : r <= 135 ? 'mid-tele' : 'tele'
  return FOCAL_BANDS.find((b) => b.key === key)!
}

// ---------- 光线时段 ----------

export interface LightSlot {
  key: string
  label: string
  range: string
}

export const LIGHT_SLOTS: LightSlot[] = [
  { key: 'dawn', label: '清晨', range: '05–08' },
  { key: 'morning', label: '上午', range: '08–12' },
  { key: 'afternoon', label: '午后', range: '12–17' },
  { key: 'dusk', label: '黄昏', range: '17–20' },
  { key: 'night', label: '夜晚', range: '20–05' },
]

/** 拍摄地当地时间的小时（0–23），规则与 localDay.ts 的“一天”一致：有时区偏移按偏移，没有按本机时区；没有拍摄时间返回 null */
export function localHour(photo: Pick<Photo, 'dateTaken' | 'exif'>): number | null {
  if (!photo.dateTaken) return null
  const d = new Date(photo.dateTaken)
  if (isNaN(d.getTime())) return null
  const min = parseOffsetMinutes(exifOffset(photo.exif))
  return min != null ? new Date(d.getTime() + min * 60_000).getUTCHours() : d.getHours()
}

export function lightSlotOf(photo: Pick<Photo, 'dateTaken' | 'exif'>): LightSlot | null {
  const h = localHour(photo)
  if (h == null) return null
  const key = h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 20 ? 'dusk' : 'night'
  return LIGHT_SLOTS.find((s) => s.key === key)!
}

// ---------- 单张照片的各维度取值 ----------

/** 地点：优先具体地名（手动地名 > 自动地名），没有再退到城市；都没有返回 null */
export function placeLabel(p: Photo): string | null {
  return p.placeOverride?.trim() || p.locationName?.trim() || p.city?.trim() || null
}

const cameraOf = (p: Photo) => (p.exif ? cameraName(p.exif)?.trim() || null : null)
const lensOf = (p: Photo) => (p.exif ? lensName(p.exif)?.trim() || null : null)
const dayOf = (p: Photo) => photoDayKey(p) ?? UNKNOWN_DAY

// ---------- 筛选条件 ----------

export function emptyFilter(): AlbumFilter {
  return { cameras: [], lenses: [], focalBands: [], focalMin: null, focalMax: null, places: [], days: [], slots: [], onlyEdited: false }
}

const hasFocalRange = (f: AlbumFilter) => f.focalMin != null || f.focalMax != null

/** 有几个维度设了条件（焦段的区间与精确范围算一个维度；「只看成片」也算一个） */
export function activeCount(f: AlbumFilter): number {
  return (
    (f.cameras.length ? 1 : 0) +
    (f.lenses.length ? 1 : 0) +
    (f.focalBands.length || hasFocalRange(f) ? 1 : 0) +
    (f.places.length ? 1 : 0) +
    (f.days.length ? 1 : 0) +
    (f.slots.length ? 1 : 0) +
    (f.onlyEdited ? 1 : 0)
  )
}

/** 某张照片是否符合精细筛选；没有对应信息的照片在该维度有条件时一律不符合。「只看成片」不在这里判断，由分团时处理（标签里的地点不受它影响） */
export function matchesFilter(p: Photo, f: AlbumFilter): boolean {
  if (f.cameras.length) {
    const v = cameraOf(p)
    if (!v || !f.cameras.includes(v)) return false
  }
  if (f.lenses.length) {
    const v = lensOf(p)
    if (!v || !f.lenses.includes(v)) return false
  }
  if (f.focalBands.length || hasFocalRange(f)) {
    const mm = parseFocalMm(p.exif)
    if (mm == null) return false
    if (f.focalBands.length) {
      if (!f.focalBands.includes(focalBandOf(mm).key)) return false
    } else {
      // 起止填反时当作互换；按四舍五入后的整数 mm 比较，与区间一致
      const a = f.focalMin ?? 0
      const b = f.focalMax ?? Infinity
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const r = Math.round(mm)
      if (r < lo || r > hi) return false
    }
  }
  if (f.places.length) {
    const v = placeLabel(p)
    if (!v || !f.places.includes(v)) return false
  }
  if (f.days.length && !f.days.includes(dayOf(p))) return false
  if (f.slots.length) {
    const s = lightSlotOf(p)
    if (!s || !f.slots.includes(s.key)) return false
  }
  return true
}

export function applyFilter(photos: Photo[], f: AlbumFilter): Photo[] {
  return activeCount(f) ? photos.filter((p) => matchesFilter(p, f)) : photos
}

// ---------- 候选项 ----------

function countBy(photos: Photo[], pick: (p: Photo) => string | null): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of photos) {
    const v = pick(p)
    if (v) m.set(v, (m.get(v) ?? 0) + 1)
  }
  return m
}

// 张数多的在前，张数相同按名称
function byCount(m: Map<string, number>): FacetOption[] {
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
    .map(([key, count]) => ({ key, label: key, count }))
}

/** 汇总本相册各维度实际出现的选项与张数 */
export function computeFacets(photos: Photo[]): AlbumFacets {
  const bandCount = new Map<string, number>()
  const slotCount = new Map<string, number>()
  let min = Infinity
  let max = -Infinity
  for (const p of photos) {
    const mm = parseFocalMm(p.exif)
    if (mm != null) {
      const k = focalBandOf(mm).key
      bandCount.set(k, (bandCount.get(k) ?? 0) + 1)
      min = Math.min(min, mm)
      max = Math.max(max, mm)
    }
    const s = lightSlotOf(p)
    if (s) slotCount.set(s.key, (slotCount.get(s.key) ?? 0) + 1)
  }
  const days = countBy(photos, dayOf)
  return {
    cameras: byCount(countBy(photos, cameraOf)),
    lenses: byCount(countBy(photos, lensOf)),
    focalBands: FOCAL_BANDS.filter((b) => bandCount.has(b.key)).map((b) => ({ key: b.key, label: b.label, hint: b.range, count: bandCount.get(b.key)! })),
    focalRange: min <= max ? { min: Math.round(min), max: Math.round(max) } : null,
    places: byCount(countBy(photos, placeLabel)),
    // 日期按时间正序，未知日期排最后
    days: [...days.entries()]
      .sort((a, b) => (a[0] === UNKNOWN_DAY ? 1 : b[0] === UNKNOWN_DAY ? -1 : a[0].localeCompare(b[0])))
      .map(([key, count]) => ({ key, label: key === UNKNOWN_DAY ? key : key.slice(5).replace('-', '.'), hint: key === UNKNOWN_DAY ? undefined : key.slice(0, 4), count })),
    slots: LIGHT_SLOTS.filter((s) => slotCount.has(s.key)).map((s) => ({ key: s.key, label: s.label, hint: s.range, count: slotCount.get(s.key)! })),
  }
}

/** 相册内容变了（照片被移出、地点被改）之后，去掉已经不存在的已选项，免得留下一个看不见又筛掉照片的条件 */
export function pruneFilter(f: AlbumFilter, facets: AlbumFacets): AlbumFilter {
  const keep = (sel: string[], opts: FacetOption[]) => {
    const set = new Set(opts.map((o) => o.key))
    return sel.every((k) => set.has(k)) ? sel : sel.filter((k) => set.has(k))
  }
  const next: AlbumFilter = {
    ...f,
    cameras: keep(f.cameras, facets.cameras),
    lenses: keep(f.lenses, facets.lenses),
    focalBands: keep(f.focalBands, facets.focalBands),
    places: keep(f.places, facets.places),
    days: keep(f.days, facets.days),
    slots: keep(f.slots, facets.slots),
  }
  const same =
    next.cameras === f.cameras && next.lenses === f.lenses && next.focalBands === f.focalBands &&
    next.places === f.places && next.days === f.days && next.slots === f.slots
  return same ? f : next
}
