import { getSetting, setSetting } from '../db'

const key = 'skippedConfirms'

export function skippedConfirms(): string[] {
  const raw = getSetting(key)
  if (!raw) return []
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : []
  } catch {
    return []
  }
}

// 一次只追加一个，避免两个浏览器用旧列表互相覆盖。null 表示全部恢复。
export function updateConfirms(id: string | null) {
  const ids = id === null ? [] : [...new Set([...skippedConfirms(), id])]
  setSetting(key, JSON.stringify(ids))
  return ids
}
