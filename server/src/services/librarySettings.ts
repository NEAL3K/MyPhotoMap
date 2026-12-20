import { getSetting, setSetting } from '../db'
import { normalizeKey } from '../utils/keys'

/**
 * 图库级设置与预览缓存全局上限：
 * 现有架构没有独立的 libraries 表，因此沿用 settings 键值表（与 editedFolders、residence 相同）。
 * 键使用规范化后的 scanRoot（Windows 下统一转小写），未归属图库（null）用 '__null__'。
 */

export type PreviewMode = 'eager' | 'on-demand' | 'off'
export type FeatureKey = 'mini-thumb' | 'thumbhash' | 'heic' | 'geocode'
export type DisabledFeaturesMap = Record<FeatureKey, boolean>

export const FEATURE_KEYS: readonly FeatureKey[] = ['mini-thumb', 'thumbhash', 'heic', 'geocode']

const KEY_PREVIEW_MODES = 'libraryPreviewModes'
const KEY_DISABLED_FEATURES = 'libraryDisabledFeatures'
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
  const v = map[keyOf(root)]
  if (v === 'on-demand' || v === 'off') return v
  return 'eager'
}

export function setPreviewMode(root: string | null, mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  const k = keyOf(root)
  if (mode === 'eager') delete map[k]
  else map[k] = mode
  writeMap(KEY_PREVIEW_MODES, map)
}

export function setPreviewModesBatch(roots: (string | null)[], mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  for (const root of roots) {
    const k = keyOf(root)
    if (mode === 'eager') delete map[k]
    else map[k] = mode
  }
  writeMap(KEY_PREVIEW_MODES, map)
}

export function getDisabledFeatures(root: string | null): DisabledFeaturesMap {
  const map = readMap<Partial<Record<FeatureKey, boolean>>>(KEY_DISABLED_FEATURES)
  const item = map[keyOf(root)] ?? {}
  return {
    'mini-thumb': !!item['mini-thumb'],
    thumbhash: !!item.thumbhash,
    heic: !!item.heic,
    geocode: !!item.geocode,
  }
}

export function setFeatureDisabled(root: string | null, feature: FeatureKey, disabled: boolean): void {
  setFeaturesDisabledBatch([root], feature, disabled)
}

export function setFeaturesDisabledBatch(roots: (string | null)[], feature: FeatureKey, disabled: boolean): void {
  const map = readMap<Partial<Record<FeatureKey, boolean>>>(KEY_DISABLED_FEATURES)
  for (const root of roots) {
    const k = keyOf(root)
    const cur = { ...(map[k] ?? {}) }
    if (disabled) cur[feature] = true
    else delete cur[feature]
    if (Object.keys(cur).length === 0) delete map[k]
    else map[k] = cur
  }
  writeMap(KEY_DISABLED_FEATURES, map)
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
  const disabled = readMap<Partial<Record<FeatureKey, boolean>>>(KEY_DISABLED_FEATURES)
  if (k in disabled) {
    delete disabled[k]
    writeMap(KEY_DISABLED_FEATURES, disabled)
  }
  const scans = readMap<string>(KEY_LAST_SCAN_AT)
  if (k in scans) {
    delete scans[k]
    writeMap(KEY_LAST_SCAN_AT, scans)
  }
}
