import { getDB } from '../db'
import { folderCompareKey, folderDisplayName, folderPrefixOf, normalizeFolderPath, parentDirOf } from '../utils/folderPath'

/**
 * 已扫描图库的文件夹树聚合服务（纯读数据库，不重扫硬盘）。
 * 性能策略：线性扫描时只按「叶子目录（照片父目录）」计数，O(N) 且仅做一次 lastIndexOf + Map 累加；
 * 扫描结束后再对叶子目录列表向上汇总至各自图库根，复杂度为 O(目录数 × 深度)。
 */

export type FolderNode = {
  path: string // 规范化绝对路径，可直接写入 PhotoFilter.folders
  name: string // 目录名（最后一段；根目录如 C:/ 或 /）
  count: number // 含子目录在内的照片总数
  directCount: number // 直接位于该目录下的照片数
  children: FolderNode[]
}

export type LibraryFolderTree = {
  root: string | null // 图库扫描根；旧数据未记录 scanRoot 时为 null
  name: string // 图库名
  count: number // 该图库的照片总数
  directCount: number // 直接位于图库根目录的照片数
  children: FolderNode[]
}

type LeafBucket = {
  rootKey: string // 归属图库键（无 scanRoot 或路径不在 scanRoot 下时为 NULL_ROOT_KEY）
  rootPath: string | null // 首个出现的规范化 scanRoot
  dirPath: string // 首个出现的规范化叶子目录路径
  count: number // 排除自身条件后的计数值
}

const NULL_ROOT_KEY = '\u0000__no_root__'

/** 轻量叶子目录累加器：供 getLibraryFolderTree 与 computeAlbumFacets 共用 */
export class FolderCountAccumulator {
  private readonly buckets = new Map<string, LeafBucket>()
  private readonly rootPaths = new Map<string, string>()

  /**
   * 登记一张照片所在的目录（全库存在性登记，保证 0 张目录也会出现在分面树里）并按 inc 增加计数。
   * inc = 0 用于仅登记结构。
   */
  add(scanRoot: string | null | undefined, storageKey: string | null | undefined, inc: number): void {
    const dir = parentDirOf(storageKey)
    if (!dir) return

    let rootKey = NULL_ROOT_KEY
    let rootPath: string | null = null
    if (scanRoot) {
      const nr = normalizeFolderPath(scanRoot)
      if (nr) {
        const { prefix, caseInsensitive } = folderPrefixOf(nr)
        const dirKey = caseInsensitive ? dir.toLowerCase() : dir
        const nrKey = caseInsensitive ? nr.toLowerCase() : nr
        if (dirKey === nrKey || dirKey.startsWith(prefix)) {
          rootKey = caseInsensitive ? nr.toLowerCase() : nr
          rootPath = this.rootPaths.get(rootKey) ?? nr
          if (!this.rootPaths.has(rootKey)) this.rootPaths.set(rootKey, rootPath)
        }
      }
    }

    const dirCmp = folderCompareKey(dir)
    const bucketKey = `${rootKey}\u0001${dirCmp}`
    let bucket = this.buckets.get(bucketKey)
    if (!bucket) {
      bucket = { rootKey, rootPath, dirPath: dir, count: 0 }
      this.buckets.set(bucketKey, bucket)
    }
    bucket.count += inc
  }

  /** 将叶子目录计数向上汇总成按图库分组的树 */
  build(): LibraryFolderTree[] {
    type MutableNode = {
      path: string
      name: string
      count: number
      directCount: number
      children: Map<string, MutableNode>
    }

    const libraries = new Map<string, { root: string | null; node: MutableNode }>()

    const ensureLib = (rootKey: string, rootPath: string | null): MutableNode => {
      let lib = libraries.get(rootKey)
      if (!lib) {
        const path = rootPath ?? ''
        const name = rootPath ? folderDisplayName(rootPath) : '未归属图库'
        lib = {
          root: rootPath,
          node: { path, name, count: 0, directCount: 0, children: new Map() },
        }
        libraries.set(rootKey, lib)
      }
      return lib.node
    }

    for (const b of this.buckets.values()) {
      const libNode = ensureLib(b.rootKey, b.rootPath)
      libNode.count += b.count

      if (b.rootPath === null) {
        // 无 scanRoot 或脏路径：叶子目录直接平铺在「未归属图库」下
        const key = folderCompareKey(b.dirPath)
        let child = libNode.children.get(key)
        if (!child) {
          child = {
            path: b.dirPath,
            name: b.dirPath,
            count: 0,
            directCount: 0,
            children: new Map(),
          }
          libNode.children.set(key, child)
        }
        child.count += b.count
        child.directCount += b.count
        continue
      }

      const rootNorm = b.rootPath
      const { prefix } = folderPrefixOf(rootNorm)
      const rootLen = rootNorm.endsWith('/') ? rootNorm.length : rootNorm.length + 1
      if (folderCompareKey(b.dirPath) === folderCompareKey(rootNorm) || b.dirPath.length < rootLen) {
        libNode.directCount += b.count
        continue
      }

      const rel = b.dirPath.slice(rootLen)
      if (!rel) {
        libNode.directCount += b.count
        continue
      }

      const parts = rel.split('/').filter(Boolean)
      let cur = libNode
      let curPath = prefix.endsWith('/') && rootNorm.endsWith('/') ? rootNorm.slice(0, -1) : rootNorm
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i]
        curPath = curPath ? `${curPath}/${seg}` : `/${seg}`
        const segKey = folderCompareKey(curPath)
        let child = cur.children.get(segKey)
        if (!child) {
          child = {
            path: curPath,
            name: seg,
            count: 0,
            directCount: 0,
            children: new Map(),
          }
          cur.children.set(segKey, child)
        }
        child.count += b.count
        if (i === parts.length - 1) child.directCount += b.count
        cur = child
      }
    }

    const toArray = (map: Map<string, MutableNode>): FolderNode[] =>
      [...map.values()]
        .map((n) => ({
          path: n.path,
          name: n.name,
          count: n.count,
          directCount: n.directCount,
          children: toArray(n.children),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))

    return [...libraries.values()]
      .map((l) => ({
        root: l.root,
        name: l.node.name,
        count: l.node.count,
        directCount: l.node.directCount,
        children: toArray(l.node.children),
      }))
      .sort((a, b) => {
        if (a.root === null) return 1
        if (b.root === null) return -1
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.root.toLowerCase().localeCompare(b.root.toLowerCase())
      })
  }
}

/** 只读接口：从数据库现有的 scanRoot / storageKey 聚合已扫描图库的文件夹树，不重扫硬盘 */
export function getLibraryFolderTree(): { libraries: LibraryFolderTree[] } {
  const acc = new FolderCountAccumulator()
  const rows = getDB()
    .prepare('SELECT scanRoot, storageKey FROM photos WHERE storageKey IS NOT NULL')
    .iterate() as IterableIterator<{ scanRoot: string | null; storageKey: string }>
  for (const r of rows) acc.add(r.scanRoot, r.storageKey, 1)
  return { libraries: acc.build() }
}
