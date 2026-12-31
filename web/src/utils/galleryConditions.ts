import { ui } from '../composables/uiText'
import {
  DIM_ORDER, formatDateChip, formatFocalChip, formatFolderChip, formatGearChip,
  formatOrientationChip, formatPlaceChip, formatSlotChip, hasDim, formatTagChip, nameConditions, ratingLabel, type SentenceDim,
} from './filterSummary'
import type { AlbumFacetsResult, PhotoFilter } from './suggestionsApi'

/** 某一项条件选了什么，没设则为空 */
export function conditionText(f: PhotoFilter, dim: SentenceDim, facets: AlbumFacetsResult | null): string {
  // hasDim 只认「只看成片」，画廊里还能只看非成片
  if (dim === 'edited') return f.edited === true ? ui('只看成片') : f.edited === false ? ui('只看非成片') : ''
  if (!hasDim(f, dim)) return ''
  switch (dim) {
    case 'folder': return formatFolderChip(f)
    case 'date': return formatDateChip(f)
    case 'place': return formatPlaceChip(f, facets)
    case 'gear': return formatGearChip(f, facets)
    case 'focal': return formatFocalChip(f)
    case 'slot': return formatSlotChip(f)
    case 'orientation': return formatOrientationChip(f)
    case 'rating': return ratingLabel(f.rating!)
    case 'tag': return formatTagChip(f)
    case 'raw': return ui('有 RAW')
    case 'name':
    case 'path': return nameConditions(f).filter(c => c.dim === dim).map(c => c.label).join('、')
  }
}

/** value 仅 name、path：几个文字各是一个标签 */
export type Condition = { key: string; dim: SentenceDim; label: string; value?: string }

/** 画廊当前的筛选条件，一项一个标签。筛选图标上的数字也按它算 */
export function filterConditions(f: PhotoFilter, facets: AlbumFacetsResult | null): Condition[] {
  return DIM_ORDER.flatMap((dim): Condition[] => {
    if (dim === 'name' || dim === 'path') return nameConditions(f).filter(c => c.dim === dim)
    const label = conditionText(f, dim, facets)
    return label ? [{ key: dim, dim, label }] : []
  })
}
