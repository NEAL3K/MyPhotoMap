import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB } from '../db'
import { normalizeKey } from '../utils/keys'
import { miniThumbFileName } from '../utils/cacheNames'
import { generateMiniThumbnail } from './thumbnail'
import { invalidateLibraryStorage } from './libraryStorage'
import { makeCacheAllowed, scopeSkipReason, type SkipReason } from './cacheRules'

/**
 * 给已入库但还没有迷你缩略图（长边 160px WebP）的照片补生成。
 *
 * - 只读取已有的 460px 缩略图文件，不读原图
 * - 可中断、可续跑：检查 miniThumbnailKey / miniThumbnailUrl 是否为空或磁盘文件是否缺失
 * - 服务器里由统一的后台任务调用（miniThumbTask.ts）：进度、取消、排队都在任务列表里，与扫描/预览/thumbhash 共用 disk 车道
 */

const CONCURRENCY = 4
const PAUSE_MS = 10
const LOG_EVERY = 100

export type MiniThumbStatus = {
  total: number // 该范围照片总数
  done: number // 已有迷你缩略图且文件存在的张数
  pending: number // 待补生成且 460px 缩略图存在的张数
  missing: number // 还没生成且 460px 缩略图缺失的张数
  bytes: number // 数据库已有记录对应的迷你缩略图实际存在的文件总字节（概览用，精确统计见 #90）
  skipReason: SkipReason | null // 指定了图库且它停用了迷你缩略图时为 'disabled'：补齐 / 重新生成都会跳过，pending 恒为 0
  running: boolean
  run: MiniThumbBackfillRun | null
}

export type MiniThumbBackfillRun = {
  startedAt: string
  finishedAt: string | null
  total: number
  processed: number
  generated: number
  failed: number
  stopped: boolean
  lastError: string | null
}

type Pending = { id: string; miniKey: string; thumbAbs: string }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function normalizeRoot(root?: string | null): string | null | undefined {
  if (root === undefined) return undefined
  if (root === null) return null
  return normalizeKey(root)
}

function sameRoot(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a === null || b === null) return a === b
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function scopeKey(root: string | null | undefined): string {
  if (root === undefined) return '__all__'
  if (root === null) return '__null__'
  return process.platform === 'win32' ? root.toLowerCase() : root
}

function rootClause(root: string | null | undefined, alias = 'p'): { sql: string; args: unknown[] } {
  if (root === undefined) return { sql: '1=1', args: [] }
  const col = alias ? `${alias}.scanRoot` : 'scanRoot'
  if (root === null) return { sql: `${col} IS NULL`, args: [] }
  return { sql: `${col} = ?`, args: [root] }
}

function safeResolve(baseDir: string, key: string | null): string | null {
  if (!key) return null
  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, key)
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null
  return resolved
}

export type MiniThumbBackfillMode = 'fill' | 'rebuild'

