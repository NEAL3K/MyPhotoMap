import type { FocalBandKey, PhotoFilter } from './suggestionsApi'

export type FocalRange = { min?: number; max?: number }
export type FocalSelection = Pick<PhotoFilter, 'focalBands' | 'focalRanges' | 'focalMin' | 'focalMax'>

// 网址、草稿校验和相册内页计数都在本地完成。与后端 photoFilter.ts、filterDefs.ts 用相同样例比对。
export const MAX_FOCAL_RANGES = 500
export const MAX_FOCAL_MM = 10000
export const BAND_RANGES: Record<FocalBandKey, FocalRange> = {
  ultra: { min: 1, max: 23 },
  wide: { min: 24, max: 35 },
  standard: { min: 36, max: 70 },
  'mid-tele': { min: 71, max: 135 },
  tele: { min: 136 },
}
const starts = [200, 300, 400, 600]
export const SUPER_TELE: FocalRange[] = starts.map((min, i) =>
  i + 1 < starts.length ? { min, max: starts[i + 1] - 1 } : { min },
)

export function inFocalRange(mm: number, { min, max }: FocalRange): boolean {
  const rounded = Math.round(mm)
  return (min == null || rounded >= min) && (max == null || rounded <= max)
}

export function rangeLabel({ min, max }: FocalRange): string {
  if (min == null) return '≤' + max
  if (max == null) return '≥' + min
  return min === max ? String(min) : min + '–' + max
}

export function rangesOf(f: FocalSelection): FocalRange[] {
  if (f.focalBands?.length) return f.focalBands.map(k => BAND_RANGES[k])
  if (f.focalRanges) return f.focalRanges
  return f.focalMin != null || f.focalMax != null ? [{ min: f.focalMin, max: f.focalMax }] : []
}

export function selectionOf(ranges: FocalRange[]): FocalSelection {
  if (!ranges.length) return {}
  if (ranges.length > 1) return { focalRanges: ranges }
  const { min, max } = ranges[0]
  return { ...(min != null && { focalMin: min }), ...(max != null && { focalMax: max }) }
}

export type DraftRange = { min: string; max: string; band?: FocalBandKey; saved?: boolean }
export function draftRange({ min, max }: FocalRange, band?: FocalBandKey): DraftRange {
  return { min: String(min ?? ''), max: String(max ?? ''), band }
}

function parseMm(s: string) {
  const digits = s.trim().replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 65248))
  if (!digits) return undefined
  return /^\d+$/.test(digits) && +digits <= MAX_FOCAL_MM ? +digits : NaN
}

// 保存错误类型和参数，语言切换时由编辑器重新渲染，不改动输入内容。
export type FocalDraftResult = { selection: FocalSelection } | {
  index: number
  field: 'min' | 'max'
  error: '请输入 0 到 {0} 的整数' | '请填写焦距或移除这一段' | '最多添加 {0} 段'
  limit?: number
}

/** 空行不计，精确重复只留一行，保留交叠区间以便分别修改。 */
export function parseFocalDraft(rows: DraftRange[]): FocalDraftResult {
  const ranges: FocalRange[] = []
  const bands: FocalBandKey[] = []
  const seen = new Set<string>()
  for (const [index, row] of rows.entries()) {
    let min = parseMm(row.min)
    let max = parseMm(row.max)
    if (Number.isNaN(min) || Number.isNaN(max)) {
      return { index, field: Number.isNaN(min) ? 'min' : 'max', error: '请输入 0 到 {0} 的整数', limit: MAX_FOCAL_MM }
    }
    if (min == null && max == null) {
      // 新增的空行不生效。已应用的行需明确移除，避免编辑途中误清全部条件。
      if (row.saved) return { index, field: 'min', error: '请填写焦距或移除这一段' }
      continue
    }
    if (min != null && max != null && min > max) [min, max] = [max, min]
    const range = { ...(min != null && { min }), ...(max != null && { max }) }
    const key = rangeLabel(range)
    if (seen.has(key)) continue
    if (ranges.length === MAX_FOCAL_RANGES) return { index, field: 'min', error: '最多添加 {0} 段', limit: MAX_FOCAL_RANGES }
    seen.add(key)
    ranges.push(range)
    if (row.band && key === rangeLabel(BAND_RANGES[row.band])) bands.push(row.band)
  }
  return { selection: bands.length && bands.length === ranges.length ? { focalBands: bands } : selectionOf(ranges) }
}

export class InvalidFocalRangeError extends Error {
  constructor(message = '网址中的焦距范围无效') {
    super(message)
  }
}

export function parseRangeQuery(values: unknown[]): FocalSelection {
  const invalid = () => new InvalidFocalRangeError()
  if (!values.length || values.length > MAX_FOCAL_RANGES) throw invalid()
  const result = parseFocalDraft(values.map(value => {
    const parts = typeof value === 'string' && /^(\d*)\.\.(\d*)$/.exec(value)
    if (!parts || (!parts[1] && !parts[2])) throw invalid()
    return { min: parts[1], max: parts[2] }
  }))
  if ('error' in result) throw invalid()
  return result.selection
}
