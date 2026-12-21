import fs from 'node:fs'
import { getDB } from '../db'
import { normalizeKey } from '../utils/keys'
import { ensureScreenPreview, previewEligibleSql, removeScreenPreview, removeStaleTempPreviews, screenPreviewPath } from './screenPreview'
import { invalidateLibraryStorage } from './libraryStorage'
import { makeCacheAllowed, scopeSkipReason, type SkipReason } from './cacheRules'

/**
 * 给已入库的照片补生成屏幕尺寸预览（新扫描的照片在扫描时就生成了）。
 *
 * - 手动触发，不在服务器启动时自动跑：全库要读几十 GB 原图、写几 GB 预览，由主人决定什么时候开始
 * - 可中断、可续跑：是否「还没做」只看数据库里这张照片有没有预览记录和文件，没有别的进度文件。
 *   每张生成完（文件改名到位）才写库，所以随时中断（stop、关服务、断电）都不会留下半成品，再跑一次从没做的接着做
 * - 不阻塞界面：生成在 sharp 的线程池里跑，同时只做 CONCURRENCY 张，张与张之间留一点空隙
 * - 服务器里由统一的后台任务调用（previewTask.ts）：进度、取消、排队都在任务列表里，读盘的任务（扫描、预览补生成）一次只跑一个。
 *   命令行脚本直接调用，不经过服务器；进度输出到日志，也能用 getPreviewStatus() 查询（已完成 / 总数 / 占用空间）
 */

const CONCURRENCY = 2
// 张与张之间的空隙，给界面请求让路
const PAUSE_MS = 40
const LOG_EVERY = 25

export type PreviewStatus = {
  eligible: number // 需要预览的照片数
  done: number // 其中已有预览的
  pending: number // 还没做的，且会被补生成 / 重新生成处理的（「查看时生成」和停用的图库不计入）
  skipReason: SkipReason | null // 指定了图库且它是「查看时生成」/「停用」时为 'on-demand' / 'off'：补齐 / 重新生成都跳过，pending 恒为 0
  bytes: number // 预览文件占用的空间（字节）
  running: boolean
  run: BackfillRun | null // 最近一次（或正在进行的）补生成
}

export type BackfillRun = {
  startedAt: string
  finishedAt: string | null
  total: number // 本次要处理的张数
  processed: number
  generated: number
  failed: number
  stopped: boolean // 被中断（stop 或 maxItems 到了），没有做完
  lastError: string | null
}

type Pending = { id: string }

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

export type PreviewBackfillMode = 'fill' | 'rebuild'

/** 还没做的照片数（需要预览而没有的，加上预览已不再需要却还留着的）；可按图库 root 过滤 */
export const countPendingPreviews = (root?: string | null, mode: PreviewBackfillMode = 'fill') => listPending(root, mode).length

