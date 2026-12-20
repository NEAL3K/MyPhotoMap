import { FOCAL_BANDS, LIGHT_SLOTS } from './albumFilter'
import type { AlbumFacetsResult, DateRange, FacetDimKey, PhotoFilter } from './suggestionsApi'

/** 一句话条件块的维度（器材合成一个块，含相机与镜头两列） */
export type SentenceDim = 'date' | 'place' | 'gear' | 'focal' | 'slot' | 'orientation' | 'edited'

export const DIM_ORDER: SentenceDim[] = ['date', 'place', 'gear', 'focal', 'slot', 'orientation', 'edited']

export const DIM_LABELS: Record<SentenceDim, string> = {
  date: '日期',
  place: '地点',
  gear: '器材',
  focal: '焦段',
  slot: '时段',
  orientation: '构图',
  edited: '成片',
}

export const ORIENTATION_LABELS: Record<string, string> = {
  landscape: '横构图',
  portrait: '竖构图',
  square: '方构图',
}

export function cleanFilter(f: PhotoFilter | null | undefined): PhotoFilter {
  if (!f) return {}
  const out: PhotoFilter = {}
  if (f.dateFrom) out.dateFrom = f.dateFrom
  if (f.dateTo) out.dateTo = f.dateTo
  if (f.dateRanges?.length) out.dateRanges = f.dateRanges.map((r) => ({ from: r.from, to: r.to }))
  if (f.countries?.length) out.countries = [...f.countries]
  if (f.cities?.length) out.cities = [...f.cities]
  if (f.placeNames?.length) out.placeNames = [...f.placeNames]
  if (f.placeGroupIds?.length) out.placeGroupIds = [...f.placeGroupIds]
  if (f.cameras?.length) out.cameras = [...f.cameras]
  if (f.lenses?.length) out.lenses = [...f.lenses]
  if (f.focalBands?.length) out.focalBands = [...f.focalBands]
  else {
    if (f.focalMin != null) out.focalMin = f.focalMin
    if (f.focalMax != null) out.focalMax = f.focalMax
  }
  if (f.timeSlots?.length) out.timeSlots = [...f.timeSlots]
  if (f.orientations?.length) out.orientations = [...f.orientations]
  if (f.edited === true || f.edited === false) out.edited = f.edited
  return out
}

export function isFilterEmpty(f: PhotoFilter | null | undefined): boolean {
  return Object.keys(cleanFilter(f)).length === 0
}

/** 规范化 JSON 字符串用于判等（键顺序和空数组不影响） */
export function filterSignature(f: PhotoFilter | null | undefined): string {
  if (!f) return 'null'
  const c = cleanFilter(f)
  const norm = Object.entries(c)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => {
      if (k === 'dateRanges' && Array.isArray(v)) {
        return [k, [...(v as DateRange[])].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))]
      }
      if (Array.isArray(v)) return [k, [...v].sort((a, b) => String(a).localeCompare(String(b)))]
      return [k, v]
    })
  return JSON.stringify(norm)
}

export function hasDim(f: PhotoFilter, dim: SentenceDim): boolean {
  switch (dim) {
    case 'date':
      return !!(f.dateFrom || f.dateTo || f.dateRanges?.length)
    case 'place':
      return !!(f.countries?.length || f.cities?.length || f.placeNames?.length || f.placeGroupIds?.length)
    case 'gear':
      return !!(f.cameras?.length || f.lenses?.length)
    case 'focal':
      return !!(f.focalBands?.length || f.focalMin != null || f.focalMax != null)
    case 'slot':
      return !!f.timeSlots?.length
    case 'orientation':
      return !!f.orientations?.length
    case 'edited':
      return f.edited === true
  }
}

export function removeDim(f: PhotoFilter, dim: SentenceDim | FacetDimKey): PhotoFilter {
  const next = cleanFilter(f)
  if (dim === 'date') {
    delete next.dateFrom
    delete next.dateTo
    delete next.dateRanges
  } else if (dim === 'place') {
    delete next.countries
    delete next.cities
    delete next.placeNames
    delete next.placeGroupIds
  } else if (dim === 'gear') {
    delete next.cameras
    delete next.lenses
  } else if (dim === 'camera') {
    delete next.cameras
  } else if (dim === 'lens') {
    delete next.lenses
  } else if (dim === 'focal') {
    delete next.focalBands
    delete next.focalMin
    delete next.focalMax
  } else if (dim === 'slot') {
    delete next.timeSlots
  } else if (dim === 'orientation') {
    delete next.orientations
  } else if (dim === 'edited') {
    delete next.edited
  }
  return next
}

