/**
 * 文件夹的三态选择：按图库分组，每个图库作为根行，支持任意深度的子文件夹树。
 * 联动与收拢规则复用 treeSelection.ts；这里只负责把 folders 数组和树互相转换。
 * - 「未归属图库」（root === null）是旧数据的归类节点，identity 为 null，不能保存为路径条件，但子项可以勾选。
 * - Windows 路径比较忽略大小写与反斜杠差异；POSIX 路径保留大小写。
 */
import type { CheckState } from './checkList'
import type { FolderNode, LibraryFolderTree, PhotoFilter } from './suggestionsApi'
import { buildSelectionTree, computeStates, markedFromStored, toggleStored, type SelectionTree, type TreeSpec } from './treeSelection'

function isWinPath(p: string): boolean {
  return /^[a-zA-Z]:(?:\/|$)/.test(p) || p.startsWith('//')
}

export function normalizeFolderPath(raw: string): string {
  const s = raw.trim().replace(/\\/g, '/')
  if (!s) return ''
  if (s.startsWith('//') && !s.startsWith('///')) {
    const rest = s.slice(2).replace(/\/+/g, '/').replace(/\/+$/, '')
    return rest ? `//${rest}` : ''
  }
  const collapsed = s.replace(/\/+/g, '/')
  if (collapsed === '/') return '/'
  if (/^[a-zA-Z]:\/?$/.test(collapsed)) return `${collapsed[0]}:/`
  return collapsed.replace(/\/+$/, '')
}

function compareKey(raw: string): string {
  const norm = normalizeFolderPath(raw)
  return isWinPath(norm) ? norm.toLowerCase() : norm
}

/** 文件夹显示名（取最后一段；根目录保留 `/` 或 `C:/`） */
export function folderDisplayName(raw: string): string {
  const norm = normalizeFolderPath(raw)
  if (!norm) return raw
  if (norm === '/' || /^[a-zA-Z]:\/$/.test(norm)) return norm
  const i = norm.lastIndexOf('/')
  return i >= 0 ? norm.slice(i + 1) : norm
}

export function buildFolderTree(libraries: LibraryFolderTree[]): SelectionTree {
  const toSpec = (node: FolderNode): TreeSpec => ({
    id: `d:${node.path}`,
    identity: node.path,
    label: node.name,
    count: node.count,
    hasOwnItems: node.directCount > 0 && node.children.length > 0,
    children: node.children.map(toSpec),
  })
  const specs: TreeSpec[] = libraries.map((lib) => ({
    id: lib.root ? `lib:${lib.root}` : 'lib:__none__',
    identity: lib.root ? lib.root : null,
    label: lib.name,
    count: lib.count,
    hasOwnItems: lib.directCount > 0 && lib.children.length > 0,
    children: lib.children.map(toSpec),
  }))
  return buildSelectionTree(specs)
}

/** 将已存的路径对齐到树节点的原始 identity（兼容 Windows 大小写/反斜杠差异） */
function alignStoredToTree(tree: SelectionTree, folders: string[] | undefined): string[] {
  if (!folders?.length) return []
  const byCmp = new Map<string, string>()
  for (const id of tree.twins.keys()) byCmp.set(compareKey(id), id)
  return folders.map((raw) => {
    const norm = normalizeFolderPath(raw)
    return byCmp.get(compareKey(norm)) ?? norm
  })
}

export function folderStates(tree: SelectionTree, folders: string[] | undefined): Map<string, CheckState> {
  return computeStates(tree, markedFromStored(tree, alignStoredToTree(tree, folders)))
}

export function toggleFolderNode(tree: SelectionTree, filter: PhotoFilter, key: string): PhotoFilter {
  const stored = alignStoredToTree(tree, filter.folders)
  const nextFolders = toggleStored(tree, stored, key)
  const next: PhotoFilter = { ...filter }
  if (nextFolders.length) next.folders = nextFolders
  else delete next.folders
  return next
}
