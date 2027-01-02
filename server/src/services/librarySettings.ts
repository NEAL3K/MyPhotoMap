import os from 'node:os'
import { KEY_PREVIEW_MODES } from './librarySettingKeys'
import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { pathCompareKey } from '../utils/folderPath'
import { cacheSkipOf, type CacheSkip } from './cacheSkip'

/**
 * 图库级设置与预览缓存全局上限：
 * 现有架构没有独立的 libraries 表，因此沿用 settings 键值表（与 editedFolders、residence 相同）。
 * 键使用 pathCompareKey(scanRoot)（盘符/UNC 转小写、去尾斜杠、折多余斜杠，POSIX 保留大小写），未归属图库（null）用 '__null__'。
 */

export type PreviewMode = 'eager' | 'on-demand' | 'off'
export type FeatureKey = 'mini-thumb' | 'thumbhash' | 'heic' | 'geocode' | 'compare'
export type DisabledFeaturesMap = Record<FeatureKey, boolean>

export const FEATURE_KEYS: readonly FeatureKey[] = ['mini-thumb', 'thumbhash', 'heic', 'geocode', 'compare']

const KEY_DISABLED_FEATURES = 'libraryDisabledFeatures'
const KEY_LAST_SCAN_AT = 'libraryLastScanAt'
const KEY_PREVIEW_CACHE_LIMIT = 'previewCacheLimitBytes'
const KEY_PICTURE_MEMORY = 'pictureMemoryMiB'
export const pictureMemoryChoices = [0, 32, 64, 128, 256, 512, 1024] as const
export type PictureMemoryLimit = typeof pictureMemoryChoices[number]

export function isPictureMemoryLimit(value: unknown): value is PictureMemoryLimit {
  return pictureMemoryChoices.some(choice => choice === value)
}

export function pictureMemoryLimit(): PictureMemoryLimit {
  const value = Number(getSetting(KEY_PICTURE_MEMORY))
  return isPictureMemoryLimit(value) ? value : 0
}

export function pictureMemoryBudget() {
  const limit = pictureMemoryLimit()
  const MiB = 1024 * 1024
  return limit ? limit * MiB : Math.floor(Math.min(os.freemem() * 0.05, 1024 * MiB))
}

export function setPictureMemoryLimit(value: PictureMemoryLimit) {
  setSetting(KEY_PICTURE_MEMORY, String(value))
}

const KEY_SCAN_THREADS = 'scanThreadCount'
const KEY_AI_PREPARATION = 'aiPreparationCount'
const KEY_HEIC_DECODES = 'heicDecodeCount'

export const DEFAULT_PREVIEW_CACHE_LIMIT_MB = 1024 // 默认 1 GB
export const MIN_PREVIEW_CACHE_LIMIT_MB = 16
export const MAX_PREVIEW_CACHE_LIMIT_MB = 1024 * 1024 // 1 TB

export type CpuThreadInfo = {
  logicalCores: number
  physicalCores: number
  hasHyperThreading: boolean
  maxThreads: number
  defaultThreads: number
  cpuModel: string
}

/** 读取本机 CPU 线程信息与推荐默认扫描线程数（默认取物理核心数） */
export function getCpuThreadInfo(): CpuThreadInfo {
  const cpus = os.cpus()
  const logicalCores = Math.max(1, cpus.length)
  // Node.js os.cpus() 返回逻辑核心数；Windows 上支持超线程时通常是物理核心数的 2 倍
  const hasHyperThreading = logicalCores > 2 && logicalCores % 2 === 0
  const physicalCores = hasHyperThreading ? logicalCores / 2 : logicalCores
  return {
    logicalCores,
    physicalCores,
    hasHyperThreading,
    maxThreads: logicalCores,
    defaultThreads: physicalCores,
    cpuModel: cpus[0]?.model || 'Unknown',
  }
}

export function clampScanThreads(value: number, maxThreads = getCpuThreadInfo().maxThreads): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return getCpuThreadInfo().defaultThreads
  return Math.max(1, Math.min(Math.max(1, maxThreads), n))
}

export function getScanThreads(): number {
  const cpu = getCpuThreadInfo()
  const raw = getSetting(KEY_SCAN_THREADS)
  if (!raw) return cpu.defaultThreads
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 1) return cpu.defaultThreads
  return clampScanThreads(parsed, cpu.maxThreads)
}

export function setScanThreads(value: number): number {
  const cpu = getCpuThreadInfo()
  const clamped = clampScanThreads(value, cpu.maxThreads)
  setSetting(KEY_SCAN_THREADS, String(clamped))
  return clamped
}

// 后台识别准备照片时的后端内存峰值（GB），按实测取一位小数。
const preparationOptions = [
  { photos: 2, memoryGb: 0.4 },
  { photos: 4, memoryGb: 0.5 },
  { photos: 8, memoryGb: 0.7 },
]

/** 系统报告的是扣除硬件保留后的内存，给标称 8 / 16 GB 各留半个 / 一个 GiB 余量。 */
export function recommendedAiPhotos(cores = getCpuThreadInfo().physicalCores, bytes = os.totalmem()) {
  const gib = bytes / 1024 ** 3
  return cores >= 8 && gib >= 15 ? 8 : cores >= 4 && gib >= 7.5 ? 4 : 2
}

