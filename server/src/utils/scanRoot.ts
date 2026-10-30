/**
 * 扫描根目录相关的路径工具。
 * 比较时忽略大小写与分隔符差异（\ 和 / 等价）。
 */

export function pathSegments(p: string | null | undefined): string[] {
  return (p || '').split(/[\\/]+/).filter(Boolean)
}

// ancestor 是否为 p 的祖先目录（含相等）
export function isAncestorPath(ancestor: string | null | undefined, p: string | null | undefined): boolean {
  const a = pathSegments(ancestor)
  const b = pathSegments(p)
  if (a.length === 0 || a.length > b.length) return false
  return a.every((s, i) => s.toLowerCase() === b[i].toLowerCase())
}

// 扫描根只往外扩：返回应写入的 scanRoot（与扫描顺序无关）
// - 未记录 / 新根包含旧根（或相等）/ 旧根与新根无包含关系 => 用新根
// - 旧根包含新根（新根在旧根之内）=> 保留旧根
export function pickOuterRoot(stored: string | null | undefined, incoming: string): string {
  if (!stored) return incoming
  if (isAncestorPath(incoming, stored)) return incoming
  if (isAncestorPath(stored, incoming)) return stored
  return incoming
}
