/**
 * 分级多选的三态选择引擎（纯函数，不依赖界面）。地点（国家 → 城市 → 地名）与器材（品牌 → 相机 → 镜头）共用。
 *
 *  - 勾上级 = 其下全部后代都算已勾；取消上级 = 后代全部取消。
 *  - 只勾了部分子项 → 上级「半选」。
 *  - 在已勾的上级下取消某个子项 → 上级改存其余兄弟项。
 *  - 一个上级下的可选子项被逐个勾满 → 自动收拢成该上级。
 *  - 保存的永远是收拢后的最简集合（勾「中国」只存「中国」）。
 *
 * 节点用 identity 标识「条件里存的是什么」：同 identity 的节点（如不同城市下的同名地名）同进退；
 * identity 为 null 的节点（如「未知国家」归类）不能作为条件保存，只做展示和联动。
 * 具体怎么把 identity 读写到筛选条件里，由 placeSelection.ts / gearSelection.ts 负责。
 */
import type { CheckState } from './checkList'

export interface TreeNode {
  /** 树内唯一的路径键 */
  key: string
  /** 条件里存的标识；null 表示不能保存 */
  identity: string | null
  label: string
  count: number
  /** 为 true 时表示节点本身还直接挂有不属于任何 children 的条目（如文件夹直属照片）：只勾满子项不会自动收拢成该上级 */
  hasOwnItems?: boolean
  children: TreeNode[]
  parent: TreeNode | null
}

export interface SelectionTree {
  roots: TreeNode[]
  byKey: Map<string, TreeNode>
  /** identity 相同的节点 */
  twins: Map<string, TreeNode[]>
}

/** 用 { identity, label, count, children } 的嵌套描述建树；key 由路径生成 */
export interface TreeSpec {
  id: string
  identity: string | null
  label: string
  count: number
  hasOwnItems?: boolean
  children?: TreeSpec[]
}

export function buildSelectionTree(specs: TreeSpec[]): SelectionTree {
  const byKey = new Map<string, TreeNode>()
  const twins = new Map<string, TreeNode[]>()
  const make = (spec: TreeSpec, parent: TreeNode | null): TreeNode => {
    const node: TreeNode = {
      key: `${parent ? parent.key : ''}/${spec.id}`,
      identity: spec.identity,
      label: spec.label,
      count: spec.count,
      ...(spec.hasOwnItems ? { hasOwnItems: true } : {}),
      children: [],
      parent,
    }
    byKey.set(node.key, node)
    if (spec.identity != null) {
      const arr = twins.get(spec.identity)
      if (arr) arr.push(node)
      else twins.set(spec.identity, [node])
    }
    for (const c of spec.children ?? []) node.children.push(make(c, node))
    return node
  }
  return { roots: specs.map((s) => make(s, null)), byKey, twins }
}

/** 标记（或取消标记）一个节点及其全部后代与同 identity 节点；取消时同时取消它们的所有上级 */
function setMark(tree: SelectionTree, node: TreeNode, on: boolean, marked: Set<string>, seen = new Set<string>()): void {
  if (seen.has(node.key)) return
  seen.add(node.key)
  if (on) marked.add(node.key)
  else {
    marked.delete(node.key)
    for (let p = node.parent; p; p = p.parent) marked.delete(p.key)
  }
  for (const c of node.children) setMark(tree, c, on, marked, seen)
  if (node.identity != null) {
    for (const t of tree.twins.get(node.identity) ?? []) if (t !== node) setMark(tree, t, on, marked, seen)
  }
}

/** 从已存的 identity 集合推出「已勾」节点集合（上级被存 → 后代全勾；后代全勾 → 上级也算勾） */
export function markedFromStored(tree: SelectionTree, stored: Iterable<string>): Set<string> {
  const marked = new Set<string>()
  const storedSet = new Set(stored)
  for (const node of tree.byKey.values()) {
    if (node.identity != null && storedSet.has(node.identity)) setMark(tree, node, true, marked)
  }
  const up = (n: TreeNode) => {
    for (const c of n.children) up(c)
    if (n.children.length && !n.hasOwnItems && !marked.has(n.key) && n.children.every((c) => marked.has(c.key))) marked.add(n.key)
  }
  for (const r of tree.roots) up(r)
  return marked
}

/** 每个节点的三态：已勾 / 半选 / 未勾 */
export function computeStates(tree: SelectionTree, marked: Set<string>): Map<string, CheckState> {
  const out = new Map<string, CheckState>()
  const walk = (n: TreeNode): CheckState => {
    const childStates = n.children.map(walk)
    const state: CheckState = marked.has(n.key) ? 'checked' : childStates.some((s) => s !== 'none') ? 'mixed' : 'none'
    out.set(n.key, state)
    return state
  }
  for (const r of tree.roots) walk(r)
  return out
}

/** 只含「选得上」的子项：有照片的，或已经勾上的 */
const selectableChildren = (n: TreeNode, marked: Set<string>) => n.children.filter((c) => c.count > 0 || marked.has(c.key))

/** 把已勾集合收拢成最简 identity 列表（树顺序）：上级已勾就只存上级；树里找不到的已存值原样保留 */
export function collapseMarked(tree: SelectionTree, marked: Set<string>, stored: Iterable<string>): string[] {
  const out: string[] = []
  const walk = (n: TreeNode) => {
    if (marked.has(n.key) && n.identity != null) {
      if (!out.includes(n.identity)) out.push(n.identity)
      return
    }
    for (const c of n.children) walk(c)
  }
  for (const r of tree.roots) walk(r)
  for (const id of stored) if (!tree.twins.has(id) && !out.includes(id)) out.push(id)
  return out
}

/** 点击一个节点的复选框后的新 identity 列表（勾选 / 取消联动，并收拢为最简集合） */
export function toggleStored(tree: SelectionTree, stored: string[], key: string): string[] {
  const node = tree.byKey.get(key)
  if (!node) return stored
  const marked = markedFromStored(tree, stored)
  if (!marked.has(node.key)) {
    const seen = new Set<string>()
    setMark(tree, node, true, marked, seen)
    // 上级下可选子项全部已勾 → 上级也勾（随后收拢成上级）；若上级本身还有直属条目（hasOwnItems）则不自动收拢
    for (const k of [...seen]) {
      for (let p = tree.byKey.get(k)!.parent; p; p = p.parent) {
        if (p.hasOwnItems) break
        const kids = selectableChildren(p, marked)
        if (kids.length && kids.every((c) => marked.has(c.key))) setMark(tree, p, true, marked)
        else break
      }
    }
  } else {
    setMark(tree, node, false, marked)
  }
  return collapseMarked(tree, marked, stored)
}