/** 只在没有有效选择时采用建议值。识别与扫描的张数各自独立。 */
export function getAiPreparation() {
  const recommended = recommendedAiPhotos()
  const saved = Number(getSetting(KEY_AI_PREPARATION))
  const choice = preparationOptions.find(o => o.photos === saved) ?? preparationOptions.find(o => o.photos === recommended)!
  return { ...choice, recommended, options: preparationOptions.map(o => o.photos) }
}

// 让正在准备的一小批收尾，不必每张照片都重新查设置。
export let aiPreparationRevision = 0
export function setAiPreparation(photos: unknown) {
  if (!preparationOptions.some(o => o.photos === photos)) throw new ApiError(400, '识别操作无效')
  setSetting(KEY_AI_PREPARATION, String(photos))
  aiPreparationRevision++
}

// 同时解码几张 HEIC 时，扫描大约占多少内存（GB）：实测的几个点，中间按直线估
const HEIC_MEMORY_GB = [[1, 0.7], [4, 1.6], [8, 2.8], [12, 3.5], [16, 4.3]] as const

export function heicMemoryGb(count: number): number {
  let i = 1
  while (i < HEIC_MEMORY_GB.length - 1 && count > HEIC_MEMORY_GB[i][0]) i++
  const [n0, m0] = HEIC_MEMORY_GB[i - 1]
  const [n1, m1] = HEIC_MEMORY_GB[i]
  return m0 + ((m1 - m0) * (count - n0)) / (n1 - n0)
}

/** 没改过时的 HEIC 同时解码数：占用不超过电脑内存的四分之一，也不超过物理核心数（再多提速很小） */
export function defaultHeicDecodes(totalBytes = os.totalmem(), physicalCores = getCpuThreadInfo().physicalCores): number {
  let n = 1
  while (n < physicalCores && heicMemoryGb(n + 1) <= totalBytes / 1024 ** 3 / 4) n++
  return n
}

/** 用户选的 HEIC 同时解码数；没选过时为默认值。实际用几张还要看扫描线程数，见 getHeicDecodes */
export function getHeicDecodeChoice(): number {
  const n = Number(getSetting(KEY_HEIC_DECODES))
  return Number.isInteger(n) && n >= 1 ? Math.min(n, getCpuThreadInfo().maxThreads) : defaultHeicDecodes()
}

export function setHeicDecodeChoice(value: number): void {
  setSetting(KEY_HEIC_DECODES, String(clampScanThreads(value)))
}

/** 实际同时解码几张 HEIC：不超过扫描线程数。线程调低时跟着降，但不改用户的选择 */
export const getHeicDecodes = (threads = getScanThreads()): number => Math.min(getHeicDecodeChoice(), threads)

export function keyOf(root: string | null): string {
  if (root === null) return '__null__'
  return pathCompareKey(root)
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

const NEW_LIBRARY_PREVIEW_MODE: PreviewMode = 'on-demand'

/** 一个图库的缓存设置，连同由它得出的「哪几项批量补齐时跳过」，给界面用 */
export type LibrarySettingsState = { previewMode: PreviewMode; disabledFeatures: DisabledFeaturesMap; cacheSkip: CacheSkip }

export function getLibrarySettingsState(root: string | null): LibrarySettingsState {
  const previewMode = getPreviewMode(root)
  const disabledFeatures = getDisabledFeatures(root)
  return { previewMode, disabledFeatures, cacheSkip: cacheSkipOf(previewMode, disabledFeatures) }
}

/** 没有记录的图库（新添加的）默认按需；改默认值之前就有的图库已由 db.ts 补写过「常驻」 */
export function getPreviewMode(root: string | null): PreviewMode {
  return previewModes()(root)
}

export function previewModes() {
  const map = readMap<string>(KEY_PREVIEW_MODES)
  return (root: string | null): PreviewMode => {
    const v = map[keyOf(root)]
    return v === 'eager' || v === 'off' ? v : NEW_LIBRARY_PREVIEW_MODE
  }
}

export function setPreviewMode(root: string | null, mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  map[keyOf(root)] = mode
  writeMap(KEY_PREVIEW_MODES, map)
}

export function setPreviewModesBatch(roots: (string | null)[], mode: PreviewMode): void {
  const map = readMap<PreviewMode>(KEY_PREVIEW_MODES)
  for (const root of roots) map[keyOf(root)] = mode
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
    compare: !!item.compare,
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

export const pendingKey = (root: string | null) => 'pending-root:' + JSON.stringify(root)

/** 移除图库时清理它对应的设置记录 */
export function deleteLibrarySettings(root: string | null): void {
  getDB().prepare('DELETE FROM compare_runs WHERE mode=?').run(pendingKey(root))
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

/** 图库「重新指定位置」后，把图库级设置（高像素预览方式、已关闭的项、上次扫描时间）从旧根换到新根 */
export function moveLibrarySettings(oldRoot: string, newRoot: string): void {
  getDB().prepare('UPDATE OR REPLACE compare_runs SET mode=? WHERE mode=?').run(pendingKey(newRoot), pendingKey(oldRoot))
  const from = keyOf(oldRoot)
  const to = keyOf(newRoot)
  if (from === to) return
  for (const settingKey of [KEY_PREVIEW_MODES, KEY_DISABLED_FEATURES, KEY_LAST_SCAN_AT]) {
    const map = readMap<unknown>(settingKey)
    if (!(from in map)) continue
    map[to] = map[from]
    delete map[from]
    writeMap(settingKey, map)
  }
}
