// 只统一路径分隔符，不移除开头的斜杠（Mac 需要）
export const normalizeKey = (key: string) => key.replace(/\\/g, '/')
