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
