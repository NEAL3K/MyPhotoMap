import { getDB } from '../db'
import { normalizeFolderPath, pathCompareKey, resolveCanonicalPath, samePath } from '../utils/folderPath'

/**
 * 图库根路径与数据库对齐工具（服务端唯一定义）。
 * - 入口扫描 / 重新指定新位置先经 `resolveCanonicalPath` 统一成硬盘真实大小写；
 * - 若库里已有 `samePath` 相同的图库根，沿用库里的写法，保证 SQL 精确比较能命中旧数据且无需迁移；
 * - 5 个 `*Backfill.ts` 共用 `resolveRootOpt`、`libraryScopeKey`、`libraryRootClause`，避免各处私有拷贝。
 */

/** 在数据库已有 scanRoot 中查找与 target 相同的图库根（按 samePath）；找不到返回 null */
export function findExistingLibraryRoot(target: string): string | null {
  const rows = getDB()
    .prepare("SELECT DISTINCT COALESCE(scanRoot,'') AS scanRoot FROM photos WHERE COALESCE(scanRoot,'') <> ''")
    .all() as { scanRoot: string }[]
  for (const r of rows) {
    if (samePath(r.scanRoot, target)) return r.scanRoot
  }
  return null
}

/** 扫描入口专用：先改写成硬盘真实大小写，若库里已有同一图库则沿用库里的写法 */
export function resolveScanRoot(raw: string): string {
  const canonical = resolveCanonicalPath(raw)
  if (!canonical) return ''
  return findExistingLibraryRoot(canonical) ?? canonical
}

/** 查询 / 维护 / 移除 / 重定位旧根专用：不要求目录在线（不做 readdir），按 samePath 对齐到库里已存写法 */
export function resolveExistingLibraryRoot(raw: string): string {
  const norm = normalizeFolderPath(raw)
  if (!norm) return raw
  return findExistingLibraryRoot(norm) ?? norm
}

/** 可选图库范围归一化：undefined 全部，null 未归属，字符串对齐到库里已存写法 */
export function resolveRootOpt(root?: string | null): string | null | undefined {
  if (root === undefined) return undefined
  if (root === null) return null
  return resolveExistingLibraryRoot(root)
}

/** 内存缓存 / Map 用的图库范围键 */
export function libraryScopeKey(root: string | null | undefined): string {
  if (root === undefined) return '__all__'
  if (root === null) return '__null__'
  return pathCompareKey(root)
}

/** 生成按图库过滤的 SQL 片段（保持精确比较，传入的 root 须已通过 resolveRootOpt 对齐） */
export function libraryRootClause(root: string | null | undefined, alias = 'p'): { sql: string; args: unknown[] } {
  if (root === undefined) return { sql: '1=1', args: [] }
  const col = alias ? `${alias}.scanRoot` : 'scanRoot'
  // 命中 ai_root_list，同时区分未归属与空字符串。
  return { sql: `COALESCE(${col},'') = ? AND ${col} IS ?`, args: [root ?? '', root] }
}
