import { ui, isEnglish, uiLabel } from '../composables/uiText'
/**
 * 0 张结果时的放宽建议计算（纯函数，无 Vue 依赖，便于直接单测）。
 * 按顺序只返回第一种成立的情况：
 *  1. 条件里有在整个图库都没有照片的值（如旧网址里已移除的文件夹）
 *  2. 去掉某一项就有（最多 3 个，按张数降序）
 *  3. 去掉任何一项都是 0，同时去掉两项才有（最多 2 组，按张数降序）
 *  4. 都不行
 */
import {
  DIM_LABELS,
  cleanFilter,
  formatDateChip,
  formatFocalChip,
  formatFolderChip,
  formatGearChip,
  formatNameChip,
  formatPathChip,
  formatOrientationChip,
  formatPlaceChip,
  formatSlotChip,
  formatTagChip,
  ratingLabel,
} from './filterSummary'
import type { AlbumFacetsResult, FacetDimKey, PhotoFilter, StaleFilterValue } from './suggestionsApi'
import { placeGroupLabel } from './placeSelection'

export type ZeroAdvice =
  | {
      kind: 'stale'
      staleValues: StaleFilterValue[]
      namesText: string
    }
  | {
      kind: 'one'
      items: { dim: FacetDimKey; label: string; count: number; value?: string }[]
    }
  | {
      kind: 'two'
      items: { dims: [FacetDimKey, FacetDimKey]; labels: [string, string]; count: number; values?: [string | undefined, string | undefined] }[]
    }
  | {
      kind: 'none'
    }

/** 按钮上显示的条件简称：优先取当前条件的值文案（与原型 chipText 一致） */
export function dimValueLabel(dim: FacetDimKey, filter: PhotoFilter, facets: AlbumFacetsResult | null, value?: string): string {
  switch (dim) {
    case 'folder': return formatFolderChip(filter)
    case 'date': return formatDateChip(filter)
    case 'place': return formatPlaceChip(filter, facets)
    case 'gear': return formatGearChip(filter, facets)
    case 'focal': return formatFocalChip(filter)
    case 'slot': return formatSlotChip(filter)
    case 'orientation': return formatOrientationChip(filter)
    case 'edited': return filter.edited === false ? ui('非成片') : filter.edited === true ? ui('成片') : ''
    case 'rating': return ratingLabel(filter.rating ?? 0)
    case 'tag': return formatTagChip(filter)
    case 'raw': return DIM_LABELS.raw
    case 'name': return formatNameChip(value ?? (filter.fileNames ?? []).join(isEnglish.value ? ', ' : '、'))
    case 'path': return formatPathChip(value ?? (filter.pathNames ?? []).join(isEnglish.value ? ', ' : '、'))
  }
}

// 只按接口字段翻译程序生成的值。城市、文件名和用户命名即使与界面术语相同也不查词表。
function staleLabel(item: StaleFilterValue) {
  const value = String(item.value)
  switch (item.field) {
    case 'placeGroupIds': return placeGroupLabel({ ...item, id: Number(item.value) })
    case 'dateRanges': {
      const [from, to = from] = value.split('..')
      return formatDateChip({ dateFrom: from, dateTo: to })
    }
    case 'dateFrom': return formatDateChip({ dateFrom: value })
    case 'dateTo': return formatDateChip({ dateTo: value })
    case 'fileNames': return formatNameChip(value)
    case 'pathNames': return formatPathChip(value)
    case 'cameraLenses': return item.subValue === '' ? value + ' · ' + ui('未记录镜头') : item.label
    case 'orientations':
    case 'timeSlots':
    case 'focalBands': return uiLabel(item.label)
    default: return item.label
  }
}

