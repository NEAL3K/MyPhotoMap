/** 文件大小的显示写法只在这里写。1 GB 以下的图库、缓存大小用 MB / KB / B，以上用 GB */

/** 一律按 MB 写（不到 1 MB 也是 0.x MB），满 1024 MB 写成 GB：原图合计、任务结果 */
export function formatSize(bytes: number): string {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

/** 小的按 KB / B 写：缓存占用 */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return formatSize(bytes)
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

/** 单张照片的文件大小（查看器信息面板）：MB 保留两位、不进位到 GB；没有值时为空 */
export function formatPhotoFileSize(bytes?: number): string {
  if (!bytes) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`
  return formatBytes(bytes)
}

/** 按需缓存上限（设置值以 MB 计）：整数 GB 不带小数 */
export function formatLimitMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB` : `${mb} MB`
}

/** 模型的大小：和 MyPhotoMap AI 的窗口一样，1 MB 按 1000 KB 算 */
export const formatModelSize = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`
