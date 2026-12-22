import fs from 'node:fs'
import path from 'node:path'
import { normalizeKey } from './keys'

/**
 * 文件夹与图库路径规范化、真实大小写解析与比较工具（服务端唯一定义）。
 * - 统一把反斜杠 `\` 转为正斜杠 `/`；折叠多余斜杠；去掉非根目录尾斜杠；
 * - Windows 盘符统一大写（如 `C:/`、`C:/Photos`）；
 * - 盘符路径和 UNC 路径（`//server/share/...`）比较时忽略大小写，POSIX 路径保留大小写区分（不看运行平台）；
 * - `resolveCanonicalPath` 仅逐级读取目录名对齐硬盘真实大小写，不使用 `realpath`（不展开符号链接 / Junction / 映射盘符）。
 */

/** 是否为 Windows 路径（盘符或 UNC 路径） */
export function isWindowsPath(p: string): boolean {
  return /^[a-zA-Z]:(?:\/|$)/.test(p) || p.startsWith('//')
}

/** 规范化文件夹路径：统一分隔符、折叠多余斜杠、盘符统一大写、去掉非根目录尾斜杠；无有效内容返回空串 */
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
  if (/^[a-zA-Z]:\/?$/.test(collapsed)) return `${collapsed[0].toUpperCase()}:/`
  if (/^[a-zA-Z]:\//.test(collapsed)) {
    return `${collapsed[0].toUpperCase()}${collapsed.slice(1).replace(/\/+$/, '')}`
  }
  return collapsed.replace(/\/+$/, '')
}

/** 用于去重、建映射和比较的规范键：盘符 / UNC 路径转小写，POSIX 路径保留大小写（不看运行平台） */
export function pathCompareKey(rawOrNorm: string | null | undefined): string {
  if (!rawOrNorm) return ''
  const norm = normalizeFolderPath(rawOrNorm)
  return isWindowsPath(norm) ? norm.toLowerCase() : norm
}

/** @deprecated 语义等同 pathCompareKey，保留以兼容既有调用 */
export const folderCompareKey = (rawOrNorm: string): string => pathCompareKey(rawOrNorm)

/** 统一比较两个路径是否指向同一个位置（null 与 null 相等，undefined 与 undefined 相等，盘符/UNC 不分大小写，POSIX 区分） */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a === null || b === null) return a === b
  return pathCompareKey(a) === pathCompareKey(b)
}

/**
 * 将绝对路径改写为硬盘上的真实大小写（正斜杠、折叠多余斜杠、去非根尾斜杠、盘符统一大写）。
 * - 逐级 readdir 上一级目录：有完全相同名字则用它；否则有唯一一个忽略大小写相同的名字则用它；
 *   都没有（路径不存在 / 无权限）或有多个忽略大小写相同的名字则该段及之后保持原样，不报错。
 * - 不使用 realpath，不展开符号链接、Junction、映射盘符。
 * - UNC 路径的 `//server/share` 两段保持原样，之后的段照常处理。
 */
export function resolveCanonicalPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const normalizedInput = normalizeFolderPath(trimmed)
  // 对 UNC 路径不做 path.resolve（避免跨平台差异），其余先 resolve 处理 . / .. 和相对路径
  const resolved = normalizedInput.startsWith('//')
    ? normalizedInput
    : normalizeFolderPath(path.resolve(trimmed))
  if (!resolved) return ''

  let prefix = ''
  let rest = ''
  if (/^[A-Z]:\//.test(resolved)) {
    prefix = resolved.slice(0, 3)
    rest = resolved.slice(3)
  } else if (resolved.startsWith('//')) {
    const parts = resolved.slice(2).split('/').filter(Boolean)
    if (parts.length < 2) return resolved
    prefix = `//${parts[0]}/${parts[1]}`
    rest = parts.slice(2).join('/')
  } else if (resolved.startsWith('/')) {
    prefix = '/'
    rest = resolved.slice(1)
  } else {
    return resolved
  }

  const segs = rest.split('/').filter(Boolean)
  if (segs.length === 0) return prefix

  const isUnc = prefix.startsWith('//')
  let cur = prefix === '/' ? '' : prefix.endsWith('/') ? prefix.slice(0, -1) : prefix
  const out: string[] = []
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    const dirToRead = cur === '' ? '/' : /^[A-Z]:$/.test(cur) ? `${cur}/` : cur
    let entries: string[]
    try {
      entries = fs.readdirSync(dirToRead)
    } catch {
      out.push(...segs.slice(i))
      break
    }
    if (entries.includes(seg)) {
      out.push(seg)
      cur = cur === '' ? `/${seg}` : `${cur}/${seg}`
      continue
    }
    const lower = seg.toLowerCase()
    const matches = entries.filter((e) => e.toLowerCase() === lower)
    if (matches.length === 1) {
      out.push(matches[0])
      cur = cur === '' ? `/${matches[0]}` : `${cur}/${matches[0]}`
    } else {
      out.push(...segs.slice(i))
      break
    }
  }

  if (isUnc) return `${prefix}/${out.join('/')}`
  return `${prefix}${out.join('/')}`
}

/** 校验解析后的路径严格落在 baseDir 目录边界之内（含 baseDir 本身） */
export function resolveWithinBase(baseDir: string, key: string): string {
  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, key)
  const prefix = base.endsWith(path.sep) ? base : base + path.sep
  if (resolved !== base && !resolved.startsWith(prefix)) {
    throw new Error('Path traversal detected')
  }
  return resolved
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

/**
 * 目录、图库的显示名（最后一段；根目录保留 `/` 或 `C:/`）。
 * 界面要当场算名字的地方用镜像 web/src/utils/folderPath.ts（原因见那边注释）
 */
export function folderDisplayName(folderPath: string): string {
  const norm = normalizeFolderPath(folderPath)
  if (!norm) return folderPath
  if (norm === '/' || /^[a-zA-Z]:\/$/.test(norm)) return norm
  const i = norm.lastIndexOf('/')
  return i >= 0 ? norm.slice(i + 1) : norm
}
