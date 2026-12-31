import { ui, uiLabel } from '../composables/uiText'
import type { Photo } from '../stores/photos'
import type { AlbumFilter, AlbumFacets, FacetOption } from '../components/album/types'
import { photoDayKey } from './localDay'
import { countTags, tagKey, uniqueTags } from './photoTags'
import { inFocalRange, SUPER_TELE } from './focalRanges'
import type { OrientationKey } from './suggestionsApi'

/**
 * 相册内页的精细筛选：只在前端对已加载的照片做，不改相册成员。
 * 各个维度（相机、镜头、焦段、地点、日期、光线时段、构图、星级、标签、有没有 RAW）之间取交集，同一维度内多选取并集；
 * 候选项全部从本相册的照片汇总，只列出实际出现的。
 */

export const UNKNOWN_DAY = '未知日期'

// ---------- 焦段、时段、构图的名称 ----------
// 每张照片属于哪一类由服务端算好（photo.focalBand / lightSlot / orientation），这里只有区间的名称和顺序。
// 条件块、排布标题要当场显示，不能等请求，所以名称留了这一份；另一份在 server/src/services/filterDefs.ts（测试比对）

export interface FocalBand {
  key: string
  label: string
  range: string
}

// 由短到长
export const FOCAL_BANDS: FocalBand[] = [
  { key: 'ultra', label: '超广', range: '<24mm' },
  { key: 'wide', label: '广角', range: '24–35mm' },
  { key: 'standard', label: '标准', range: '36–70mm' },
  { key: 'mid-tele', label: '中长焦', range: '71–135mm' },
  { key: 'tele', label: '长焦', range: '>135mm' },
]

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

export const ORIENTATION_LABELS: Record<OrientationKey, string> = {
  get landscape() { return ui('横构图') },
  get portrait() { return ui('竖构图') },
  get square() { return ui('方构图') },
}

// ---------- 单张照片的各维度取值 ----------

/** 地点：照片的最终地名（服务端按 placeName.ts 写好）；没有返回 null */
export const placeLabel = (p: Photo): string | null => p.locationName?.trim() || null
/** 地点筛选的取值：和画廊一样按存的原样完全匹配；显示常用地点名字的照片，原地名也能匹配 */
const placeValues = (p: Photo): string[] => [...new Set([p.locationName, p.placeOriginalName])].filter((v): v is string => !!v)

const cameraOf = (p: Photo) => p.cameraName?.trim() || null
const lensOf = (p: Photo) => p.lensName?.trim() || null
const dayOf = (p: Photo) => photoDayKey(p) ?? UNKNOWN_DAY

// ---------- 筛选条件 ----------

export function emptyFilter(): AlbumFilter {
  return { cameras: [], lenses: [], focalBands: [], focalMin: null, focalMax: null, places: [], days: [], slots: [], orientations: [], rating: null, tags: [], hasRaw: false, onlyEdited: false }
}

const hasFocalRange = (f: AlbumFilter) => !!f.focalRanges?.length || f.focalMin != null || f.focalMax != null

/** 有几个维度设了条件（焦段的区间与精确范围算一个维度；「只看成片」也算一个） */
export function activeCount(f: AlbumFilter): number {
  return (
    (f.cameras.length ? 1 : 0) +
    (f.lenses.length ? 1 : 0) +
    (f.focalBands.length || hasFocalRange(f) ? 1 : 0) +
    (f.places.length ? 1 : 0) +
    (f.days.length ? 1 : 0) +
    (f.slots.length ? 1 : 0) +
    (f.orientations.length ? 1 : 0) +
    (f.rating != null ? 1 : 0) +
    (f.tags.length ? 1 : 0) +
    (f.hasRaw ? 1 : 0) +
    (f.onlyEdited ? 1 : 0)
  )
}

/**
 * 前端唯一一份“照片是否符合条件”的判断；另一份（画廊、相册规则、分面、建议用）是 server/src/services/photoFilter.ts 的 filterClauses。
 * 这里必须当场算：内页筛选只作用于已读进来的照片，每点一下都要立刻反应。两边由 server/test/filter-single-source.test.ts 比对
 *
 * 某张照片是否符合精细筛选；没有对应信息的照片在该维度有条件时一律不符合。「只看成片」不在这里判断，由分团时处理（标签里的地点不受它影响） */
export function matchesFilter(p: Photo, f: AlbumFilter, tagKeys = new Set(f.tags.map(tagKey))): boolean {
  if (f.cameras.length) {
    const v = cameraOf(p)
    if (!v || !f.cameras.includes(v)) return false
  }
  if (f.lenses.length) {
    const v = lensOf(p)
    if (!v || !f.lenses.includes(v)) return false
  }
  if (f.focalBands.length || hasFocalRange(f)) {
    const mm = p.focalMm
    if (mm == null) return false
    if (f.focalBands.length) {
      if (!p.focalBand || !f.focalBands.includes(p.focalBand)) return false
    } else if (f.focalRanges?.length) {
      if (!f.focalRanges.some(r => inFocalRange(mm, r))) return false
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
    if (!placeValues(p).some((v) => f.places.includes(v))) return false
  }
  if (f.days.length && !f.days.includes(dayOf(p))) return false
  if (f.slots.length) {
    if (!p.lightSlot || !f.slots.includes(p.lightSlot)) return false
  }
  if (f.orientations.length) {
    if (!p.orientation || !f.orientations.includes(p.orientation)) return false
  }
  if (f.rating != null && (f.rating === 0 ? !!p.rating : (p.rating ?? 0) < f.rating)) return false
  if (tagKeys.size && !p.userTags?.some(t => tagKeys.has(tagKey(t)))) return false
  if (f.hasRaw && !p.fileKind) return false
  return true
}

export function applyFilter(photos: Photo[], f: AlbumFilter): Photo[] {
  if (!activeCount(f)) return photos
  const tagKeys = new Set(f.tags.map(tagKey))
  return photos.filter((p) => matchesFilter(p, f, tagKeys))
}

// ---------- 候选项 ----------

function countBy(photos: Photo[], pick: (p: Photo) => string | null | string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of photos) {
    const v = pick(p)
    for (const x of Array.isArray(v) ? v : [v]) if (x) m.set(x, (m.get(x) ?? 0) + 1)
  }
  return m
}

