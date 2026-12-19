import fs from 'node:fs'
import { getDB } from '../db'
import { isScanning } from './scan'
import { ensureScreenPreview, previewEligibleSql, removeStaleTempPreviews, screenPreviewPath } from './screenPreview'

/**
 * 给已入库的照片补生成屏幕尺寸预览（新扫描的照片在扫描时就生成了）。
 *
 * - 手动触发，不在服务器启动时自动跑：全库要读几十 GB 原图、写几 GB 预览，由主人决定什么时候开始
 * - 可中断、可续跑：是否「还没做」只看数据库里这张照片有没有预览记录和文件，没有别的进度文件。
 *   每张生成完（文件改名到位）才写库，所以随时中断（stop、关服务、断电）都不会留下半成品，再跑一次从没做的接着做
 * - 不阻塞界面：生成在 sharp 的线程池里跑，同时只做 CONCURRENCY 张，张与张之间留一点空隙；扫描进行时让路
 * - 进度只输出到日志，同时能用 getPreviewStatus() 查询（已完成 / 总数 / 占用空间），以后可以接进统一的任务列表
 */

const CONCURRENCY = 2
// 张与张之间的空隙，给界面请求让路
const PAUSE_MS = 40
const LOG_EVERY = 25

export type PreviewStatus = {
  eligible: number // 需要预览的照片数
  done: number // 其中已有预览的
  pending: number // 还没做的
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

/** 需要做的照片：需要预览而没有（记录或文件缺失）的，加上预览已不再需要却还留着的 */
function listPending(): Pending[] {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT p.id, p.previewKey, p.previewUrl,
        ${previewEligibleSql('p')} AS eligible
       FROM photos p
       WHERE ${previewEligibleSql('p')} OR p.previewKey IS NOT NULL
       ORDER BY (p.dateTaken IS NULL), p.dateTaken DESC, p.id`,
    )
    .all() as { id: string; previewKey: string | null; previewUrl: string | null; eligible: number }[]
  const out: Pending[] = []
  for (const r of rows) {
    if (!r.eligible) out.push({ id: r.id }) // 留着的旧预览：ensure 会清掉
    else if (!r.previewKey || !r.previewUrl || !fs.existsSync(screenPreviewPath(r.previewKey))) out.push({ id: r.id })
  }
  return out
}

let current: { run: BackfillRun; stop: boolean; done: Promise<BackfillRun> } | null = null
let lastRun: BackfillRun | null = null

export function getPreviewStatus(): PreviewStatus {
  const row = getDB()
    .prepare(
      `SELECT COUNT(*) AS eligible,
        COALESCE(SUM(CASE WHEN previewKey IS NOT NULL AND previewUrl IS NOT NULL THEN 1 ELSE 0 END), 0) AS done
       FROM photos p WHERE ${previewEligibleSql('p')}`,
    )
    .get() as { eligible: number; done: number }
  const bytes = (getDB().prepare('SELECT COALESCE(SUM(previewSize), 0) AS n FROM photos').get() as { n: number }).n
  return {
    eligible: row.eligible,
    done: row.done,
    pending: row.eligible - row.done,
    bytes,
    running: current !== null,
    run: current?.run ?? lastRun,
  }
}

const mb = (n: number) => (n / 1024 / 1024).toFixed(1)

export type BackfillOptions = {
  concurrency?: number
  // 最多处理这么多张就停（试跑、测试用）
  maxItems?: number
  onProgress?: (run: BackfillRun) => void
  // 外部取消信号（比如统一的任务调度）：每张之间检查，已在生成的几张做完就停
  signal?: AbortSignal
}

/**
 * 开始补生成，返回的 Promise 在做完或被中断后 resolve。已经在跑时不会重复开始，返回正在跑的那一次
 */
export function runPreviewBackfill(opts: BackfillOptions = {}): Promise<BackfillRun> {
  if (current) return current.done
  const queue = listPending().slice(0, opts.maxItems ?? Infinity)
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
  const state = { run, stop: false, done: Promise.resolve(run) }
  current = state

  const t0 = Date.now()
  const before = getPreviewStatus()
  console.log(`[预览] 开始补生成：待处理 ${run.total} 张（需要预览共 ${before.eligible} 张，已有 ${before.done} 张，占用 ${mb(before.bytes)}MB）`)

  state.done = (async () => {
    try {
      await removeStaleTempPreviews()
      await work()
    } finally {
      run.finishedAt = new Date().toISOString()
      lastRun = run
      current = null
    }
    return run
  })()
  return state.done

  async function work() {
    let next = 0
    const worker = async () => {
      while (!state.stop && !opts.signal?.aborted && next < queue.length) {
        // 扫描进行时让路：扫描自己会给新照片生成预览
        while (isScanning() && !state.stop && !opts.signal?.aborted) await sleep(2000)
        if (state.stop || opts.signal?.aborted) break
        const item = queue[next++]
        const r = await ensureScreenPreview(item.id)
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
          const s = getPreviewStatus()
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
        ? `[预览] 已中断：本次处理 ${run.processed}/${run.total} 张，下次从没做的接着做`
        : `[预览] 补生成完成：本次处理 ${run.processed} 张（新生成 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`,
    )
  }
}

/** 请求中断：正在生成的几张做完就停，返回时已经停下 */
export async function stopPreviewBackfill(): Promise<BackfillRun | null> {
  if (!current) return null
  current.stop = true
  return current.done
}
