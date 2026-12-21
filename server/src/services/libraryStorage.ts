import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getDB } from '../db'
import { PATHS } from '../config'
import { escapeKey, normalizeKey } from '../utils/keys'
import { onTaskChange } from './tasks'

/**
 * 图库占用空间统计：缩略图、HEIC 预览、屏幕尺寸预览各占多少文件、多少字节（原图大小在 listLibraries 里，来自数据库）。
 *
 * 统计方式：把三个目录里的文件全部 stat 一遍（真实大小，不是估算），再按数据库里每张照片记录的文件名认领，
 * 认领到的文件算进照片所属的图库；没有任何照片认领的残留文件单独记在 other 里。
 * 所以各图库之和加上 other，就等于三个目录在硬盘上的实际大小。
 *
 * 不拖慢界面：统计放在后台算，结果缓存在内存里。接口只返回缓存，从不等统计；
 * 还没有缓存时返回 computing（界面显示「统计中」），算完推送 storage-changed 让界面刷新。
 * 缓存失效：移除图库、重置数据库、扫描或预览任务结束后立即标记过期（短暂防抖合并），
 * 扫描、预览任务运行中每隔几秒也重算一次；查看器现场生成预览这类没有逐项登记的变化，靠「读取时缓存超过一分钟就在后台刷新」兜底。
 * 统计过程中旧缓存照常可读。
 */

export type Bucket = { files: number; bytes: number }
export type StorageParts = { thumbs: Bucket; miniThumbs: Bucket; previews: Bucket; screenPreviews: Bucket }
export type LibraryStorageItem = StorageParts & { root: string | null }
export type StorageSnapshot = {
  computedAt: string
  libraries: LibraryStorageItem[]
  /** 不属于任何图库的残留文件（照片记录已不在，文件还在） */
  other: StorageParts
  /** 各图库加残留文件的合计，等于三个目录的实际大小 */
  total: StorageParts
}
export type StorageState = { computing: boolean; snapshot: StorageSnapshot | null }

const emptyBucket = (): Bucket => ({ files: 0, bytes: 0 })
const emptyParts = (): StorageParts => ({
  thumbs: emptyBucket(),
  miniThumbs: emptyBucket(),
  previews: emptyBucket(),
  screenPreviews: emptyBucket(),
})

const CATEGORIES = ['thumbs', 'miniThumbs', 'previews', 'screenPreviews'] as const
type Category = (typeof CATEGORIES)[number]

const dirOf = (c: Category) =>
  c === 'thumbs'
    ? PATHS.THUMBS_BASE_PATH
    : c === 'miniThumbs'
      ? PATHS.MINI_THUMBS_BASE_PATH
      : c === 'previews'
        ? PATHS.PREVIEWS_BASE_PATH
        : PATHS.SCREEN_PREVIEWS_BASE_PATH

// Windows 文件名不区分大小写
const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s)

const STAT_CONCURRENCY = 24

/** 递归列出目录里所有文件及其大小（目录不存在返回空）；键是相对路径（/ 分隔） */
async function listDir(root: string): Promise<Map<string, { name: string; size: number }>> {
  const out = new Map<string, { name: string; size: number }>()
  const files: string[] = []
  async function walk(dir: string, rel: string) {
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) await walk(path.join(dir, e.name), r)
      else files.push(r)
    }
  }
  await walk(root, '')

  let next = 0
  const worker = async () => {
    while (next < files.length) {
      const rel = files[next++]
      try {
        const st = await fsp.stat(path.join(root, rel))
        if (st.isFile()) out.set(fold(rel), { name: rel, size: st.size })
      } catch {
        // 统计途中被删了：不算
      }
    }
  }
  await Promise.all(Array.from({ length: STAT_CONCURRENCY }, worker))
  return out
}