function scanAll(
  root?: string | null,
  mode: MiniThumbBackfillMode = 'fill',
): { list: Pending[]; done: number; missing: number; total: number; bytes: number } {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.thumbnailKey, p.miniThumbnailKey, p.miniThumbnailUrl
       FROM photos p
       WHERE ${rootSql}
       ORDER BY (p.dateTaken IS NULL), p.dateTaken DESC, p.id`,
    )
    .all(...args) as { id: string; scanRoot: string | null; thumbnailKey: string | null; miniThumbnailKey: string | null; miniThumbnailUrl: string | null }[]

  const allowed = makeCacheAllowed('mini-thumb')
  const list: Pending[] = []
  let done = 0
  let missing = 0
  let bytes = 0
  for (const r of rows) {
    const miniAbs = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey)
    const exists = !!(r.miniThumbnailKey && r.miniThumbnailUrl && miniAbs && fs.existsSync(miniAbs))
    if (exists) {
      done++
      try { bytes += fs.statSync(miniAbs!).size } catch {}
      if (mode === 'fill') continue
    }
    // 已停用迷你缩略图的图库：补齐和重新生成都跳过
    if (!allowed(r.scanRoot ?? null)) continue
    const thumbAbs = safeResolve(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)
    if (r.thumbnailKey && thumbAbs && fs.existsSync(thumbAbs)) {
      list.push({ id: r.id, miniKey: miniThumbFileName(r.id), thumbAbs })
    } else if (!exists) {
      missing++
    }
  }
  return { list, done, missing, total: rows.length, bytes }
}

/** 还没生成且 460px 缩略图文件存在的照片数；rebuild 时为全部有缩略图的照片数 */
export const countPendingMiniThumbs = (root?: string | null, mode: MiniThumbBackfillMode = 'fill') => scanAll(root, mode).list.length

/** 删除指定图库（或不传 root 时全库）的迷你缩略图文件并清空数据库字段 */
export function deleteLibraryMiniThumbs(root?: string | null): { deletedFiles: number; freedBytes: number } {
  const db = getDB()
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const rows = db
    .prepare(`SELECT id, thumbnailKey, miniThumbnailKey FROM photos p WHERE (p.miniThumbnailKey IS NOT NULL OR p.miniThumbnailUrl IS NOT NULL) AND ${rootSql}`)
    .all(...args) as { id: string; thumbnailKey: string | null; miniThumbnailKey: string | null }[]

  let deletedFiles = 0
  let freedBytes = 0
  const clear = db.prepare('UPDATE photos SET miniThumbnailKey = NULL, miniThumbnailUrl = NULL WHERE id = ?')
  db.transaction(() => {
    for (const r of rows) {
      const key = r.miniThumbnailKey || miniThumbFileName(r.id)
      const abs = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, key)
      if (abs && fs.existsSync(abs)) {
        try {
          const size = fs.statSync(abs).size
          fs.unlinkSync(abs)
          deletedFiles++
          freedBytes += size
        } catch {
          // 忽略单个文件删除失败
        }
      }
      clear.run(r.id)
    }
  })()
  if (rows.length > 0) invalidateLibraryStorage()
  return { deletedFiles, freedBytes }
}

let current: { root: string | null | undefined; run: MiniThumbBackfillRun; done: Promise<MiniThumbBackfillRun> } | null = null
let lastAnyRun: MiniThumbBackfillRun | null = null
const lastRunByScope = new Map<string, MiniThumbBackfillRun>()

export function getMiniThumbStatus(root?: string | null): MiniThumbStatus {
  const normRoot = normalizeRoot(root)
  const s = scanAll(normRoot)

  const isCurr =
    current !== null &&
    (normRoot === undefined || current.root === undefined || sameRoot(current.root, normRoot))
  const run = isCurr
    ? current!.run
    : normRoot === undefined
      ? lastAnyRun
      : (lastRunByScope.get(scopeKey(normRoot)) ?? null)

  return {
    total: s.total,
    done: s.done,
    pending: s.list.length,
    missing: s.missing,
    bytes: s.bytes,
    skipReason: scopeSkipReason('mini-thumb', normRoot),
    running: isCurr,
    run,
  }
}

export type MiniThumbBackfillOptions = {
  root?: string | null
  mode?: MiniThumbBackfillMode
  concurrency?: number
  maxItems?: number
  onProgress?: (run: MiniThumbBackfillRun) => void
  signal?: AbortSignal
}

/**
 * 开始从 460px 缩略图补生成迷你缩略图，返回的 Promise 在做完或被中断后 resolve。
 * 已经在跑时不会重复开始，返回正在跑的那一次。
 */
export function runMiniThumbBackfill(opts: MiniThumbBackfillOptions = {}): Promise<MiniThumbBackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: MiniThumbBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = scanAll(normRoot, mode).list.slice(0, opts.maxItems ?? Infinity)
  const run: MiniThumbBackfillRun = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    total: queue.length,
    processed: 0,
    generated: 0,
    failed: 0,
    stopped: false,
    lastError: null,
  }
  const state = { root: normRoot, run, done: Promise.resolve(run) }
  current = state

  const t0 = Date.now()
  const scope = normRoot === undefined ? '' : normRoot === null ? '（未归属）' : `（${normRoot}）`
  console.log(`[mini-thumb] 开始补生成${scope}：待处理 ${run.total} 张`)

  state.done = (async () => {
    try {
      await fsp.mkdir(PATHS.MINI_THUMBS_BASE_PATH, { recursive: true })
      await work()
    } finally {
      run.finishedAt = new Date().toISOString()
      lastAnyRun = run
      lastRunByScope.set(scopeKey(normRoot), run)
      current = null
    }
    return run
  })()
  return state.done

  async function work() {
    const update = getDB().prepare('UPDATE photos SET miniThumbnailKey = ?, miniThumbnailUrl = ? WHERE id = ?')
    let next = 0
    const worker = async () => {
      while (!opts.signal?.aborted && next < queue.length) {
        const item = queue[next++]
        try {
          const dest = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, item.miniKey)
          if (!dest) throw new Error('迷你缩略图路径无效')
          const { miniThumbnailBuffer, miniThumbnailVersion } = await generateMiniThumbnail(item.thumbAbs)
          await fsp.mkdir(path.dirname(dest), { recursive: true })
          await fsp.writeFile(dest, miniThumbnailBuffer)
          update.run(item.miniKey, `/mini-thumb/${item.miniKey}?v=${miniThumbnailVersion}`, item.id)
          run.generated++
        } catch (e: any) {
          run.failed++
          run.lastError = e?.message || String(e)
          console.warn(`[mini-thumb] 补生成失败 ${item.id}：${run.lastError}`)
        }
        run.processed++
        opts.onProgress?.(run)
        if (run.processed % LOG_EVERY === 0 || run.processed === run.total) {
          console.log(`[mini-thumb] ${run.processed}/${run.total}（成功 ${run.generated}，失败 ${run.failed}）`)
        }
        if (PAUSE_MS > 0) await sleep(PAUSE_MS)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? CONCURRENCY) }, worker))
    run.stopped = run.processed < run.total
    console.log(
      run.stopped
        ? `[mini-thumb] 已中断${scope}：本次处理 ${run.processed}/${run.total} 张，下次从没做的接着做`
        : `[mini-thumb] 补生成完成${scope}：本次处理 ${run.processed} 张（成功 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`,
    )
  }
}
