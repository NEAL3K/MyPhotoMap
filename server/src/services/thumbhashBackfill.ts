import fs from 'node:fs'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB } from '../db'
import { normalizeKey } from '../utils/keys'
import { makeCacheAllowed, scopeSkipReason, type SkipReason } from './cacheRules'
import { computeThumbHash } from './thumbnail'

/**
 * 给已入库但还没有 thumbhash 的照片补算 thumbhash。
 *
 * - 只读取已有的 460px 缩略图文件，不读原图
 * - 可中断、可续跑：是否「还没做」只看数据库里 thumbhash 是否为空
 * - 不阻塞界面：在 sharp 线程池里并发处理少量张数，张与张之间留空隙让路界面请求
 * - 服务器里由统一的后台任务调用（thumbhashTask.ts）：进度、取消、排队都在任务列表里，与扫描/预览共用 disk 车道
 */

const CONCURRENCY = 4
const PAUSE_MS = 10
const LOG_EVERY = 100

export type ThumbhashBackfillMode = 'fill' | 'rebuild'

export type ThumbhashStatus = {
  total: number // 该范围照片总数
  done: number // 已有 thumbhash 的张数
  pending: number // 待处理且缩略图文件存在的张数
  missing: number // 还没算且缩略图文件缺失的张数
  bytes: number // 数据库里 thumbhash 字段占用的字节数（约 36 B / 张）
  skipReason: SkipReason | null // 指定了图库且它停用了占位图时为 'disabled'：补齐 / 重新生成都会跳过，pending 恒为 0
  running: boolean
  run: ThumbhashBackfillRun | null
}

export type ThumbhashBackfillRun = {
  startedAt: string
  finishedAt: string | null
  total: number
  processed: number
  generated: number
  failed: number
  stopped: boolean
  lastError: string | null
}

type Pending = { id: string; thumbAbs: string }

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

function resolveThumbPath(thumbnailKey: string | null): string | null {
  if (!thumbnailKey) return null
  const base = path.resolve(PATHS.THUMBS_BASE_PATH)
  const resolved = path.resolve(base, thumbnailKey)
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null
  return fs.existsSync(resolved) ? resolved : null
}

function scanPending(root?: string | null, mode: ThumbhashBackfillMode = 'fill'): { list: Pending[]; missing: number } {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const cond = mode === 'rebuild' ? '1=1' : `(p.thumbhash IS NULL OR p.thumbhash = '')`
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.thumbnailKey, p.thumbhash
       FROM photos p
       WHERE ${cond} AND ${rootSql}
       ORDER BY (p.dateTaken IS NULL), p.dateTaken DESC, p.id`,
    )
    .all(...args) as { id: string; scanRoot: string | null; thumbnailKey: string | null; thumbhash: string | null }[]

  const allowed = makeCacheAllowed('thumbhash')
  const list: Pending[] = []
  let missing = 0
  for (const r of rows) {
    // 已停用占位图的图库：补齐和重新生成都跳过
    if (!allowed(r.scanRoot ?? null)) continue
    const thumbAbs = resolveThumbPath(r.thumbnailKey)
    if (thumbAbs) list.push({ id: r.id, thumbAbs })
    else if (!r.thumbhash) missing++
  }
  return { list, missing }
}

/** 还没算且缩略图文件存在的照片数；rebuild 时为全部有缩略图的照片数 */
export const countPendingThumbhashes = (root?: string | null, mode: ThumbhashBackfillMode = 'fill') => scanPending(root, mode).list.length

/** 清空指定图库（或不传 root 时全库）的占位图编码（thumbhash） */
export function deleteLibraryThumbhashes(root?: string | null): { clearedPhotos: number; freedBytes: number } {
  const db = getDB()
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const stat = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(p.thumbhash)), 0) AS bytes FROM photos p WHERE p.thumbhash IS NOT NULL AND p.thumbhash != '' AND ${rootSql}`)
    .get(...args) as { n: number; bytes: number }
  const res = db
    .prepare(`UPDATE photos SET thumbhash = NULL WHERE thumbhash IS NOT NULL AND ${rootClause(normRoot, '').sql}`)
    .run(...args)
  return { clearedPhotos: res.changes, freedBytes: stat.bytes }
}

