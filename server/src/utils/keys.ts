// 缩略图 / 预览图文件名：由照片的绝对路径转义而来（去掉扩展名，路径里不能做文件名的字符换成 _）
export const escapeKey = (absPath: string) => absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '')

// 只統一路徑分隔符，不移除開頭的斜杠（Mac需要）
export const normalizeKey = (key: string) => key.replace(/\\/g, '/')