// ---------- 日期工具 ----------

export function nextIsoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

export function prevIsoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d - 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

export function countRangeDays(r: DateRange): number {
  const [y1, m1, d1] = r.from.split('-').map(Number)
  const [y2, m2, d2] = r.to.split('-').map(Number)
  const t1 = Date.UTC(y1, m1 - 1, d1)
  const t2 = Date.UTC(y2, m2 - 1, d2)
  return Math.max(1, Math.round((t2 - t1) / 86_400_000) + 1)
}

/** 排序并合并重叠或相邻的日期区间 */
export function mergeDateRanges(ranges: DateRange[]): DateRange[] {
  if (!ranges.length) return []
  const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  const merged: DateRange[] = []
  for (const r of sorted) {
    const prev = merged[merged.length - 1]
    if (!prev) merged.push({ from: r.from, to: r.to })
    else if (r.from <= nextIsoDay(prev.to)) {
      if (r.to > prev.to) prev.to = r.to
    } else merged.push({ from: r.from, to: r.to })
  }
  return merged
}

/** 把 Filter 中的 dateRanges 或 dateFrom/dateTo 转为统一的区间数组（仅用于展示/编辑） */
export function getFilterDateRanges(f: PhotoFilter): DateRange[] {
  if (f.dateRanges?.length) return mergeDateRanges(f.dateRanges)
  if (f.dateFrom && f.dateTo) return [{ from: f.dateFrom, to: f.dateTo }]
  return []
}