// 张数多的在前，张数相同按名称
function byCount(m: Map<string, number>): FacetOption[] {
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
    .map(([key, count]) => ({ key, label: key, count }))
}

/** 和画廊分面一致，按其余条件计数，忽略焦段本身。 */
export function computeFocalOptions(photos: Photo[], f?: AlbumFilter) {
  const other = f && { ...f, focalBands: [], focalMin: null, focalMax: null, focalRanges: undefined }
  const tagKeys = new Set(f?.tags.map(tagKey))
  const bandCount = new Map<string, number>()
  const superTeleCounts = SUPER_TELE.map(() => 0)
  let min = Infinity
  let max = -Infinity
  for (const p of photos) {
    if (other && ((other.onlyEdited && p.isFinal !== 1) || !matchesFilter(p, other, tagKeys))) continue
    if (p.focalMm != null && p.focalBand) {
      bandCount.set(p.focalBand, (bandCount.get(p.focalBand) ?? 0) + 1)
      const i = SUPER_TELE.findIndex(range => inFocalRange(p.focalMm!, range))
      if (i >= 0) superTeleCounts[i]++
      min = Math.min(min, p.focalMm)
      max = Math.max(max, p.focalMm)
    }
  }
  return { bandCount, superTeleCounts, focalRange: min <= max ? { min: Math.round(min), max: Math.round(max) } : null }
}

/** 汇总本相册各维度实际出现的选项与张数 */
export function computeFacets(photos: Photo[]): AlbumFacets {
  const { bandCount, focalRange } = computeFocalOptions(photos)
  const slotCount = countBy(photos, p => p.lightSlot ?? null)
  const orientationCount = countBy(photos, p => p.orientation ?? null)
  const days = countBy(photos, dayOf)
  return {
    cameras: byCount(countBy(photos, cameraOf)),
    lenses: byCount(countBy(photos, lensOf)),
    focalBands: FOCAL_BANDS.filter((b) => bandCount.has(b.key)).map((b) => ({ key: b.key, label: uiLabel(b.label), hint: b.range, count: bandCount.get(b.key)! })),
    focalRange,
    places: byCount(countBy(photos, placeValues)),
    // 日期按时间正序，未知日期排最后
    days: [...days.entries()]
      .sort((a, b) => (a[0] === UNKNOWN_DAY ? 1 : b[0] === UNKNOWN_DAY ? -1 : a[0].localeCompare(b[0])))
      .map(([key, count]) => ({ key, label: key === UNKNOWN_DAY ? ui('未知日期') : key.slice(5).replace('-', '.'), hint: key === UNKNOWN_DAY ? undefined : key.slice(0, 4), count })),
    slots: LIGHT_SLOTS.filter((s) => slotCount.has(s.key)).map((s) => ({ key: s.key, label: uiLabel(s.label), hint: s.range, count: slotCount.get(s.key)! })),
    orientations: (Object.keys(ORIENTATION_LABELS) as OrientationKey[]).filter((k) => orientationCount.has(k))
      .map((key) => ({ key, label: ORIENTATION_LABELS[key], count: orientationCount.get(key)! })),
    tags: countTags(photos).map(({ name, count }) => ({ key: name, label: name, count })),
    raw: photos.filter((p) => p.fileKind).length,
  }
}

/** 相册内容变了（照片被移出、地点被改）之后，去掉已经不存在的已选项，免得留下一个看不见又筛掉照片的条件 */
export function pruneFilter(f: AlbumFilter, facets: AlbumFacets): AlbumFilter {
  const keep = <T extends string>(sel: T[], opts: FacetOption[]) => {
    const set = new Set(opts.map((o) => o.key))
    return sel.every((k) => set.has(k)) ? sel : sel.filter((k) => set.has(k))
  }
  const names = new Map(facets.tags.map(t => [tagKey(t.key), t.key]))
  const tags = uniqueTags(f.tags).map(t => names.get(tagKey(t))).filter((t): t is string => t !== undefined)
  const next: AlbumFilter = {
    ...f,
    cameras: keep(f.cameras, facets.cameras),
    lenses: keep(f.lenses, facets.lenses),
    focalBands: keep(f.focalBands, facets.focalBands),
    places: keep(f.places, facets.places),
    days: keep(f.days, facets.days),
    slots: keep(f.slots, facets.slots),
    orientations: keep(f.orientations, facets.orientations),
    tags: tags.length === f.tags.length && tags.every((t, i) => t === f.tags[i]) ? f.tags : tags,
    hasRaw: f.hasRaw && facets.raw > 0,
  }
  const same =
    next.cameras === f.cameras && next.lenses === f.lenses && next.focalBands === f.focalBands &&
    next.places === f.places && next.days === f.days && next.slots === f.slots &&
    next.orientations === f.orientations && next.tags === f.tags && next.hasRaw === f.hasRaw
  return same ? f : next
}
