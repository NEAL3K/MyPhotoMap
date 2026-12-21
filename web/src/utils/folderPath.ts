/**
 * 选文件夹用的路径小工具（前端）。服务端列目录返回系统原生写法（Windows 反斜杠），
 * 图库的 root 是正斜杠写法，比较前先统一。
 */

/** 统一成正斜杠、去掉非根目录的尾斜杠；盘符路径忽略大小写 */
export function normFolder(p: string | null | undefined): string {
  const s = (p ?? '').replace(/\\/g, '/')
  const t = /^[a-zA-Z]:\/?$/.test(s) ? s.slice(0, 2) + '/' : s.replace(/\/+$/, '') || (s.startsWith('/') ? '/' : '')
  return /^[a-zA-Z]:/.test(t) ? t.toLowerCase() : t
}

export const sameFolder = (a: string | null | undefined, b: string | null | undefined) => normFolder(a) === normFolder(b)

/** 上一级文件夹（保持传入的写法）；已经是根目录返回 null */
export function parentFolder(p: string): string | null {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!s || /^[a-zA-Z]:$/.test(s)) return null
  const i = s.lastIndexOf('/')
  if (i < 0) return null
  const head = s.slice(0, i)
  if (head === '') return '/'
  return /^[a-zA-Z]:$/.test(head) ? head + '/' : head
}
