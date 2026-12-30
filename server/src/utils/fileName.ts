import { isWindowsPath, normalizeFolderPath } from './folderPath'
import { normalizeKey } from './keys'

/**
 * 按文件名搜索的唯一匹配规则：只看路径的最后一段（含扩展名），不分大小写，按普通文字“包含”匹配
 * （% _ \ 等没有通配含义）。同时有 JPG 和 RAW 的照片，两个文件名任意一个符合就算。
 * 筛选、分面计数（经 db.ts 注册的 file_name_contains）和搜索建议的例子共用
 */
export function fileNameOf(storageKey: string | null | undefined): string {
  if (!storageKey) return ''
  return storageKey.slice(Math.max(storageKey.lastIndexOf('/'), storageKey.lastIndexOf('\\')) + 1)
}

/**
 * 一张照片里符合的那个文件名（先看 storageKey，再看同名 RAW 的 rawKey），都不符合返回 null。
 * lowerNeedle 必须已经转成小写
 */
export function matchedFileName(storageKey: string | null | undefined, rawKey: string | null | undefined, lowerNeedle: string): string | null {
  for (const key of [storageKey, rawKey]) {
    if (!key) continue
    const name = fileNameOf(key)
    if (name.toLowerCase().includes(lowerNeedle)) return name
  }
  return null
}

/** 图库的规范化路径，以及它自己的名字从第几个字符开始。直接把整个磁盘当图库时没有名字 */
type Root = { path: string; from: number }
const roots = new Map<string, Root>()
function rootOf(scanRoot: string): Root {
  let root = roots.get(scanRoot)
  if (!root) {
    const path = normalizeFolderPath(scanRoot)
    root = { path: path.endsWith('/') ? path : `${path}/`, from: path.endsWith('/') ? path.length : path.lastIndexOf('/') + 1 }
    roots.set(scanRoot, root)
  }
  return root
}

/**
 * 照片所在的各层文件夹：从图库自己的那一层算起，图库外面的上级路径不算。
 * 没有记录图库、或路径不在图库里的旧数据，只能确定直接所在的那一层
 */
function foldersOf(storageKey: string, scanRoot: string | null | undefined): string {
  const key = normalizeKey(storageKey)
  const end = key.lastIndexOf('/')
  if (end < 0) return ''
  if (scanRoot) {
    const { path, from } = rootOf(scanRoot)
    const start = key.slice(0, path.length)
    if (start === path || (isWindowsPath(path) && start.toLowerCase() === path.toLowerCase())) return key.slice(from, end)
  }
  return key.slice(key.lastIndexOf('/', end - 1) + 1, end)
}

/**
 * 按「文件名和文件夹」搜索的唯一匹配规则：文件名符合（同 matchedFileName），或者所在的某一层文件夹名字里有这几个字。
 * 几个字要在同一个名字里，所以含斜杠的不会符合。lowerNeedle 必须已经转成小写
 */
export function matchesNameOrFolder(
  storageKey: string | null | undefined, rawKey: string | null | undefined, scanRoot: string | null | undefined, lowerNeedle: string,
): boolean {
  if (matchedFileName(storageKey, rawKey, lowerNeedle) !== null) return true
  if (/[\\/]/.test(lowerNeedle)) return false
  return [storageKey, rawKey].some((key) => !!key && foldersOf(key, scanRoot).toLowerCase().includes(lowerNeedle))
}