/** 需要做的照片：fill 只处理缺少或失效的；rebuild 处理全部满足门槛的及残留旧预览；「查看时生成」和停用的图库一律跳过 */
function listPending(root?: string | null, mode: PreviewBackfillMode = 'fill'): Pending[] {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.previewKey, p.previewUrl,
        ${previewEligibleSql('p')} AS eligible
       FROM photos p
       WHERE (${previewEligibleSql('p')} OR p.previewKey IS NOT NULL) AND ${rootSql}
       ORDER BY (p.dateTaken IS NULL), p.dateTaken DESC, p.id`,
    )
    .all(...args) as { id: string; scanRoot: string | null; previewKey: string | null; previewUrl: string | null; eligible: number }[]
  const allowed = makeCacheAllowed('preview')
  const out: Pending[] = []
  for (const r of rows) {
    if (!allowed(r.scanRoot ?? null)) continue
    if (!r.eligible) out.push({ id: r.id }) // 留着的旧预览：ensure 会清掉
    else if (mode === 'rebuild') out.push({ id: r.id })
    else if (!r.previewKey || !r.previewUrl || !fs.existsSync(screenPreviewPath(r.previewKey))) out.push({ id: r.id })
  }
  return out
}

let current: { root: string | null | undefined; run: BackfillRun; done: Promise<BackfillRun> } | null = null
let lastAnyRun: BackfillRun | null = null
const lastRunByScope = new Map<string, BackfillRun>()

export function getPreviewStatus(root?: string | null): PreviewStatus {
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const perRoot = getDB()
    .prepare(
      `SELECT p.scanRoot AS root, COUNT(*) AS eligible,
        COALESCE(SUM(CASE WHEN previewKey IS NOT NULL AND previewUrl IS NOT NULL THEN 1 ELSE 0 END), 0) AS done
       FROM photos p WHERE ${previewEligibleSql('p')} AND ${rootSql}
       GROUP BY p.scanRoot`,
    )
    .all(...args) as { root: string | null; eligible: number; done: number }[]
  const allowed = makeCacheAllowed('preview')
  const row = { eligible: 0, done: 0, pending: 0 }
  for (const r of perRoot) {
    row.eligible += r.eligible
    row.done += r.done
    // 「查看时生成」和停用的图库不会被补生成，不算「还差」
    if (allowed(r.root ?? null)) row.pending += r.eligible - r.done
  }
  const bytes = (
    getDB()
      .prepare(`SELECT COALESCE(SUM(previewSize), 0) AS n FROM photos p WHERE p.previewKey IS NOT NULL AND ${rootSql}`)
      .get(...args) as { n: number }
  ).n

  const isCurr =
    current !== null &&
    (normRoot === undefined || current.root === undefined || sameRoot(current.root, normRoot))
  const run = isCurr
    ? current!.run
    : normRoot === undefined
      ? lastAnyRun
      : (lastRunByScope.get(scopeKey(normRoot)) ?? null)

  return {
    eligible: row.eligible,
    done: row.done,
    pending: row.pending,
    skipReason: scopeSkipReason('preview', normRoot),
    bytes,
    running: isCurr,
    run,
  }
}

const mb = (n: number) => (n / 1024 / 1024).toFixed(1)

export type BackfillOptions = {
  // 只给这一个图库补生成（null 表示未归属图库）；不传时处理全库
  root?: string | null
  mode?: PreviewBackfillMode
  concurrency?: number
  // 最多处理这么多张就停（试跑、测试用）
  maxItems?: number
  onProgress?: (run: BackfillRun) => void
  // 取消信号（后台任务被取消、命令行 Ctrl+C）：每张之间检查，已在生成的几张做完就停
  signal?: AbortSignal
}

/**
 * 删除指定图库（或不传 root 时全库）已生成的高像素图片预览文件并清空数据库字段
 */
export function deleteLibraryPreviews(root?: string | null): { deletedFiles: number; freedBytes: number } {
  const db = getDB()
  const normRoot = normalizeRoot(root)
  const { sql: rootSql, args } = rootClause(normRoot, 'p')
  const rows = db
    .prepare(`SELECT id, previewKey, previewSize FROM photos p WHERE p.previewKey IS NOT NULL AND ${rootSql}`)
    .all(...args) as { id: string; previewKey: string; previewSize: number | null }[]

  let deletedFiles = 0
  let freedBytes = 0
  const clear = db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = NULL, previewLastViewedAt = NULL WHERE id = ?')
  db.transaction(() => {
    for (const r of rows) {
      let size = Number(r.previewSize ?? 0)
      if (size <= 0) {
        try {
          size = fs.statSync(screenPreviewPath(r.previewKey)).size
        } catch {
          size = 0
        }
      }
      if (removeScreenPreview(r.previewKey)) {
        deletedFiles++
        freedBytes += size
      }
      clear.run(r.id)
    }
  })()
  if (rows.length > 0) invalidateLibraryStorage()
  return { deletedFiles, freedBytes }
}

/**
 * 开始补生成，返回的 Promise 在做完或被中断后 resolve。已经在跑时不会重复开始，返回正在跑的那一次
 */
export function runPreviewBackfill(opts: BackfillOptions = {}): Promise<BackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: PreviewBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = listPending(normRoot, mode).slice(0, opts.maxItems ?? Infinity)
  const run: BackfillRun = {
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
  const before = getPreviewStatus(normRoot)
  console.log(`[预览] 开始补生成${scope}：待处理 ${run.total} 张（需要预览共 ${before.eligible} 张，已有 ${before.done} 张，占用 ${mb(before.bytes)}MB）`)

  state.done = (async () => {
    try {
      await removeStaleTempPreviews()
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
    let next = 0
    const worker = async () => {
      while (!opts.signal?.aborted && next < queue.length) {
        const item = queue[next++]
        const r = await ensureScreenPreview(item.id, { force: mode === 'rebuild', batch: true })
        run.processed++
        if (r.status === 'generated') run.generated++
        else if (r.status === 'error') {
          run.failed++
          run.lastError = r.error
          console.warn(`[预览] 生成失败 ${item.id}：${r.error}`)
        }
        opts.onProgress?.(run)
        if (run.processed % LOG_EVERY === 0 || run.processed === run.total) {
          const sec = (Date.now() - t0) / 1000
          const s = getPreviewStatus(normRoot)
          console.log(
            `[预览] ${run.processed}/${run.total}（新生成 ${run.generated}，失败 ${run.failed}），` +
              `平均 ${((sec / run.processed) * 1000).toFixed(0)}ms/张，共有 ${s.done}/${s.eligible} 张，占用 ${mb(s.bytes)}MB`,
          )
        }
        await sleep(PAUSE_MS)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? CONCURRENCY) }, worker))
    run.stopped = run.processed < run.total
    console.log(
      run.stopped
        ? `[预览] 已中断${scope}：本次处理 ${run.processed}/${run.total} 张，下次从没做的接着做`
        : `[预览] 补生成完成${scope}：本次处理 ${run.processed} 张（新生成 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`,
    )
  }
}