let current: { root: string | null | undefined; run: ThumbhashBackfillRun; done: Promise<ThumbhashBackfillRun> } | null = null
let lastAnyRun: ThumbhashBackfillRun | null = null
const lastRunByScope = new Map<string, ThumbhashBackfillRun>()

export function getThumbhashStatus(root?: string | null): ThumbhashStatus {
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const row = getDB()
    .prepare(
      `SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN p.thumbhash IS NOT NULL AND p.thumbhash != '' THEN 1 ELSE 0 END), 0) AS done,
        COALESCE(SUM(CASE WHEN p.thumbhash IS NOT NULL AND p.thumbhash != '' THEN LENGTH(p.thumbhash) ELSE 0 END), 0) AS bytes
       FROM photos p WHERE ${rootSql}`,
    )
    .get(...args) as { total: number; done: number; bytes: number }
  const { list, missing } = scanPending(normRoot, 'fill')

  const isCurr =
    current !== null &&
    (normRoot === undefined || current.root === undefined || sameRoot(current.root, normRoot))
  const run = isCurr
    ? current!.run
    : normRoot === undefined
      ? lastAnyRun
      : (lastRunByScope.get(scopeKey(normRoot)) ?? null)

  return {
    total: row.total,
    done: row.done,
    pending: list.length,
    missing,
    bytes: row.bytes,
    skipReason: scopeSkipReason('thumbhash', normRoot),
    running: isCurr,
    run,
  }
}

export type ThumbhashBackfillOptions = {
  root?: string | null
  mode?: ThumbhashBackfillMode
  concurrency?: number
  maxItems?: number
  onProgress?: (run: ThumbhashBackfillRun) => void
  signal?: AbortSignal
}

/**
 * 开始从 460px 缩略图补算 thumbhash，返回的 Promise 在做完或被中断后 resolve。
 * 已经在跑时不会重复开始，返回正在跑的那一次。
 */
export function runThumbhashBackfill(opts: ThumbhashBackfillOptions = {}): Promise<ThumbhashBackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: ThumbhashBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = scanPending(normRoot, mode).list.slice(0, opts.maxItems ?? Infinity)
  const run: ThumbhashBackfillRun = {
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
  console.log(`[thumbhash] 开始补算${scope}：待处理 ${run.total} 张`)

  state.done = (async () => {
    try {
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
    const update = getDB().prepare('UPDATE photos SET thumbhash = ? WHERE id = ?')
    let next = 0
    const worker = async () => {
      while (!opts.signal?.aborted && next < queue.length) {
        const item = queue[next++]
        try {
          const hash = await computeThumbHash(item.thumbAbs)
          update.run(hash, item.id)
          run.generated++
        } catch (e: any) {
          run.failed++
          run.lastError = e?.message || String(e)
          console.warn(`[thumbhash] 补算失败 ${item.id}：${run.lastError}`)
        }
        run.processed++
        opts.onProgress?.(run)
        if (run.processed % LOG_EVERY === 0 || run.processed === run.total) {
          console.log(`[thumbhash] ${run.processed}/${run.total}（成功 ${run.generated}，失败 ${run.failed}）`)
        }
        if (PAUSE_MS > 0) await sleep(PAUSE_MS)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? CONCURRENCY) }, worker))
    run.stopped = run.processed < run.total
    console.log(
      run.stopped
        ? `[thumbhash] 已中断${scope}：本次处理 ${run.processed}/${run.total} 张，下次从没做的接着做`
        : `[thumbhash] 补算完成${scope}：本次处理 ${run.processed} 张（成功 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`,
    )
  }
}
