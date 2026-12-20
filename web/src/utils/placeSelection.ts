/**
 * 地点树的三态选择逻辑（纯函数，不依赖界面）。
 *
 * 树为 国家 → 城市 → 地名 三层；条件里仍分存 countries / cities / placeNames 三个数组，
 * 但这里把它们当成一棵树来算：
 *  - 勾上级 = 其下全部后代都算已勾；取消上级 = 后代全部取消。
 *  - 只勾了部分子项 → 上级为「半选」。
 *  - 在已勾的上级下取消某个子项 → 上级改存其余兄弟项。
 *  - 一个上级下的可选子项被逐个勾满 → 自动收拢成该上级。
 *  - 保存的永远是收拢后的最简集合（勾「中国」只存「中国」）。
 * 「未知国家」是服务端为没有国家信息的城市造的归类节点，不能作为条件保存，只做展示和联动。
 */
import type { CheckState } from './checkList'
import type { PhotoFilter, PlaceNode } from './suggestionsApi'

export type PlaceKind = 'countries' | 'cities' | 'placeNames'

export interface PlaceTreeNode {
  /** 树内唯一的路径键 */
  key: string
  kind: PlaceKind
  value: string
  count: number
  /** 是否能作为条件保存（「未知国家」归类节点不能） */
  storable: boolean
  children: PlaceTreeNode[]
  parent: PlaceTreeNode | null
}

export interface PlaceTree {
  roots: PlaceTreeNode[]
  byKey: Map<string, PlaceTreeNode>
  /** 同类型同名的节点（条件按名称匹配，所以它们同进退） */
  twins: Map<string, PlaceTreeNode[]>
}

export type PlaceSelection = Pick<PhotoFilter, PlaceKind>

const UNKNOWN_COUNTRY = '未知国家'
const twinKey = (kind: PlaceKind, value: string) => `${kind}\u0000${value}`

export function buildPlaceTree(countries: PlaceNode[]): PlaceTree {
  const byKey = new Map<string, PlaceTreeNode>()
  const twins = new Map<string, PlaceTreeNode[]>()
  const make = (kind: PlaceKind, value: string, count: number, parent: PlaceTreeNode | null, storable = true): PlaceTreeNode => {
    const node: PlaceTreeNode = { key: `${parent ? parent.key : ''}/${kind[0]}:${value}`, kind, value, count, storable, children: [], parent }
    byKey.set(node.key, node)
    if (storable) {
      const tk = twinKey(kind, value)
      const arr = twins.get(tk)
      if (arr) arr.push(node)
      else twins.set(tk, [node])
    }
    return node
  }
  const roots: PlaceTreeNode[] = []
  for (const co of countries) {
    const cNode = make('countries', co.name, co.count, null, co.name !== UNKNOWN_COUNTRY)
    for (const ci of co.cities ?? []) {
      const ciNode = make('cities', ci.name, ci.count, cNode)
      for (const pl of ci.places ?? []) ciNode.children.push(make('placeNames', pl.name, pl.count, ciNode))
      cNode.children.push(ciNode)
    }
    roots.push(cNode)
  }
  return { roots, byKey, twins }
}

/** 标记（或取消标记）一个节点及其全部后代与同名节点；取消时同时取消它们的所有上级 */
function setMark(tree: PlaceTree, node: PlaceTreeNode, on: boolean, marked: Set<string>, seen = new Set<string>()): void {
  if (seen.has(node.key)) return
  seen.add(node.key)
  if (on) marked.add(node.key)
  else {
    marked.delete(node.key)
    for (let p = node.parent; p; p = p.parent) marked.delete(p.key)
  }
  for (const c of node.children) setMark(tree, c, on, marked, seen)
  if (node.storable) {
    for (const t of tree.twins.get(twinKey(node.kind, node.value)) ?? []) {
      if (t !== node) setMark(tree, t, on, marked, seen)
    }
  }
}

