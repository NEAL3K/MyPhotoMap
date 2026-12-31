import { ui, uiLabel, isEnglish } from '../composables/uiText'
import { FOCAL_BANDS, LIGHT_SLOTS, ORIENTATION_LABELS } from './albumFilter'
import { rangeLabel } from './focalRanges'
import { folderDisplayName } from './folderSelection'
import { placeGroupLabel } from './placeSelection'
import { normalizeLegacyGear } from './gearSelection'
import { tagKey, uniqueTags } from './photoTags'
import type { AlbumFacetsResult, DateRange, FacetDimKey, PhotoFilter } from './suggestionsApi'

/** 一句话条件块的维度（器材合成一个块，含相机与镜头两列） */
export type SentenceDim = 'folder' | 'date' | 'place' | 'gear' | 'focal' | 'slot' | 'orientation' | 'edited' | 'rating' | 'tag' | 'raw' | 'name' | 'path'

export const DIM_ORDER: SentenceDim[] = ['folder', 'date', 'place', 'gear', 'focal', 'slot', 'orientation', 'edited', 'rating', 'tag', 'raw', 'name', 'path']

export const DIM_LABELS: Record<SentenceDim, string> = {
  get folder() { return ui('文件夹') },
  get date() { return ui('日期') },
  get place() { return ui('地点') },
  get gear() { return ui('器材') },
  get focal() { return ui('焦段') },
  get slot() { return ui('时段') },
  get orientation() { return ui('构图') },
  get edited() { return ui('成片') },
  get rating() { return ui('星级') },
  get tag() { return ui('标签') },
  raw: 'RAW',
  get name() { return ui('文件名') },
  get path() { return ui('文件名和文件夹') },
}

export class InvalidPlaceScopeError extends Error {
  constructor() {
    super('网址中的地点组收录范围无效。请打开完整网址或清空条件。')
  }
}

// 在请求前拦住损坏的网址和表单。对应 server/src/services/photoFilter.ts 的 validateFilter。
// 表单取消勾选某个组时，才允许丢掉这个组原有的范围。
export function checkPlaceScopes(raw: unknown, groups: number[], prune = false): PhotoFilter['placeGroupScopes'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.keys(raw).length) throw new InvalidPlaceScopeError()
  const scopes: PhotoFilter['placeGroupScopes'] = {}
  for (const [key, scope] of Object.entries(raw)) {
    const group = Number(key)
    const include = Array.isArray(scope)
    const ids = include ? scope : scope && typeof scope === 'object' && Object.keys(scope).length === 1 && scope.exclude
    if (String(group) !== key || !Number.isInteger(group) || group <= 0 ||
        !Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim())) throw new InvalidPlaceScopeError()
    if (!groups.includes(group)) {
      if (prune) continue
      throw new InvalidPlaceScopeError()
    }
    const unique = [...new Set<string>(ids)]
    scopes[group] = include ? unique : { exclude: unique }
  }
  return Object.keys(scopes).length ? scopes : undefined
}

export function cleanFilter(f: PhotoFilter | null | undefined, options?: { pruneRemovedGroups: boolean }): PhotoFilter {
  if (!f) return {}
  const out: PhotoFilter = {}
  if (f.dateFrom) out.dateFrom = f.dateFrom
  if (f.dateTo) out.dateTo = f.dateTo
  if (f.dateRanges?.length) out.dateRanges = f.dateRanges.map((r) => ({ from: r.from, to: r.to }))
  if (f.countries?.length) out.countries = [...f.countries]
  if (f.cities?.length) out.cities = [...f.cities]
  if (f.placeNames?.length) out.placeNames = [...f.placeNames]
  if (f.placeGroupIds?.length) out.placeGroupIds = [...f.placeGroupIds]
  if (f.placeGroupScopes !== undefined) {
    const scopes = checkPlaceScopes(f.placeGroupScopes, out.placeGroupIds ?? [], options?.pruneRemovedGroups)
    if (scopes) out.placeGroupScopes = scopes
  }
  if (f.cameraBrands?.length) out.cameraBrands = [...f.cameraBrands]
  if (f.cameras?.length) out.cameras = [...f.cameras]
  if (f.cameraLenses?.length) {
    out.cameraLenses = f.cameraLenses.map((c) => ({
      camera: c.camera,
      ...(c.lenses?.length ? { lenses: [...c.lenses] } : {}),
      ...(c.noLens ? { noLens: true } : {}),
    }))
  }
  if (f.lenses?.length) out.lenses = [...f.lenses]
  if (f.focalBands?.length) out.focalBands = [...f.focalBands]
  else if (f.focalRanges?.length) out.focalRanges = f.focalRanges.map(r => ({ ...r }))
  else {
    if (f.focalMin != null) out.focalMin = f.focalMin
    if (f.focalMax != null) out.focalMax = f.focalMax
  }
  if (f.timeSlots?.length) out.timeSlots = [...f.timeSlots]
  if (f.orientations?.length) out.orientations = [...f.orientations]
  if (f.folders?.length) out.folders = [...f.folders]
  if (f.edited === true || f.edited === false) out.edited = f.edited
  if (f.rating != null) out.rating = f.rating
  if (f.tags?.length) out.tags = uniqueTags(f.tags)
  if (f.hasRaw) out.hasRaw = true
  if (f.fileNames?.length) out.fileNames = [...f.fileNames]
  if (f.pathNames?.length) out.pathNames = [...f.pathNames]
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
      if (k === 'focalRanges') return [k, c.focalRanges!.map(rangeLabel).sort()]
      if (k === 'tags') return [k, c.tags!.map(tagKey).sort()]
      if (k === 'dateRanges' && Array.isArray(v)) {
        return [k, [...(v as DateRange[])].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))]
      }
      if (k === 'cameraLenses' && Array.isArray(v)) {
        return [
          k,
          v
            .map((c) => ({
              camera: c.camera,
              ...(c.lenses?.length ? { lenses: [...c.lenses].sort((a, b) => a.localeCompare(b)) } : {}),
              ...(c.noLens ? { noLens: true } : {}),
            }))
            .sort((a, b) => a.camera.localeCompare(b.camera)),
        ]
      }
      if (Array.isArray(v)) return [k, [...v].sort((a, b) => String(a).localeCompare(String(b)))]
      return [k, v]
    })
  return JSON.stringify(norm)
}

