import type { PickGroup, PickItem } from '../composables/picks'
import type { Photo } from '../stores/photos'
import { folderDisplayName, normalizeFolderPath, parentFolder, pathCompareKey } from './folderPath'

export type PickLocation = PickItem & { folder: string; label: string }
export type ViewPhoto = Photo & { pick?: PickLocation }
// 同张照片可在两处存放，且两处格式不同。只用登记键区分浏览位置，照片接口仍用原 id。
export const viewKey = (p: ViewPhoto) => p.pick?.key ?? p.id

export interface PickNode {
  key: string
  label: string
  children: PickNode[]
  photos: (Photo & { pick: PickLocation })[]
  count: number
}

function ancestors(folder: string) {
  const paths: string[] = []
  for (let p: string | null = normalizeFolderPath(folder); p; p = parentFolder(p)) paths.unshift(p)
  return paths
}

function name(path: string) {
  if (path.startsWith('//') && !parentFolder(path)) return path
  return folderDisplayName(path).replace(/^([A-Z]:)\/$/, '$1')
}

function compact(names: string[]) {
  return (names.length > 3 ? [names[0], '…', names.at(-1)] : names).join(' › ')
}

function photoCount(photos: PickNode['photos']) {
  return new Set(photos.map(p => p.id)).size
}

const besideFolder = (name: string) => /^(?:MyPhotoMap_)?picked$/i.test(name)

export function pickTree(groups: PickGroup[], byId: ReadonlyMap<string, Photo>): PickNode {
  const root: PickNode = { key: '', label: '', children: [], photos: [], count: 0 }
  const nodes = new Map<string, PickNode>()
  const anchors = new Set<string>()
  const destinations = groups.flatMap(({ folder, items }) => {
    const photos = items.flatMap(item => {
      const photo = byId.get(item.id)
      return photo ? [{ ...photo, pick: { ...item, folder, label: '' } }] : []
    })
    return photos.length ? [{ paths: ancestors(folder), photos }] : []
  })

  // 按实际存放路径找最短可区分的后缀。末级 picked 用上一级作简称，仍保留真实节点和路径。
  const suffixes = new Map<string, number>()
  for (const { paths } of destinations) {
    let suffix = ''
    for (let i = paths.length - 1; i >= 0; i--) {
      suffix = name(paths[i]).toLowerCase() + '/' + suffix
      suffixes.set(suffix, (suffixes.get(suffix) ?? 0) + 1)
    }
  }
  for (const { paths, photos } of destinations) {
    const names = paths.map(name)
    const beside = names.length > 1 && besideFolder(names.at(-1)!)
    let first = names.length - 1
    let suffix = ''
    for (; first >= 0; first--) {
      suffix = names[first].toLowerCase() + '/' + suffix
      if (suffixes.get(suffix) === 1 && (!beside || first < names.length - 1)) break
    }
    const showPicked = beside && (suffixes.has(names[names.length - 2].toLowerCase() + '/') ||
      suffixes.has(names[names.length - 2].toLowerCase() + (names.at(-1)!.toLowerCase() === 'picked' ? '/myphotomap_picked/' : '/picked/')))
    const label = compact(names.slice(Math.max(0, first), beside ? -1 : undefined)) + (showPicked ? ' › ' + names.at(-1) : '')
    for (const p of photos) p.pick.label = label

    // 仅在完整的来源目录后缀吻合时识别当时的指定根，不能用当前偏好代替旧位置。
    const source = parentFolder(photos[0].storageKey ?? '')
    const target = pathCompareKey(paths.at(-1))
    if (source && destinations.length > 1) {
      const original = pathCompareKey(source)
      if (beside && pathCompareKey(paths.at(-2)) === original) {
        anchors.add(pathCompareKey(parentFolder(original)))
      } else if (/^[a-z]:\//.test(original) && target.startsWith(original.slice(0, 3))) {
        const relative = original.slice(2)
        if (relative !== '/' && target.endsWith(relative)) anchors.add(target.slice(0, -relative.length))
      }
    }

    let node = root
    for (const path of paths) {
      const key = pathCompareKey(path)
      let next = nodes.get(key)
      if (!next) {
        next = { key, label: name(path), children: [], photos: [], count: 0 }
        nodes.set(key, next)
        node.children.push(next)
      }
      node = next
    }
    node.photos = photos
  }
  // 先跳过全树共用的前缀。每条分支保留入口和最后一个有照片的目录，
  // 中间没有照片也没有分叉的镜像路径不占行。浏览键和打开位置仍用实际目录。
  const unary = (n: PickNode) => !n.photos.length && n.children.length === 1
  const besideLeaf = (n: PickNode) => unary(n) && besideFolder(n.children[0].label) && !!n.children[0].photos.length
  while (unary(root)) {
    const next = root.children[0]
    if (next.photos.length || anchors.has(next.key)) break
    root.children = next.children
  }
  function collect(node: PickNode) {
    node.children = node.children.map(child => {
      if (besideLeaf(child)) {
        const picked = child.children[0]
        picked.label = child.label
        child = picked
      } else if (!/^[a-z]:\/$/.test(child.key)) {
        while (unary(child)) {
          const next = child.children[0]
          if (next.photos.length || besideLeaf(next) || anchors.has(next.key)) break
          child.children = next.children
        }
      }
      collect(child)
      for (const photo of child.photos) node.photos.push(photo)
      return child
    })
    node.count = photoCount(node.photos)
  }
  collect(root)
  if (root.children.length === 1 && !root.children[0].children.length) root.children[0].label = root.photos[0].pick.label
  return root
}

// 看筛选前的实际存放处数，不把中间目录和同一目录中的多张照片算进去。
export function showFolderSearch(root: PickNode) {
  const folders = new Set<string>()
  for (const { pick } of root.photos) {
    folders.add(pick.folder)
    if (folders.size > 5) return true
  }
  return false
}

export function multipleLocations(root: PickNode) {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const { id } of root.photos) {
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  return repeated
}

// 筛选保留原目录的层级、简称和登记键，避免只剩一个搜索结果时改变含义。
export function filterPickTree(root: PickNode, query: string, ids?: ReadonlySet<string>) {
  const terms = query.trim().toLowerCase().replace(/\\/g, '/').split(/\s+/).filter(Boolean)
  if (!terms.length && !ids) return root
  const matches = new Set(root.photos.filter(({ id, pick }) => {
    if (ids && !ids.has(id)) return false
    const path = normalizeFolderPath(pick.folder).toLowerCase()
    return terms.every(term => path.includes(term))
  }))
  function filter(node: PickNode): PickNode {
    const photos = node.photos.filter(p => matches.has(p))
    const children = node.children.map(filter).filter(n => n.count)
    return { ...node, photos, children, count: photoCount(photos) }
  }
  return filter(root)
}

export function folderRows(root: PickNode, collapsed: ReadonlySet<string>) {
  const rows: { node: PickNode; depth: number; expanded: boolean }[] = []
  function visit(node: PickNode, depth: number) {
    const expanded = !collapsed.has(node.key)
    rows.push({ node, depth, expanded })
    if (expanded) for (const child of node.children) visit(child, depth + 1)
  }
  for (const child of root.children) visit(child, 0)
  return rows
}

export function pickTrail(root: PickNode, key: string): PickNode[] {
  const result = [root]
  let node: PickNode | undefined = root
  while (node && node.key !== key) {
    node = node.children.find(child => key === child.key || key.startsWith(child.key.replace(/\/$/, '') + '/'))
    if (node) result.push(node)
  }
  return node ? result : [root]
}
