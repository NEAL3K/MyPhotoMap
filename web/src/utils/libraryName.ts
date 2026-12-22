export { folderDisplayName as libraryName } from './folderPath'

/** 入库路径统一用 / 分隔；以盘符开头的路径按 Windows 习惯显示为反斜杠 */
export function toDisplayPath(p: string): string {
    return /^[A-Za-z]:\//.test(p) ? p.replace(/\//g, '\\') : p
}