function fmtDayShort(iso: string, showYear: boolean): string {
  const [y, m, d] = iso.split('-').map(Number)
  return showYear ? `${y} 年 ${m} 月 ${d} 日` : `${m} 月 ${d} 日`
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 整月 / 整年（含跨月、跨年的完整整月）说成「2026 年全年」「2026 年 7 月」，不到整月的返回 null */
function fmtWholePeriod(r: DateRange): string | null {
  const [y1, m1, d1] = r.from.split('-').map(Number)
  const [y2, m2, d2] = r.to.split('-').map(Number)
  if (d1 !== 1 || d2 !== daysInMonth(y2, m2)) return null
  if (m1 === 1 && m2 === 12) return y1 === y2 ? `${y1} 年全年` : `${y1}–${y2} 年`
  if (y1 === y2) return m1 === m2 ? `${y1} 年 ${m1} 月` : `${y1} 年 ${m1}–${m2} 月`
  return `${y1} 年 ${m1} 月–${y2} 年 ${m2} 月`
}

function fmtRangeHuman(r: DateRange, showYear: boolean): string {
  if (r.from === r.to) return fmtDayShort(r.from, showYear)
  const whole = fmtWholePeriod(r)
  if (whole) return whole
  const [y1, m1, d1] = r.from.split('-').map(Number)
  const [y2, m2, d2] = r.to.split('-').map(Number)
  if (y1 === y2 && m1 === m2) {
    return showYear ? `${y1} 年 ${m1} 月 ${d1}–${d2} 日` : `${m1} 月 ${d1}–${d2} 日`
  }
  if (y1 === y2) {
    return showYear ? `${y1} 年 ${m1} 月 ${d1} 日–${m2} 月 ${d2} 日` : `${m1} 月 ${d1} 日–${m2} 月 ${d2} 日`
  }
  return `${y1} 年 ${m1} 月 ${d1} 日–${y2} 年 ${m2} 月 ${d2} 日`
}

export function formatDateChip(f: PhotoFilter): string {
  if (f.dateRanges?.length) {
    const merged = mergeDateRanges(f.dateRanges)
    const thisYear = String(new Date().getFullYear())
    const needYear = merged.some((r) => r.from.slice(0, 4) !== thisYear || r.to.slice(0, 4) !== thisYear)
    const totalDays = merged.reduce((s, r) => s + countRangeDays(r), 0)
    if (merged.length <= 2) return merged.map((r) => fmtRangeHuman(r, needYear)).join('、')
    return `${fmtRangeHuman(merged[0], needYear)} 等 ${totalDays} 天`
  }
  if (f.dateFrom && f.dateTo) {
    const thisYear = String(new Date().getFullYear())
    const needYear = f.dateFrom.slice(0, 4) !== thisYear || f.dateTo.slice(0, 4) !== thisYear
    return fmtRangeHuman({ from: f.dateFrom, to: f.dateTo }, needYear)
  }
  if (f.dateFrom) return `${fmtDayShort(f.dateFrom, true)} 起`
  if (f.dateTo) return `${fmtDayShort(f.dateTo, true)} 前`
  return '选择日期'
}

export function formatPlaceChip(f: PhotoFilter, facets: AlbumFacetsResult | null, suggestedHint?: string): string {
  const names: string[] = []
  if (f.countries?.length) names.push(...f.countries)
  if (f.cities?.length) names.push(...f.cities)
  if (f.placeNames?.length) names.push(...f.placeNames)
  if (f.placeGroupIds?.length) {
    const gMap = new Map((facets?.placeGroups ?? []).map((g) => [g.id, g.label]))
    // 同名地点组（同一场馆分在不同时段）在句子里只说一次
    const gLabels = [...new Set(f.placeGroupIds.map((id) => gMap.get(id)).filter((x): x is string => !!x))]
    if (gLabels.length) names.push(...gLabels)
    else if (suggestedHint) return suggestedHint
    else names.push(`${f.placeGroupIds.length} 处地点`)
  }
  if (!names.length) return '选择地点'
  if (names.length <= 2) return names.join('、')
  return `${names.slice(0, 2).join('、')} 等 ${names.length} 处`
}

export function formatGearChip(f: PhotoFilter, facets: AlbumFacetsResult | null): string {
  const camLabel = new Map((facets?.cameras ?? []).map((c) => [c.value, c.label]))
  const lensLabel = new Map((facets?.lenses ?? []).map((l) => [l.value, l.label]))
  const names = [
    ...(f.cameras ?? []).map((v) => camLabel.get(v) ?? v),
    ...(f.lenses ?? []).map((v) => lensLabel.get(v) ?? v),
  ]
  if (!names.length) return '选择器材'
  if (names.length <= 2) return names.join('、')
  return `${names[0]} 等 ${names.length} 项`
}

export function formatFocalChip(f: PhotoFilter): string {
  if (f.focalBands?.length) {
    const map = new Map(FOCAL_BANDS.map((b) => [b.key, b.label]))
    return f.focalBands.map((k) => map.get(k) ?? k).join('、')
  }
  if (f.focalMin != null && f.focalMax != null) return `${f.focalMin}–${f.focalMax}mm`
  if (f.focalMin != null) return `≥${f.focalMin}mm`
  if (f.focalMax != null) return `≤${f.focalMax}mm`
  return '选择焦段'
}

export function formatSlotChip(f: PhotoFilter): string {
  if (!f.timeSlots?.length) return '选择时段'
  const map = new Map(LIGHT_SLOTS.map((s) => [s.key, s.label]))
  return f.timeSlots.map((k) => map.get(k) ?? k).join('、')
}

export function formatOrientationChip(f: PhotoFilter): string {
  if (!f.orientations?.length) return '选择构图'
  return f.orientations.map((k) => ORIENTATION_LABELS[k] ?? k).join('、')
}

export type SentenceItem = {
  dim: SentenceDim
  prefix: string
  suffix: string
}

/**
 * 把当前激活的条件拼成自然通顺的中文句子：
 * - 场景组（date → place → gear）：date 无前缀，place 前缀「在」，gear 前缀「用」，彼此用「、」连接
 * - 属性组（focal → slot → orientation）：彼此用「、」连接，顿号跟在前一项末尾防止折行到行首
 * - 若没有 date 且以 place / gear 开头，省略「收进」，避免「收进 在」「收进 用」的生硬衔接
 * - 场景组后接属性组或成片时补「拍的」（仅 date 时用「的」）；只有场景组时补「拍的照片」（仅 date 时用「的照片」）
 * - 例：
 *   - 仅日期：收进 [7 月 4–10 日] 的照片
 *   - 仅地点：在 [中国] 拍的照片
 *   - 仅器材：用 [SONY ILCE-7RM6] 拍的照片
 *   - 仅焦段：收进 [广角] 照片
 *   - 仅时段：收进 [午后] 拍的照片
 *   - 仅构图：收进 [竖构图] 照片
 *   - 仅成片：只收 [成片]
 *   - 地点 + 器材 + 焦段 + 时段：在 [中国]、用 [SONY ILCE-7RM6] 拍的 [广角]、[午后] 照片
 *   - 地点 + 器材 + 焦段 + 时段 + 成片：在 [中国]、用 [SONY ILCE-7RM6] 拍的 [广角]、[午后] [成片]
 *   - 全部：收进 [7 月 4–10 日]、在 [东京]、用 [A7C II] 拍的 [广角]、[午后]、[竖构图] [成片]
 */
export function buildSentence(f: PhotoFilter): { lead: string; items: SentenceItem[]; tail: string } {
  const active = DIM_ORDER.filter((d) => hasDim(f, d))
  if (!active.length) return { lead: '收进', items: [], tail: '' }

  const hasDate = active.includes('date')
  const hasPlace = active.includes('place')
  const hasGear = active.includes('gear')
  const hasFocal = active.includes('focal')
  const hasSlot = active.includes('slot')
  const hasOrient = active.includes('orientation')
  const hasEdited = active.includes('edited')

  const scene: SentenceDim[] = []
  if (hasDate) scene.push('date')
  if (hasPlace) scene.push('place')
  if (hasGear) scene.push('gear')

  const attrs: SentenceDim[] = []
  if (hasFocal) attrs.push('focal')
  if (hasSlot) attrs.push('slot')
  if (hasOrient) attrs.push('orientation')

  const onlyEdited = hasEdited && !scene.length && !attrs.length
  const hasAction = hasPlace || hasGear
  const startsWithPrep = !hasDate && hasAction
  const items: SentenceItem[] = []

  scene.forEach((dim, i) => {
    const isLastScene = i === scene.length - 1
    let prefix = ''
    if (dim === 'place') prefix = '在'
    else if (dim === 'gear') prefix = '用'

    let suffix = isLastScene ? '' : '、'
    if (isLastScene) {
      if (attrs.length || hasEdited) suffix = hasAction ? '拍的' : '的'
    }
    items.push({ dim, prefix, suffix })
  })

  attrs.forEach((dim, i) => {
    const isLastAttr = i === attrs.length - 1
    items.push({ dim, prefix: '', suffix: isLastAttr ? '' : '、' })
  })

  if (hasEdited) {
    items.push({ dim: 'edited', prefix: '', suffix: '' })
  }

  let lead = '收进'
  if (onlyEdited) lead = '只收'
  else if (startsWithPrep) lead = ''

  let tail = ''
  if (!hasEdited) {
    if (attrs.length) tail = !scene.length && attrs.length === 1 && hasSlot ? '拍的照片' : '照片'
    else if (hasAction) tail = '拍的照片'
    else if (hasDate) tail = '的照片'
  }

  return {
    lead,
    items,
    tail,
  }
}

/** 校验日期是否有非法区间（dateFrom > dateTo） */
export function isDateValid(f: PhotoFilter): boolean {
  if (f.dateFrom && f.dateTo && f.dateFrom > f.dateTo) return false
  if (f.dateRanges?.some((r) => r.from > r.to)) return false
  return true
}

/** 把“某个区间集合”切换成某一天选中/未选中 */
export function toggleDayInRanges(ranges: DateRange[], day: string, forceAdd?: boolean): DateRange[] {
  const expanded = new Set<string>()
  for (const r of ranges) {
    let cur = r.from
    while (cur <= r.to) {
      expanded.add(cur)
      cur = nextIsoDay(cur)
    }
  }
  const has = expanded.has(day)
  const add = forceAdd !== undefined ? forceAdd : !has
  if (add) expanded.add(day)
  else expanded.delete(day)
  const sorted = [...expanded].sort()
  if (!sorted.length) return []
  const out: DateRange[] = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === nextIsoDay(prev)) prev = sorted[i]
    else {
      out.push({ from: start, to: prev })
      start = prev = sorted[i]
    }
  }
  out.push({ from: start, to: prev })
  return out
}

export function setDaysInRanges(ranges: DateRange[], days: string[], add: boolean): DateRange[] {
  const expanded = new Set<string>()
  for (const r of ranges) {
    let cur = r.from
    while (cur <= r.to) {
      expanded.add(cur)
      cur = nextIsoDay(cur)
    }
  }
  for (const d of days) {
    if (add) expanded.add(d)
    else expanded.delete(d)
  }
  const sorted = [...expanded].sort()
  if (!sorted.length) return []
  const out: DateRange[] = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === nextIsoDay(prev)) prev = sorted[i]
    else {
      out.push({ from: start, to: prev })
      start = prev = sorted[i]
    }
  }
  out.push({ from: start, to: prev })
  return out
}

export function isDaySelected(ranges: DateRange[], day: string): boolean {
  for (const r of ranges) if (day >= r.from && day <= r.to) return true
  return false
}
