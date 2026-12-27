import { randomUUID } from 'node:crypto'
import { getSetting, setSetting } from '../db'

const key = 'skippedConfirms'
// 每次恢复换一个标识。即使窗口漏收通知，迟到的旧请求也不能重新关掉弹窗。
let generation = randomUUID()
export const confirmGeneration = () => generation
export function resetConfirmGeneration() {
  generation = randomUUID()
}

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
export function updateConfirms(id: string | null, expected: string | undefined) {
  if (id !== null && expected !== generation) return skippedConfirms()
  const ids = id === null ? [] : [...new Set([...skippedConfirms(), id])]
  setSetting(key, JSON.stringify(ids))
  if (id === null) resetConfirmGeneration()
  return ids
}
