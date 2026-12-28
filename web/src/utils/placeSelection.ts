import { ui } from '../composables/uiText'
/**
 * 地点的三态选择：树为 国家 → 城市 → 地名 三层，条件里仍分存 countries / cities / placeNames 三个数组。
 * 联动与收拢规则见 treeSelection.ts；这里只负责把筛选条件和树互相转换。
 * 「未知国家」「未知城市」是服务端为没有国家、城市信息的照片造的归类节点（只写了名字的照片两样都没有），
 * 不能作为条件保存，只做展示和联动。
 */
import type { CheckState } from './checkList'
import type { PhotoFilter, PlaceGroupFacet, PlaceNode } from './suggestionsApi'
import { buildSelectionTree, collapseMarked, computeStates, markedFromStored, toggleStored, type SelectionTree, type TreeSpec } from './treeSelection'

export type PlaceKind = 'countries' | 'cities' | 'placeNames'
export type PlaceSelection = Pick<PhotoFilter, PlaceKind>

const KINDS: PlaceKind[] = ['countries', 'cities', 'placeNames']
export const UNKNOWN_COUNTRY = '未知国家'
export const UNKNOWN_CITY = '未知城市'

// 旧接口没有标记时保留原文，真实地名也可能恰好叫「地点组 #2」。
export function placeGroupLabel(group: Pick<PlaceGroupFacet, 'id' | 'label' | 'unnamed'>) {
  return group.unnamed ? ui('地点组 #{0}', group.id) : group.label
}

const SEP = '\u0000'
const identity = (kind: PlaceKind, value: string) => `${kind}${SEP}${value}`

export function buildPlaceTree(countries: PlaceNode[]): SelectionTree {
  const specs: TreeSpec[] = countries.map((co) => ({
    id: `c:${co.name}`,
    identity: co.name === UNKNOWN_COUNTRY ? null : identity('countries', co.name),
    label: co.name === UNKNOWN_COUNTRY ? ui('未知国家') : co.name,
    count: co.count,
    children: (co.cities ?? []).map((ci) => ({
      id: `ci:${ci.name}`,
      identity: ci.name === UNKNOWN_CITY ? null : identity('cities', ci.name),
      label: ci.name === UNKNOWN_CITY ? ui('未知城市') : ci.name,
      count: ci.count,
      children: (ci.places ?? []).map((pl) => ({ id: `p:${pl.name}`, identity: identity('placeNames', pl.name), label: pl.name, count: pl.count })),
    })),
  }))
  return buildSelectionTree(specs)
}

function toIds(sel: PlaceSelection): string[] {
  return KINDS.flatMap((k) => (sel[k] ?? []).map((v) => identity(k, v)))
}

function fromIds(ids: string[]): PlaceSelection {
  const out: Record<PlaceKind, string[]> = { countries: [], cities: [], placeNames: [] }
  for (const id of ids) {
    const i = id.indexOf(SEP)
    out[id.slice(0, i) as PlaceKind].push(id.slice(i + 1))
  }
  return out
}

/** 每个节点的三态：已勾 / 半选 / 未勾 */
export function placeStates(tree: SelectionTree, sel: PlaceSelection): Map<string, CheckState> {
  return computeStates(tree, markedFromStored(tree, toIds(sel)))
}

/** 点击一个节点的复选框后的新地点条件（联动并收拢为最简集合） */
export function togglePlaceNode(tree: SelectionTree, sel: PlaceSelection, key: string): PlaceSelection {
  return fromIds(toggleStored(tree, toIds(sel), key))
}

/** 仅供测试：把已勾集合直接收拢 */
export const collapsePlace = (tree: SelectionTree, sel: PlaceSelection): PlaceSelection =>
  fromIds(collapseMarked(tree, markedFromStored(tree, toIds(sel)), toIds(sel)))

/** 把三类地点数组写回条件，空数组删掉该字段 */
export function applyPlaceSelection(filter: PhotoFilter, sel: PlaceSelection): PhotoFilter {
  const next: PhotoFilter = { ...filter }
  for (const kind of KINDS) {
    if (sel[kind]?.length) next[kind] = sel[kind]
    else delete next[kind]
  }
  return next
}
