import { isWindowsPath, normalizeFolderPath, samePath } from './folderPath'

/**
 * 扫描根目录相关的路径工具。
 * 与 utils/folderPath.ts 同一规则：盘符路径和 UNC 不分大小写，POSIX 路径区分大小写，\ 与 / 等价。
 */

export function pathSegments(p: string | null | undefined): string[] {
  return (p || '').split(/[\\/]+/).filter(Boolean)
}

// ancestor 是否为 p 的祖先目录（含相等）
export function isAncestorPath(ancestor: string | null | undefined, p: string | null | undefined): boolean {
  if (!ancestor || !p) return false
  const na = normalizeFolderPath(ancestor)
  const np = normalizeFolderPath(p)
  if (!na || !np) return false
  // 只有两边同为 UNC 或同为非 UNC 时才可能存在祖先关系
  const aUnc = na.startsWith('//')
  const pUnc = np.startsWith('//')
  if (aUnc !== pUnc) return false
  const a = pathSegments(na)
  const b = pathSegments(np)
  if (a.length === 0 || a.length > b.length) return false
  const ci = isWindowsPath(na) || isWindowsPath(np)
  return a.every((s, i) => (ci ? s.toLowerCase() === b[i].toLowerCase() : s === b[i]))
}

// 扫描根只往外扩：返回应写入的 scanRoot（与扫描顺序无关）
// - 未记录 / 新根包含旧根（或相等）/ 旧根与新根无包含关系 => 用新根
// - 旧根包含新根（新根在旧根之内）=> 保留旧根
export function pickOuterRoot(stored: string | null | undefined, incoming: string): string {
  if (!stored) return incoming
  if (samePath(stored, incoming)) return stored
  if (isAncestorPath(incoming, stored)) return incoming
  if (isAncestorPath(stored, incoming)) return stored
  return incoming
}