export function hasDim(f: PhotoFilter, dim: SentenceDim): boolean {
  switch (dim) {
    case 'folder':
      return !!f.folders?.length
    case 'date':
      return !!(f.dateFrom || f.dateTo || f.dateRanges?.length)
    case 'place':
      return !!(f.countries?.length || f.cities?.length || f.placeNames?.length || f.placeGroupIds?.length)
    case 'gear':
      return !!(f.cameraBrands?.length || f.cameras?.length || f.cameraLenses?.length || f.lenses?.length)
    case 'focal':
      return !!(f.focalBands?.length || f.focalRanges?.length || f.focalMin != null || f.focalMax != null)
    case 'slot':
      return !!f.timeSlots?.length
    case 'orientation':
      return !!f.orientations?.length
    case 'edited':
      return f.edited === true
    case 'rating':
      return f.rating != null
    case 'tag':
      return !!f.tags?.length
    case 'raw':
      return !!f.hasRaw
    case 'name':
      return !!f.fileNames?.length
    case 'path':
      return !!f.pathNames?.length
  }
}

export function removeDim(f: PhotoFilter, dim: SentenceDim | FacetDimKey): PhotoFilter {
  const next = cleanFilter(f)
  if (dim === 'folder') {
    delete next.folders
  } else if (dim === 'date') {
    delete next.dateFrom
    delete next.dateTo
    delete next.dateRanges
  } else if (dim === 'place') {
    delete next.countries
    delete next.cities
    delete next.placeNames
    delete next.placeGroupIds
    delete next.placeGroupScopes
  } else if (dim === 'gear') {
    delete next.cameraBrands
    delete next.cameras
    delete next.cameraLenses
    delete next.lenses
  } else if (dim === 'focal') {
    delete next.focalBands
    delete next.focalRanges
    delete next.focalMin
    delete next.focalMax
  } else if (dim === 'slot') {
    delete next.timeSlots
  } else if (dim === 'orientation') {
    delete next.orientations
  } else if (dim === 'edited') {
    delete next.edited
  } else if (dim === 'rating') {
    delete next.rating
  } else if (dim === 'tag') {
    delete next.tags
  } else if (dim === 'raw') {
    delete next.hasRaw
  } else if (dim === 'name') {
    delete next.fileNames
  } else if (dim === 'path') {
    delete next.pathNames
  }
  return next
}

