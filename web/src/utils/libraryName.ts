/**
 * 图库显示名：扫描根目录的最后一段；盘符根目录（如 D:）没有最后一段，用根路径本身。
 * 与服务端 services/libraries.ts 的 dirName 规则保持一致。
 */
export function libraryName(root: string): string {
    const parts = root.split('/').filter(Boolean)
    const last = parts[parts.length - 1]
    if (!last || (/^[A-Za-z]:$/.test(last) && parts.length === 1)) return root
    return last
}

/** 入库路径统一用 / 分隔；以盘符开头的路径按 Windows 习惯显示为反斜杠 */
export function toDisplayPath(p: string): string {
    return /^[A-Za-z]:\//.test(p) ? p.replace(/\//g, '\\') : p
}
