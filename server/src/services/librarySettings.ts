import { getSetting, setSetting } from '../db'
import { normalizeKey } from '../utils/keys'

/**
 * 图库级设置与预览缓存全局上限：
 * 现有架构没有独立的 libraries 表，因此沿用 settings 键值表（与 editedFolders、residence 相同）。
 * 键使用规范化后的 scanRoot（Windows 下统一转小写），未归属图库（null）用 '__null__'。
 */

export type PreviewMode = 'eager' | 'on-demand'

const KEY_PREVIEW_MODES = 'libraryPreviewModes'
const KEY_LAST_SCAN_AT = 'libraryLastScanAt'
const KEY_PREVIEW_CACHE_LIMIT = 'previewCacheLimitBytes'

export const DEFAULT_PREVIEW_CACHE_LIMIT_MB = 1024 // 默认 1 GB
export const MIN_PREVIEW_CACHE_LIMIT_MB = 16
export const MAX_PREVIEW_CACHE_LIMIT_MB = 1024 * 1024 // 1 TB

function keyOf(root: string | null): string {
  if (root === null) return '__null__'
  const norm = normalizeKey(root)
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

function readMap<T>(settingKey: string): Record<string, T> {
  const raw = getSetting(settingKey)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, T>
  } catch {
    // 损坏时忽略，按空对象处理
  }
  return {}
}

function writeMap<T>(settingKey: string, map: Record<string, T>): void {
  setSetting(settingKey, JSON.stringify(map))
}

export function getPreviewMode(root: string | null): PreviewMode {
  const map = readMap<string>(KEY_PREVIEW_MODES)
  return map[keyOf(root)] === 'on-demand' ? 'on-demand' : 'eager'
}

export function setPreviewMode(root: string | null, mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  const k = keyOf(root)
  if (mode === 'eager') delete map[k]
  else map[k] = 'on-demand'
  writeMap(KEY_PREVIEW_MODES, map)
}

export function setPreviewModesBatch(roots: (string | null)[], mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  for (const root of roots) {
    const k = keyOf(root)
    if (mode === 'eager') delete map[k]
    else map[k] = 'on-demand'
  }
  writeMap(KEY_PREVIEW_MODES, map)
}

export function getPreviewCacheLimitBytes(): number {
  const raw = getSetting(KEY_PREVIEW_CACHE_LIMIT)
  const parsed = raw ? Number(raw) : NaN
  if (Number.isFinite(parsed) && parsed >= MIN_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024) {
    return Math.round(parsed)
  }
  return DEFAULT_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024
}

export function setPreviewCacheLimitBytes(bytes: number): number {
  const minBytes = MIN_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024
  const maxBytes = MAX_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024
  const clamped = Math.max(minBytes, Math.min(maxBytes, Math.round(bytes)))
  setSetting(KEY_PREVIEW_CACHE_LIMIT, String(clamped))
  return clamped
}

export function getLastScanAt(root: string | null): string | null {
  const map = readMap<string>(KEY_LAST_SCAN_AT)
  const v = map[keyOf(root)]
  return typeof v === 'string' && v ? v : null
}

export function setLastScanAt(root: string | null, iso: string = new Date().toISOString()): void {
  const map = readMap<string>(KEY_LAST_SCAN_AT)
  map[keyOf(root)] = iso
  writeMap(KEY_LAST_SCAN_AT, map)
}

/** 移除图库时清理它对应的设置记录 */
export function deleteLibrarySettings(root: string | null): void {
  const k = keyOf(root)
  const modes = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  if (k in modes) {
    delete modes[k]
    writeMap(KEY_PREVIEW_MODES, modes)
  }
  const scans = readMap<string>(KEY_LAST_SCAN_AT)
  if (k in scans) {
    delete scans[k]
    writeMap(KEY_LAST_SCAN_AT, scans)
  }
}