/** 去掉放宽建议里的一项：name、path 带 value 时只去掉那一个文字，其余按整个维度去掉 */
export function removeCondition(f: PhotoFilter, dim: SentenceDim | FacetDimKey, value?: string): PhotoFilter {
  if ((dim !== 'name' && dim !== 'path') || value === undefined) return removeDim(f, dim)
  const next = cleanFilter(f)
  const field = dim === 'name' ? 'fileNames' : 'pathNames'
  next[field] = next[field]?.filter((x) => x !== value)
  return cleanFilter(next)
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
  return showYear ? ui('{0} 年 {1} 月 {2} 日', y, m, d) : ui('{0} 月 {1} 日', m, d)
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 整月 / 整年（含跨月、跨年的完整整月）说成「2026 年」「2026 年 7 月」，不到整月的返回 null */
function fmtWholePeriod(r: DateRange): string | null {
  const [y1, m1, d1] = r.from.split('-').map(Number)
  const [y2, m2, d2] = r.to.split('-').map(Number)
  if (d1 !== 1 || d2 !== daysInMonth(y2, m2)) return null
  if (m1 === 1 && m2 === 12) return y1 === y2 ? ui('{0} 年', y1) : ui('{0}–{1} 年', y1, y2)
  if (y1 === y2) return m1 === m2 ? ui('{0} 年 {1} 月', y1, m1) : ui('{0} 年 {1}–{2} 月', y1, m1, m2)
  return ui('{0} 年 {1} 月–{2} 年 {3} 月', y1, m1, y2, m2)
}

function fmtRangeHuman(r: DateRange, showYear: boolean): string {
  if (r.from === r.to) return fmtDayShort(r.from, showYear)
  const whole = fmtWholePeriod(r)
  if (whole) return whole
  const [y1, m1, d1] = r.from.split('-').map(Number)
  const [y2, m2, d2] = r.to.split('-').map(Number)
  if (y1 === y2 && m1 === m2) {
    return showYear ? ui('{0} 年 {1} 月 {2}–{3} 日', y1, m1, d1, d2) : ui('{0} 月 {1}–{2} 日', m1, d1, d2)
  }
  if (y1 === y2) {
    return showYear ? ui('{0} 年 {1} 月 {2} 日–{3} 月 {4} 日', y1, m1, d1, m2, d2) : ui('{0} 月 {1} 日–{2} 月 {3} 日', m1, d1, m2, d2)
  }
  return ui('{0} 年 {1} 月 {2} 日–{3} 年 {4} 月 {5} 日', y1, m1, d1, y2, m2, d2)
}

export function formatDateChip(f: PhotoFilter): string {
  if (f.dateRanges?.length) {
    const merged = mergeDateRanges(f.dateRanges)
    const thisYear = String(new Date().getFullYear())
    const needYear = merged.some((r) => r.from.slice(0, 4) !== thisYear || r.to.slice(0, 4) !== thisYear)
    const totalDays = merged.reduce((s, r) => s + countRangeDays(r), 0)
    if (merged.length <= 2) return merged.map((r) => fmtRangeHuman(r, needYear)).join(isEnglish.value ? ', ' : '、')
    return ui('{0} 等 {1} 天', fmtRangeHuman(merged[0], needYear), totalDays)
  }
  if (f.dateFrom && f.dateTo) {
    const thisYear = String(new Date().getFullYear())
    const needYear = f.dateFrom.slice(0, 4) !== thisYear || f.dateTo.slice(0, 4) !== thisYear
    return fmtRangeHuman({ from: f.dateFrom, to: f.dateTo }, needYear)
  }
  if (f.dateFrom) return ui('{0} 起', fmtDayShort(f.dateFrom, true))
  if (f.dateTo) return ui('{0} 前', fmtDayShort(f.dateTo, true))
  return ui('选择日期')
}

export function formatPlaceChip(f: PhotoFilter, facets: AlbumFacetsResult | null, suggestedHint?: string): string {
  const names: string[] = []
  if (f.countries?.length) names.push(...f.countries)
  if (f.cities?.length) names.push(...f.cities)
  if (f.placeNames?.length) names.push(...f.placeNames)
  if (f.placeGroupIds?.length) {
    const gMap = new Map((facets?.placeGroups ?? []).map((g) => [g.id, placeGroupLabel(g)]))
    // 同名地点组（同一场馆分在不同时段）在句子里只说一次
    const gLabels = [...new Set(f.placeGroupIds.map((id) => gMap.get(id)).filter((x): x is string => !!x))]
    if (gLabels.length) names.push(...gLabels)
    else if (suggestedHint) return suggestedHint
    else names.push(ui('{0} 处地点', f.placeGroupIds.length))
  }
  if (!names.length) return ui('选择地点')
  if (names.length <= 2) return names.join(isEnglish.value ? ', ' : '、')
  return ui('{0} 等 {1} 处', names.slice(0, 2).join(isEnglish.value ? ', ' : '、'), names.length)
}

export function formatGearChip(f: PhotoFilter, facets: AlbumFacetsResult | null): string {
  // 旧的 cameras + lenses（并且）先换算成「相机配镜头」的写法再显示
  const g = normalizeLegacyGear(f, facets?.gear ?? null)
  const camName = new Map<string, string>()
  const lensLabel = new Map<string, string>()
  for (const b of facets?.gear ?? []) {
    for (const c of b.cameras) {
      if (!camName.has(c.value)) camName.set(c.value, c.name)
      for (const l of c.lenses) if (!l.none && !lensLabel.has(l.value)) lensLabel.set(l.value, l.label)
    }
  }
  const names: string[] = [
    ...(g.cameraBrands ?? []),
    ...(g.cameras ?? []).map((v) => camName.get(v) ?? v),
    ...(g.cameraLenses ?? []).map((c) => {
      const lenses = [...(c.lenses ?? []).map((v) => lensLabel.get(v) ?? v), ...(c.noLens ? [ui('未记录镜头')] : [])]
      const cam = camName.get(c.camera) ?? c.camera
      return lenses.length === 1 ? `${cam} · ${lenses[0]}` : ui('{0} · {1} 支镜头', cam, lenses.length)
    }),
    ...(g.lenses ?? []).map((v) => lensLabel.get(v) ?? v),
  ]
  if (!names.length) return ui('选择器材')
  if (names.length <= 2) return names.join(isEnglish.value ? ', ' : '、')
  return ui('{0} 等 {1} 项', names[0], names.length)
}

export function formatFocalChip(f: PhotoFilter): string {
  if (f.focalRanges?.length) return f.focalRanges.map(rangeLabel).join(isEnglish.value ? ', ' : '、') + 'mm'
  if (f.focalBands?.length) {
    const map = new Map(FOCAL_BANDS.map((b) => [b.key, uiLabel(b.label)]))
    return f.focalBands.map((k) => map.get(k) ?? k).join(isEnglish.value ? ', ' : '、')
  }
  if (f.focalMin != null && f.focalMax != null) return rangeLabel({ min: f.focalMin, max: f.focalMax }) + 'mm'
  if (f.focalMin != null) return `≥${f.focalMin}mm`
  if (f.focalMax != null) return `≤${f.focalMax}mm`
  return ui('选择焦段')
}

export function formatSlotChip(f: PhotoFilter): string {
  if (!f.timeSlots?.length) return ui('选择时段')
  const map = new Map(LIGHT_SLOTS.map((s) => [s.key, uiLabel(s.label)]))
  return f.timeSlots.map((k) => map.get(k) ?? k).join(isEnglish.value ? ', ' : '、')
}

export function formatOrientationChip(f: PhotoFilter): string {
  if (!f.orientations?.length) return ui('选择构图')
  return f.orientations.map((k) => ORIENTATION_LABELS[k] ?? k).join(isEnglish.value ? ', ' : '、')
}

/** 星级条件的说法，0 是没打星 */
export const ratingLabel = (n: number): string => n === 0 ? ui('没打星') : n === 5 ? ui('{0} 星', n) : ui('{0} 星及以上', n)

/** 标签条件的说法，写明是标签，免得和场景与物品分不清 */
export const formatTagChip = (f: PhotoFilter): string => ui('标签：{0}', (f.tags ?? []).join(isEnglish.value ? ', ' : '、'))

/** 一个文件名条件的说法；条件块、0 张建议等共用 */
export function formatNameChip(name: string): string {
  return ui('文件名含 {0}', name)
}

export function formatPathChip(name: string): string {
  return ui('文件名或文件夹含 {0}', name)
}

/** 按文字包含来找的条件，一个文字一项 */
export function nameConditions(f: PhotoFilter): { key: string; dim: 'name' | 'path'; label: string; value: string }[] {
  return [
    ...(f.fileNames ?? []).map((value) => ({ key: `name:${value}`, dim: 'name' as const, label: formatNameChip(value), value })),
    ...(f.pathNames ?? []).map((value) => ({ key: `path:${value}`, dim: 'path' as const, label: formatPathChip(value), value })),
  ]
}

export function formatFolderChip(f: PhotoFilter): string {
  const list = f.folders ?? []
  if (!list.length) return ui('选择文件夹')
  const names = list.map(folderDisplayName)
  if (names.length <= 2) return names.join(isEnglish.value ? ', ' : '、')
  return ui('{0} 等 {1} 个', names.slice(0, 2).join(isEnglish.value ? ', ' : '、'), names.length)
}

/**
 * 一句话的固定版式：每个条件在句子里有固定的位置，空位用占位块占着，填上值后值就留在原位，
 * 其余成分的顺序不因填了哪一个而改变。每个条件块前面的连接词跟它同组换行，句尾「照片」跟最后一个块。
 *
 *   从 [文件夹] 收进 [日期] 在 [地点] 用 [器材] 拍的 [焦段] [时段] [构图] [标签] [成片] 照片
 */
export const SENTENCE_SLOTS: { dim: SentenceDim; before: string }[] = [
  { dim: 'folder', before: '从' },
  { dim: 'date', before: '收进' },
  { dim: 'place', before: '在' },
  { dim: 'gear', before: '用' },
  { dim: 'focal', before: '拍的' },
  { dim: 'slot', before: '' },
  { dim: 'orientation', before: '' },
  { dim: 'tag', before: '' },
  { dim: 'edited', before: '' },
]

export const SENTENCE_TAIL = '照片'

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