/** 计算 0 张时的唯一建议方案 */
export function computeZeroAdvice(filter: PhotoFilter, facets: AlbumFacetsResult | null): ZeroAdvice {
  if (!facets) return { kind: 'none' }

  const stale = facets.staleValues ?? []
  if (stale.length > 0) {
    const namesText = stale.map((s) => isEnglish.value ? `“${staleLabel(s)}”` : `「${s.label}」`).join(isEnglish.value ? ', ' : '、')
    return { kind: 'stale', staleValues: stale, namesText }
  }

  const singles = (facets.zeroHints ?? [])
    .filter((h) => h.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
  if (singles.length > 0) {
    return {
      kind: 'one',
      items: singles.map((h) => ({
        dim: h.dim,
        label: dimValueLabel(h.dim, filter, facets, h.value),
        count: h.count,
        value: h.value,
      })),
    }
  }

  const pairs = (facets.zeroPairHints ?? [])
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 2)
  if (pairs.length > 0) {
    return {
      kind: 'two',
      items: pairs.map((p) => ({
        dims: p.dims,
        labels: [
          dimValueLabel(p.dims[0], filter, facets, p.values?.[0]),
          dimValueLabel(p.dims[1], filter, facets, p.values?.[1]),
        ],
        count: p.count,
        values: p.values,
      })),
    }
  }

  return { kind: 'none' }
}

/** 从 PhotoFilter 中精确移除已失效的值（不误删同维度的其他有效值） */
export function removeStaleValues(filter: PhotoFilter, staleValues: StaleFilterValue[]): PhotoFilter {
  const next = cleanFilter(filter)
  for (const s of staleValues) {
    switch (s.field) {
      case 'folders':
        next.folders = next.folders?.filter((x) => x !== s.value)
        if (!next.folders?.length) delete next.folders
        break
      case 'countries':
        next.countries = next.countries?.filter((x) => x !== s.value)
        if (!next.countries?.length) delete next.countries
        break
      case 'cities':
        next.cities = next.cities?.filter((x) => x !== s.value)
        if (!next.cities?.length) delete next.cities
        break
      case 'placeNames':
        next.placeNames = next.placeNames?.filter((x) => x !== s.value)
        if (!next.placeNames?.length) delete next.placeNames
        break
      case 'placeGroupIds':
        next.placeGroupIds = next.placeGroupIds?.filter((x) => x !== s.value)
        if (!next.placeGroupIds?.length) delete next.placeGroupIds
        break
      case 'cameraBrands':
        next.cameraBrands = next.cameraBrands?.filter((x) => x !== s.value)
        if (!next.cameraBrands?.length) delete next.cameraBrands
        break
      case 'cameras':
        next.cameras = next.cameras?.filter((x) => x !== s.value)
        if (!next.cameras?.length) delete next.cameras
        break
      case 'lenses':
        next.lenses = next.lenses?.filter((x) => x !== s.value)
        if (!next.lenses?.length) delete next.lenses
        break
      case 'cameraLenses':
        if (next.cameraLenses) {
          next.cameraLenses = next.cameraLenses
            .map((cl) => {
              if (cl.camera !== s.value) return cl
              const updated = { ...cl }
              if (s.subValue === '') {
                delete updated.noLens
              } else {
                updated.lenses = updated.lenses?.filter((l) => l !== s.subValue)
                if (!updated.lenses?.length) delete updated.lenses
              }
              return updated
            })
            .filter((cl) => !!cl.lenses?.length || !!cl.noLens)
          if (!next.cameraLenses.length) delete next.cameraLenses
        }
        break
      case 'dateRanges': {
        const val = String(s.value)
        next.dateRanges = next.dateRanges?.filter((r) => {
          const key = r.from === r.to ? r.from : `${r.from}..${r.to}`
          return key !== val
        })
        if (!next.dateRanges?.length) delete next.dateRanges
        break
      }
      case 'hasRaw':
        delete next.hasRaw
        break
      case 'fileNames':
      case 'pathNames':
        next[s.field] = next[s.field]?.filter((x) => x !== s.value)
        if (!next[s.field]?.length) delete next[s.field]
        break
      case 'dateFrom':
        delete next.dateFrom
        break
      case 'dateTo':
        delete next.dateTo
        break
      case 'focalBands':
        next.focalBands = next.focalBands?.filter((x) => x !== s.value)
        if (!next.focalBands?.length) delete next.focalBands
        break
      case 'timeSlots':
        next.timeSlots = next.timeSlots?.filter((x) => x !== s.value)
        if (!next.timeSlots?.length) delete next.timeSlots
        break
      case 'orientations':
        next.orientations = next.orientations?.filter((x) => x !== s.value)
        if (!next.orientations?.length) delete next.orientations
        break
    }
  }
  return cleanFilter(next, { pruneRemovedGroups: true })
}
