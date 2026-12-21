import { normalizeKey } from './keys'

/**
 * 文件夹路径规范化与目录边界匹配工具（服务端唯一定义）。
 * - 统一把反斜杠 `\` 转为正斜杠 `/`；
 * - Windows 盘符路径（如 `C:/...`）和 UNC 路径（`//server/share/...`）比较时忽略大小写，
 *   POSIX 绝对路径（如 `/Users/...`）保留大小写区分；
 * - 去掉非根目录末尾多余的斜杠，按目录边界做前缀匹配，避免 `2025京都` 误匹配 `2025京都之旅`。
 */

/** 是否为 Windows 路径（盘符或 UNC 路径） */
export function isWindowsPath(p: string): boolean {
  return /^[a-zA-Z]:(?:\/|$)/.test(p) || p.startsWith('//')
}

/** 规范化文件夹路径：统一分隔符、折叠多余斜杠、去掉非根目录尾斜杠；无有效内容返回空串 */
export function normalizeFolderPath(raw: string): string {
  const s = raw.trim().replace(/\\/g, '/')
  if (!s) return ''

  // UNC 路径保留开头双斜杠
  if (s.startsWith('//') && !s.startsWith('///')) {
    const rest = s.slice(2).replace(/\/+/g, '/').replace(/\/+$/, '')
    return rest ? `//${rest}` : ''
  }

  const collapsed = s.replace(/\/+/g, '/')
  if (collapsed === '/') return '/'
  if (/^[a-zA-Z]:\/?$/.test(collapsed)) return `${collapsed[0]}:/`
  return collapsed.replace(/\/+$/, '')
}

/** 用于去重和建映射的规范键：Windows 路径转小写，POSIX 路径保留大小写 */
export function folderCompareKey(rawOrNorm: string): string {
  const norm = normalizeFolderPath(rawOrNorm)
  return isWindowsPath(norm) ? norm.toLowerCase() : norm
}

/** 生成传给 SQLite in_folder_prefix 的匹配前缀（末尾带 `/`） */
export function folderPrefixOf(raw: string): { prefix: string; caseInsensitive: boolean } {
  const norm = normalizeFolderPath(raw)
  const caseInsensitive = isWindowsPath(norm)
  const base = caseInsensitive ? norm.toLowerCase() : norm
  return { prefix: base.endsWith('/') ? base : `${base}/`, caseInsensitive }
}

/** 判断规范化后的照片路径是否落在指定前缀内（含子目录，按目录边界） */
export function matchesFolderPrefix(storageKey: string | null | undefined, prefix: string, caseInsensitive: boolean): boolean {
  if (!storageKey || !prefix) return false
  const normKey = normalizeKey(storageKey)
  const k = caseInsensitive ? normKey.toLowerCase() : normKey
  return k.startsWith(prefix) && k.length > prefix.length
}

/** 判断照片 storageKey 是否位于 folder 目录或其子目录下 */
export function isPhotoInFolder(storageKey: string | null | undefined, folder: string): boolean {
  if (!storageKey) return false
  const { prefix, caseInsensitive } = folderPrefixOf(folder)
  return matchesFolderPrefix(storageKey, prefix, caseInsensitive)
}

/** 取照片所在父目录路径（已规范化）；无法解析时返回 null */
export function parentDirOf(storageKey: string | null | undefined): string | null {
  if (!storageKey) return null
  const norm = normalizeKey(storageKey)
  const i = norm.lastIndexOf('/')
  if (i < 0) return null
  if (i === 0) return '/'
  const dir = norm.slice(0, i)
  return /^[a-zA-Z]:$/.test(dir) ? `${dir}/` : dir
}

/** 目录的显示名（最后一段；根目录保留 `/` 或 `C:/`） */
export function folderDisplayName(folderPath: string): string {
  const norm = normalizeFolderPath(folderPath)
  if (!norm) return folderPath
  if (norm === '/' || /^[a-zA-Z]:\/$/.test(norm)) return norm
  const i = norm.lastIndexOf('/')
  return i >= 0 ? norm.slice(i + 1) : norm
}