/** 现算一遍（读硬盘，几万个文件要几秒）。一般不要直接调，用 getLibraryStorage / refreshLibraryStorage */
export async function computeLibraryStorage(): Promise<StorageSnapshot> {
  // 先列文件，再读数据库：读库是同步的，放最后，期间不会有新写入插进来
  const listed = await Promise.all(CATEGORIES.map((c) => listDir(dirOf(c))))
  const files: Record<Category, Map<string, { name: string; size: number }>> = {
    thumbs: listed[0],
    miniThumbs: listed[1],
    previews: listed[2],
    screenPreviews: listed[3],
  }

  const perRoot = new Map<string | null, StorageParts>()
  const claimed: Record<Category, Set<string>> = {
    thumbs: new Set(),
    miniThumbs: new Set(),
    previews: new Set(),
    screenPreviews: new Set(),
  }

  // 认领一个文件：存在且还没被别的照片认领，才算进这个图库
  const claim = (c: Category, key: string | null | undefined, root: string | null) => {
    if (!key) return
    let k = fold(normalizeKey(key))
    // 旧数据的缩略图键可能带 thumbs/ 前缀（同 routes/images.ts 的兼容）
    if (c === 'thumbs' && !files[c].has(k)) k = fold(normalizeKey(key).replace(/^thumbs\//, ''))
    if (claimed[c].has(k)) return
    const f = files[c].get(k)
    if (!f) return
    claimed[c].add(k)
    let parts = perRoot.get(root)
    if (!parts) perRoot.set(root, (parts = emptyParts()))
    parts[c].files++
    parts[c].bytes += f.size
  }

  const rows = getDB()
    .prepare('SELECT scanRoot, storageKey, thumbnailKey, miniThumbnailKey, previewKey FROM photos')
    .iterate() as IterableIterator<{
      scanRoot: string | null
      storageKey: string | null
      thumbnailKey: string | null
      miniThumbnailKey: string | null
      previewKey: string | null
    }>
  for (const r of rows) {
    const root = r.scanRoot ?? null
    claim('thumbs', r.thumbnailKey, root)
    claim('miniThumbs', r.miniThumbnailKey, root)
    // HEIC 转出的预览按原图路径命名（同 scan.ts / libraries.ts），没有的照片查不到文件，自然不算
    if (r.storageKey) claim('previews', escapeKey(normalizeKey(r.storageKey)) + '.jpg', root)
    claim('screenPreviews', r.previewKey, root)
  }

  // 数据库里没有照片的图库不会出现在列表里；这里只输出有文件的图库，界面按图库列表取，缺的当 0
  const libraries: LibraryStorageItem[] = [...perRoot.entries()].map(([root, parts]) => ({ root, ...parts }))

  const other = emptyParts()
  for (const c of CATEGORIES) {
    for (const [k, f] of files[c]) {
      if (claimed[c].has(k)) continue
      other[c].files++
      other[c].bytes += f.size
    }
  }

  const total = emptyParts()
  for (const c of CATEGORIES) {
    total[c].files = other[c].files + libraries.reduce((n, l) => n + l[c].files, 0)
    total[c].bytes = other[c].bytes + libraries.reduce((n, l) => n + l[c].bytes, 0)
  }

  return { computedAt: new Date().toISOString(), libraries, other, total }
}

// ---------- 缓存与刷新 ----------

/** 缓存超过这么久，读取时在后台刷新（兜底：现场生成预览等没有逐项登记的变化） */
const STALE_MS = 60_000
/** 登记「有变化」后等这么久再重算，期间的多次变化合并成一次 */
const DEBOUNCE_MS = 800
/** 任务运行中重算的最短间隔 */
const PROGRESS_INTERVAL_MS = 8_000

let snapshot: StorageSnapshot | null = null
let running: Promise<StorageSnapshot | null> | null = null
let rerun = false
let timer: ReturnType<typeof setTimeout> | null = null
let lastProgressAt = 0
const listeners = new Set<() => void>()

/** 订阅「统计结果更新了」；返回取消订阅函数 */
export function onStorageChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function startRun(): Promise<StorageSnapshot | null> {
  if (running) {
    // 统计途中又有变化：这一轮结束后再来一轮
    rerun = true
    return running
  }
  running = (async () => {
    try {
      snapshot = await computeLibraryStorage()
      return snapshot
    } catch (e) {
      console.error('[Storage] 统计占用空间失败:', e)
      return snapshot
    } finally {
      running = null
      for (const l of [...listeners]) {
        try {
          l()
        } catch (e) {
          console.error('[Storage] listener 出错:', e)
        }
      }
      if (rerun) {
        rerun = false
        void startRun()
      }
    }
  })()
  return running
}

/** 读取缓存（立即返回，不等统计）。没有缓存或缓存过期时在后台开始统计 */
export function getLibraryStorage(): StorageState {
  const stale = !snapshot || Date.now() - Date.parse(snapshot.computedAt) > STALE_MS
  if (stale && !running) void startRun()
  return { computing: running !== null, snapshot }
}

/** 立即重算并等结果（测试、脚本用）；已在统计时等当前这轮及其后续的一轮 */
export async function refreshLibraryStorage(): Promise<StorageSnapshot | null> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  let r = await startRun()
  while (running) r = await running
  return r
}

/** 标记缓存过期：稍等一下（合并连续的变化）再在后台重算。移除图库、重置、预览生成、扫描结束后调用 */
export function invalidateLibraryStorage(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void startRun()
  }, DEBOUNCE_MS)
  timer.unref?.()
}

/** 有待执行的重算时，立即执行并等它做完（测试用） */
export async function flushLibraryStorage(): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = null
    void startRun()
  }
  while (running) await running
}

/** 开发 / 测试用：丢掉缓存 */
export function resetLibraryStorageCache(): void {
  snapshot = null
}

/**
 * 跟着后台任务更新：扫描、预览任务结束（含取消、失败）立即标记过期；运行中每隔几秒重算一次，
 * 这样补生成预览时界面上的数字会随进度增长。服务器启动时调用一次
 */
export function watchStorageTasks(): () => void {
  return onTaskChange((t) => {
    if (t.kind !== 'scan' && t.kind !== 'preview' && t.kind !== 'mini-thumb' && t.kind !== 'thumb' && t.kind !== 'heic') return
    if (t.status === 'running') {
      const now = Date.now()
      if (now - lastProgressAt < PROGRESS_INTERVAL_MS) return
      lastProgressAt = now
      invalidateLibraryStorage()
    } else if (t.status === 'done' || t.status === 'failed' || t.status === 'cancelled') {
      invalidateLibraryStorage()
    }
  })
}
