/** 同名 JPG 和 RAW 都有的照片，删除哪个。与服务端 services/trash.ts 的 TrashFiles 一致 */
export type TrashFiles = 'both' | 'jpg' | 'raw'
export type FileKey = 'jpg' | 'raw'

const OTHER: Record<FileKey, FileKey> = { jpg: 'raw', raw: 'jpg' }
export const isDeleted = (choice: TrashFiles, key: FileKey): boolean => choice === 'both' || choice === key

/** 点了 JPG 或 RAW 之后的选择。至少要删除一个：取消唯一划掉的那个时，改为删除另一个 */
export const toggleFile = (choice: TrashFiles, key: FileKey): TrashFiles => (isDeleted(choice, key) ? OTHER[key] : 'both')

/** 整批：全部都删除它时改为都只删除另一个；否则没删除它的都加上。返回要改的下标 */
export function toggleFiles(choices: TrashFiles[], key: FileKey): { files: TrashFiles; at: number[] } {
  const all = choices.every((c) => isDeleted(c, key))
  return all ? { files: OTHER[key], at: choices.map((_, i) => i) } : { files: 'both', at: choices.flatMap((c, i) => (isDeleted(c, key) ? [] : [i])) }
}

/** 确认删除时的一句：有几个 JPG、几个 RAW、几个其他格式 */
export function filesText(counts: { jpg: number; raw: number; other: number }): string {
  const parts = [counts.jpg && `${counts.jpg} 个 JPG`, counts.raw && `${counts.raw} 个 RAW`, counts.other && `${counts.other} 个其他格式文件`].filter(Boolean)
  return `${parts.join('、')}${counts.other ? '' : ' '}将放入 Windows 回收站`
}
