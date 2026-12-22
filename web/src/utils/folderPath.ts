/**
 * 文件夹与图库路径规范化、比较工具（前端唯一定义，与服务端 server/src/utils/folderPath.ts 规则一致）。
 * - 统一把反斜杠 `\` 转为正斜杠 `/`；折叠多余斜杠；去掉非根目录尾斜杠；
 * - Windows 盘符根统一保留斜杠（如 `C:/`），非根盘符统一大写（如 `C:/Photos`）；
 * - UNC 路径保留开头 `//`；
 * - 比较时按路径形态：盘符路径和 UNC 不分大小写，POSIX 路径区分大小写（不看运行平台）。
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

/** 用于去重、建映射和比较的规范键：盘符 / UNC 路径转小写，POSIX 路径保留大小写；空值返回空串 */
export function pathCompareKey(p: string | null | undefined): string {
  if (!p) return ''
  const norm = normalizeFolderPath(p)
  return isWindowsPath(norm) ? norm.toLowerCase() : norm
}

/** 统一比较两个路径是否指向同一个位置（null 与 null 相等，undefined 与 undefined 相等，盘符/UNC 不分大小写，POSIX 区分） */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a === null || b === null) return a === b
  return pathCompareKey(a) === pathCompareKey(b)
}

/** 兼容旧名：等价于 pathCompareKey */
export const normFolder = (p: string | null | undefined): string => pathCompareKey(p)

/** 兼容旧名：等价于 samePath */
export const sameFolder = (a: string | null | undefined, b: string | null | undefined): boolean => samePath(a, b)

/** 上一级文件夹（保持传入的写法）；已经是根目录返回 null */
export function parentFolder(p: string): string | null {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!s || /^[a-zA-Z]:$/.test(s)) return null
  // UNC 根 //server/share 没有上一级
  if (s.startsWith('//') && !s.startsWith('///')) {
    const parts = s.slice(2).split('/').filter(Boolean)
    if (parts.length <= 2) return null
    return `//${parts.slice(0, -1).join('/')}`
  }
  const i = s.lastIndexOf('/')
  if (i < 0) return null
  const head = s.slice(0, i)
  if (head === '') return '/'
  return /^[a-zA-Z]:$/.test(head) ? head + '/' : head
}

/**
 * 文件夹、图库的显示名：最后一段；根目录保留 `/` 或 `C:/`。
 * 与 server/src/utils/folderPath.ts 的同名函数一致（两端比对见 server/test/library-rules.test.ts）。
 * 界面要当场算：添加图库时刚选中的文件夹、任务和照片信息里的根路径，手上没有后端给的名字。图库列表里的图库直接用后端的 name
 */
export function folderDisplayName(raw: string): string {
  const norm = normalizeFolderPath(raw)
  if (!norm) return raw
  if (norm === '/' || /^[a-zA-Z]:\/$/.test(norm)) return norm
  const i = norm.lastIndexOf('/')
  return i >= 0 ? norm.slice(i + 1) : norm
}
