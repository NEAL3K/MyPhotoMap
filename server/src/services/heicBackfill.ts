import { listDir, foldFile, deleteCached, unlinkCache, checkSources, type SourceCheck } from './cacheFiles'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB } from '../db'
import { normalizeKey } from '../utils/keys'
import { samePath } from '../utils/folderPath'
import { libraryRootClause as rootClause, libraryScopeKey as scopeKey, resolveRootOpt as normalizeRoot } from './libraryRoot'
const sameRoot = samePath
import { heicPreviewFileName } from '../utils/cacheNames'
import { createHeicPreview } from './heic'
import { invalidateLibraryStorage } from './libraryStorage'
import { getHeicDecodes } from './librarySettings'
import { makeCacheAllowed, scopeSkipReason, type SkipReason } from './cacheRules'
import { TAKEN_SQL } from './photoFilter'

/**
 * HEIC 转换（data/previews/<id>.jpg）补齐、重新生成与删除：
 * - 仅针对 mimeType = 'image/heic' 的照片。
 * - 删除仅移除转换后的 JPEG 文件，不改动原图和数据库照片记录；可随时补齐。
 */

const PAUSE_MS = 20
const LOG_EVERY = 25
const IMG_HEIC = 'image/heic'

export type HeicBackfillMode = 'fill' | 'rebuild'

export type HeicStatus = {
  eligible: number
  done: number
  pending: number
  missingSource: number
  bytes: number
  skipReason: SkipReason | null // 指定了图库且它停用了 HEIC 转换时为 'disabled'：补齐 / 重新转换都会跳过，pending 恒为 0
  running: boolean
  run: HeicBackfillRun | null
}

export type HeicBackfillRun = {
  startedAt: string
  finishedAt: string | null
  total: number
  processed: number
  generated: number
  failed: number
  stopped: boolean
  lastError: string | null
}

type Pending = { id: string; srcAbs: string; destAbs: string }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function previewAbsOf(id: string): string {
  return path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(id))
}

async function scanAll(
  root?: string | null,
  mode: HeicBackfillMode = 'fill',
): Promise<{ list: Pending[]; done: number; missingSource: number; eligible: number; bytes: number }> {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.storageKey
       FROM photos p
       WHERE p.mimeType = ? AND ${rootSql}
       ORDER BY (p.dateTaken IS NULL), ${TAKEN_SQL()} DESC, p.id`,
    )
    .all(IMG_HEIC, ...args) as { id: string; scanRoot: string | null; storageKey: string | null }[]

  const allowed = makeCacheAllowed('heic')
  const list: Pending[] = []
  let done = 0
  let missingSource = 0
  let bytes = 0

  const previews = await listDir(PATHS.PREVIEWS_BASE_PATH, true, rows.map(r => heicPreviewFileName(r.id)))
  const checks: SourceCheck[] = []
  const unavailable = new Set<string>()
  for (const r of rows) {
    if (!r.storageKey) {
      missingSource++
      continue
    }
    const destAbs = previewAbsOf(r.id)
    const exists = previews.has(foldFile(path.basename(destAbs)))
    if (exists) {
      done++
      bytes += previews.get(foldFile(path.basename(destAbs)))!.size
      if (mode === 'fill') continue
    }
    // 已停用 HEIC 转换的图库：补齐和重新转换都跳过
    if (!allowed(r.scanRoot ?? null)) continue
    const srcAbs = path.normalize(normalizeKey(r.storageKey))
    checks.push({ file: srcAbs, root: r.scanRoot, blocked: () => {
      unavailable.add(r.id)
      if (!exists) missingSource++
    } })
    list.push({ id: r.id, srcAbs, destAbs })
  }

  await checkSources(checks)
  return { list: list.filter(item => !unavailable.has(item.id)), done, missingSource, eligible: rows.length, bytes }
}

export const countPendingHeic = async (root?: string | null, mode: HeicBackfillMode = 'fill') => (await scanAll(root, mode)).list.length

export async function deleteLibraryHeicPreviews(root?: string | null): Promise<{ deletedFiles: number; freedBytes: number }> {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(`SELECT p.id FROM photos p WHERE p.mimeType = ? AND p.storageKey IS NOT NULL AND ${rootSql}`)
    .all(IMG_HEIC, ...args) as { id: string }[]

  const result = await deleteCached(rows, r => unlinkCache(previewAbsOf(r.id)))
  if (result.deletedFiles) invalidateLibraryStorage()
  return result
}

let current: { root: string | null | undefined; run: HeicBackfillRun; done: Promise<HeicBackfillRun> } | null = null
const activeRun = () => current?.done
let lastAnyRun: HeicBackfillRun | null = null
const lastRunByScope = new Map<string, HeicBackfillRun>()

export async function getHeicStatus(root?: string | null): Promise<HeicStatus> {
  const normRoot = normalizeRoot(root)
  const s = await scanAll(normRoot, 'fill')

  const isCurr =
    current !== null &&
    (normRoot === undefined || current.root === undefined || sameRoot(current.root, normRoot))
  const run = isCurr
    ? current!.run
    : normRoot === undefined
      ? lastAnyRun
      : (lastRunByScope.get(scopeKey(normRoot)) ?? null)

  return {
    eligible: s.eligible,
    done: s.done,
    pending: s.list.length,
    missingSource: s.missingSource,
    bytes: s.bytes,
    skipReason: scopeSkipReason('heic', normRoot),
    running: isCurr,
    run,
  }
}

export type HeicBackfillOptions = {
  root?: string | null
  mode?: HeicBackfillMode
  concurrency?: number
  maxItems?: number
  onProgress?: (run: HeicBackfillRun) => void
  signal?: AbortSignal
}

export async function runHeicBackfill(opts: HeicBackfillOptions = {}): Promise<HeicBackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: HeicBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = (await scanAll(normRoot, mode)).list.slice(0, opts.maxItems ?? Infinity)
  const active = activeRun()
  if (active) return active
  const run: HeicBackfillRun = {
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
  console.log(`[heic] 开始${mode === 'rebuild' ? '重新转换' : '补齐'}${scope}：待处理 ${run.total} 张`)

  state.done = (async () => {
    try {
      await fsp.mkdir(PATHS.PREVIEWS_BASE_PATH, { recursive: true })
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
        try {
          await createHeicPreview(item.srcAbs, item.destAbs)
          run.generated++
        } catch (e: any) {
          run.failed++
          run.lastError = e?.message || String(e)
          console.warn(`[heic] 转换失败 ${item.id}：${run.lastError}`)
        }
        run.processed++
        opts.onProgress?.(run)
        if (run.processed % LOG_EVERY === 0 || run.processed === run.total) {
          console.log(`[heic] ${run.processed}/${run.total}（成功 ${run.generated}，失败 ${run.failed}）`)
        }
        if (PAUSE_MS > 0) await sleep(PAUSE_MS)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? getHeicDecodes()) }, worker))
    run.stopped = run.processed < run.total
    console.log(
      run.stopped
        ? `[heic] 已中断${scope}：本次处理 ${run.processed}/${run.total} 张`
        : `[heic] 完成${scope}：本次处理 ${run.processed} 张（成功 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`,
    )
  }
}