/** 从已存条件推出「已勾」节点集合（上级被存 → 后代全勾；后代全勾 → 上级也算勾） */
export function markedFromFilter(tree: PlaceTree, sel: PlaceSelection): Set<string> {
  const marked = new Set<string>()
  const stored: Record<PlaceKind, Set<string>> = {
    countries: new Set(sel.countries ?? []),
    cities: new Set(sel.cities ?? []),
    placeNames: new Set(sel.placeNames ?? []),
  }
  for (const node of tree.byKey.values()) {
    if (node.storable && stored[node.kind].has(node.value)) setMark(tree, node, true, marked)
  }
  const up = (n: PlaceTreeNode) => {
    for (const c of n.children) up(c)
    if (n.children.length && !marked.has(n.key) && n.children.every((c) => marked.has(c.key))) marked.add(n.key)
  }
  for (const r of tree.roots) up(r)
  return marked
}

/** 每个节点的三态：已勾 / 半选 / 未勾 */
export function computeStates(tree: PlaceTree, marked: Set<string>): Map<string, CheckState> {
  const out = new Map<string, CheckState>()
  const walk = (n: PlaceTreeNode): CheckState => {
    let state: CheckState
    const childStates = n.children.map(walk)
    if (marked.has(n.key)) state = 'checked'
    else if (childStates.some((s) => s !== 'none')) state = 'mixed'
    else state = 'none'
    out.set(n.key, state)
    return state
  }
  for (const r of tree.roots) walk(r)
  return out
}

/** 只含「选得上」的子项：有照片的，或已经勾上的 */
const selectableChildren = (n: PlaceTreeNode, marked: Set<string>) => n.children.filter((c) => c.count > 0 || marked.has(c.key))

/** 把已勾集合收拢成最简条件：上级已勾就只存上级 */
export function collapseMarked(tree: PlaceTree, marked: Set<string>, sel: PlaceSelection): PlaceSelection {
  const out: Record<PlaceKind, string[]> = { countries: [], cities: [], placeNames: [] }
  const add = (kind: PlaceKind, value: string) => {
    if (!out[kind].includes(value)) out[kind].push(value)
  }
  const walk = (n: PlaceTreeNode) => {
    if (marked.has(n.key) && n.storable) {
      add(n.kind, n.value)
      return
    }
    for (const c of n.children) walk(c)
  }
  for (const r of tree.roots) walk(r)
  // 树里找不到的已存值（候选已变化）原样保留，不擅自丢
  for (const kind of ['countries', 'cities', 'placeNames'] as PlaceKind[]) {
    for (const v of sel[kind] ?? []) if (!tree.twins.has(twinKey(kind, v))) add(kind, v)
  }
  return { countries: out.countries, cities: out.cities, placeNames: out.placeNames }
}

/** 点击一个节点后的新条件（勾选 / 取消联动，并收拢为最简集合） */
export function toggleNode(tree: PlaceTree, sel: PlaceSelection, key: string): PlaceSelection {
  const node = tree.byKey.get(key)
  if (!node) return sel
  const marked = markedFromFilter(tree, sel)
  const turnOn = !marked.has(node.key)
  if (turnOn) {
    const seen = new Set<string>()
    setMark(tree, node, true, marked, seen)
    // 上级下可选子项全部已勾 → 上级也勾（随后收拢成上级）
    for (const k of [...seen]) {
      for (let p = tree.byKey.get(k)!.parent; p; p = p.parent) {
        const kids = selectableChildren(p, marked)
        if (kids.length && kids.every((c) => marked.has(c.key))) setMark(tree, p, true, marked)
        else break
      }
    }
  } else {
    setMark(tree, node, false, marked)
  }
  return collapseMarked(tree, marked, sel)
}

/** 把三类地点数组写回条件，空数组删掉该字段 */
export function applyPlaceSelection(filter: PhotoFilter, sel: PlaceSelection): PhotoFilter {
  const next: PhotoFilter = { ...filter }
  for (const kind of ['countries', 'cities', 'placeNames'] as PlaceKind[]) {
    if (sel[kind]?.length) next[kind] = sel[kind]
    else delete next[kind]
  }
  return next
}
