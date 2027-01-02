import { listDir, foldFile, deleteCached, unlinkCache } from './cacheFiles'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB } from '../db'
import { normalizeKey } from '../utils/keys'
import { samePath } from '../utils/folderPath'
import { libraryRootClause as rootClause, libraryScopeKey as scopeKey, resolveRootOpt as normalizeRoot } from './libraryRoot'
const sameRoot = samePath
import { miniThumbFileName } from '../utils/cacheNames'
import { generateMiniThumbnail } from './thumbnail'
import { invalidateLibraryStorage } from './libraryStorage'
import { makeCacheAllowed, scopeSkipReason, type SkipReason } from './cacheRules'
import { TAKEN_SQL } from './photoFilter'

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

function safeResolve(baseDir: string, key: string | null): string | null {
  if (!key) return null
  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, key)
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null
  return resolved
}

export type MiniThumbBackfillMode = 'fill' | 'rebuild'

async function scanAll(
  root?: string | null,
  mode: MiniThumbBackfillMode = 'fill',
): Promise<{ list: Pending[]; done: number; missing: number; total: number; bytes: number }> {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.thumbnailKey, p.miniThumbnailKey, p.miniThumbnailUrl
       FROM photos p
       WHERE ${rootSql}
       ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} DESC, p.id`,
    )
    .all(...args) as { id: string; scanRoot: string | null; thumbnailKey: string | null; miniThumbnailKey: string | null; miniThumbnailUrl: string | null }[]

  const allowed = makeCacheAllowed('mini-thumb')
  const list: Pending[] = []
  let done = 0
  let missing = 0
  let bytes = 0
  const [miniThumbs, thumbs] = await Promise.all([
    listDir(PATHS.MINI_THUMBS_BASE_PATH, true, rows.map(r => r.miniThumbnailKey)),
    listDir(PATHS.THUMBS_BASE_PATH, false, rows.map(r => r.thumbnailKey)),
  ])
  for (const r of rows) {
    const miniAbs = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey)
    const exists = !!(r.miniThumbnailKey && r.miniThumbnailUrl && miniAbs && miniThumbs.has(foldFile(path.basename(miniAbs))))
    if (exists) {
      done++
      bytes += miniThumbs.get(foldFile(path.basename(miniAbs!)))!.size
      if (mode === 'fill') continue
    }
    // 已停用迷你缩略图的图库：补齐和重新生成都跳过
    if (!allowed(r.scanRoot ?? null)) continue
    const thumbAbs = safeResolve(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)
    if (r.thumbnailKey && thumbAbs && thumbs.has(foldFile(path.basename(thumbAbs)))) {
      list.push({ id: r.id, miniKey: miniThumbFileName(r.id), thumbAbs })
    } else if (!exists) {
      missing++
    }
  }
  return { list, done, missing, total: rows.length, bytes }
}

/** 还没生成且 460px 缩略图文件存在的照片数；rebuild 时为全部有缩略图的照片数 */
export const countPendingMiniThumbs = async (root?: string | null, mode: MiniThumbBackfillMode = 'fill') => (await scanAll(root, mode)).list.length

/** 删除指定图库（或不传 root 时全库）的迷你缩略图文件并清空数据库字段 */
export async function deleteLibraryMiniThumbs(root?: string | null): Promise<{ deletedFiles: number; freedBytes: number }> {
  const db = getDB()
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const rows = db
    .prepare(`SELECT id, thumbnailKey, miniThumbnailKey FROM photos p WHERE (p.miniThumbnailKey IS NOT NULL OR p.miniThumbnailUrl IS NOT NULL) AND ${rootSql}`)
    .all(...args) as { id: string; thumbnailKey: string | null; miniThumbnailKey: string | null }[]

  const clear = db.prepare('UPDATE photos SET miniThumbnailKey = NULL, miniThumbnailUrl = NULL WHERE id = ?')
  const result = await deleteCached(rows,
    r => unlinkCache(safeResolve(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id))),
    db.transaction(part => { for (const r of part) clear.run(r.id) }))
  if (rows.length) invalidateLibraryStorage()
  return result
}

let current: { root: string | null | undefined; run: MiniThumbBackfillRun; done: Promise<MiniThumbBackfillRun> } | null = null
const activeRun = () => current?.done
let lastAnyRun: MiniThumbBackfillRun | null = null
const lastRunByScope = new Map<string, MiniThumbBackfillRun>()

export async function getMiniThumbStatus(root?: string | null): Promise<MiniThumbStatus> {
  const normRoot = normalizeRoot(root)
  const s = await scanAll(normRoot)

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
export async function runMiniThumbBackfill(opts: MiniThumbBackfillOptions = {}): Promise<MiniThumbBackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: MiniThumbBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = (await scanAll(normRoot, mode)).list.slice(0, opts.maxItems ?? Infinity)
  const active = activeRun()
  if (active) return active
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
