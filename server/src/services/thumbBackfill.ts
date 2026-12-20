import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { PATHS } from '../config'
import { getDB } from '../db'
import { escapeKey, normalizeKey } from '../utils/keys'
import { generateThumbnail } from './thumbnail'
import { createHeicPreview } from './heic'
import { makeCacheAllowed } from './cacheRules'

/**
 * 缩略图（460px WebP）补齐与重新生成：
 * - 需要读取原图（HEIC 优先用已转换的 JPEG，不存在且原图在时顺手转换）。
 * - 补齐（fill）：仅处理 thumbnailKey 为空或磁盘文件缺失的照片，同时若 thumbhash / miniThumbnail 缺失也一并补齐。
 * - 重新生成（rebuild）：重生成全部照片的 460px 缩略图，并连带刷新平均色、thumbhash 与迷你缩略图，保证派生一致。
 * - 不提供删除功能（相册墙离不开缩略图）。
 */

const CONCURRENCY = 2
const PAUSE_MS = 20
const LOG_EVERY = 50
const IMG_HEIC = 'image/heic'

export type ThumbBackfillMode = 'fill' | 'rebuild'

export type ThumbStatus = {
  total: number
  done: number
  pending: number
  missingSource: number
  bytes: number
  running: boolean
  run: ThumbBackfillRun | null
}

export type ThumbBackfillRun = {
  startedAt: string
  finishedAt: string | null
  total: number
  processed: number
  generated: number
  failed: number
  stopped: boolean
  lastError: string | null
}

type Pending = {
  id: string
  storageKey: string
  thumbnailKey: string
  mimeType: string | null
  hasThumbhash: boolean
  hasMini: boolean
  // 所属图库停用了占位图 / 迷你缩略图时，顺带生成这两项也要跳过
  skipThumbhash: boolean
  skipMini: boolean
  sourceKind: 'original' | 'heic-preview' | 'heic-original'
  sourcePath: string
  heicPreviewPath?: string
}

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

function resolveThumbPath(key: string | null): string | null {
  if (!key) return null
  const p = safeResolve(PATHS.THUMBS_BASE_PATH, normalizeKey(key))
  if (p && fs.existsSync(p)) return p
  const stripped = normalizeKey(key).replace(/^thumbs\//, '')
  const p2 = safeResolve(PATHS.THUMBS_BASE_PATH, stripped)
  if (p2 && fs.existsSync(p2)) return p2
  return null
}

function scanAll(
  root?: string | null,
  mode: ThumbBackfillMode = 'fill',
): { list: Pending[]; done: number; missingSource: number; total: number; bytes: number } {
  const db = getDB()
  const { sql: rootSql, args } = rootClause(normalizeRoot(root), 'p')
  const rows = db
    .prepare(
      `SELECT p.id, p.scanRoot, p.storageKey, p.thumbnailKey, p.mimeType, p.thumbhash, p.miniThumbnailKey, p.miniThumbnailUrl
       FROM photos p
       WHERE ${rootSql}
       ORDER BY (p.dateTaken IS NULL), p.dateTaken DESC, p.id`,
    )
    .all(...args) as {
      id: string
      scanRoot: string | null
      storageKey: string | null
      thumbnailKey: string | null
      mimeType: string | null
      thumbhash: string | null
      miniThumbnailKey: string | null
      miniThumbnailUrl: string | null
    }[]

  const miniAllowed = makeCacheAllowed('mini-thumb')
  const hashAllowed = makeCacheAllowed('thumbhash')
  const heicAllowed = makeCacheAllowed('heic')
  const list: Pending[] = []
  let done = 0
  let missingSource = 0
  let bytes = 0

  for (const r of rows) {
    const rowRoot = r.scanRoot ?? null
    const skipMini = !miniAllowed(rowRoot)
    const skipThumbhash = !hashAllowed(rowRoot)
    const thumbAbs = resolveThumbPath(r.thumbnailKey)
    const exists = !!thumbAbs
    if (exists) {
      done++
      try { bytes += fs.statSync(thumbAbs!).size } catch {}
      if (mode === 'fill') continue
    }
    if (!r.storageKey) {
      if (!exists) missingSource++
      continue
    }
    const normStorage = normalizeKey(r.storageKey)
    const thumbKey = r.thumbnailKey ? normalizeKey(r.thumbnailKey).replace(/^thumbs\//, '') : escapeKey(normStorage) + '.webp'
    const miniAbs = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey)
    // 已停用的项视为「已有」，补齐时不再顺带生成
    const hasMini = skipMini || !!(r.miniThumbnailKey && r.miniThumbnailUrl && miniAbs && fs.existsSync(miniAbs))
    const hasThumbhash = skipThumbhash || !!(r.thumbhash && r.thumbhash !== '')

    if (r.mimeType === IMG_HEIC) {
      const heicPreviewAbs = path.join(PATHS.PREVIEWS_BASE_PATH, escapeKey(normStorage) + '.jpg')
      if (fs.existsSync(heicPreviewAbs)) {
        list.push({ id: r.id, storageKey: normStorage, thumbnailKey: thumbKey, mimeType: r.mimeType, hasThumbhash, hasMini, skipThumbhash, skipMini, sourceKind: 'heic-preview', sourcePath: heicPreviewAbs })
      } else if (heicAllowed(rowRoot) && fs.existsSync(path.normalize(normStorage))) {
        // 已停用 HEIC 转换的图库不会为了做缩略图而转换，只能等预览已存在
        list.push({ id: r.id, storageKey: normStorage, thumbnailKey: thumbKey, mimeType: r.mimeType, hasThumbhash, hasMini, skipThumbhash, skipMini, sourceKind: 'heic-original', sourcePath: path.normalize(normStorage), heicPreviewPath: heicPreviewAbs })
      } else if (!exists) {
        missingSource++
      }
    } else {
      const origAbs = path.normalize(normStorage)
      if (fs.existsSync(origAbs)) {
        list.push({ id: r.id, storageKey: normStorage, thumbnailKey: thumbKey, mimeType: r.mimeType, hasThumbhash, hasMini, skipThumbhash, skipMini, sourceKind: 'original', sourcePath: origAbs })
      } else if (!exists) {
        missingSource++
      }
    }
  }

  return { list, done, missingSource, total: rows.length, bytes }
}

export const countPendingThumbs = (root?: string | null, mode: ThumbBackfillMode = 'fill') => scanAll(root, mode).list.length

let current: { root: string | null | undefined; run: ThumbBackfillRun; done: Promise<ThumbBackfillRun> } | null = null
let lastAnyRun: ThumbBackfillRun | null = null
const lastRunByScope = new Map<string, ThumbBackfillRun>()

export function getThumbStatus(root?: string | null): ThumbStatus {
  const normRoot = normalizeRoot(root)
  const s = scanAll(normRoot, 'fill')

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
    missingSource: s.missingSource,
    bytes: s.bytes,
    running: isCurr,
    run,
  }
}

export type ThumbBackfillOptions = {
  root?: string | null
  mode?: ThumbBackfillMode
  concurrency?: number
  maxItems?: number
  onProgress?: (run: ThumbBackfillRun) => void
  signal?: AbortSignal
}

export function runThumbBackfill(opts: ThumbBackfillOptions = {}): Promise<ThumbBackfillRun> {
  if (current) return current.done
  const normRoot = normalizeRoot(opts.root)
  const mode: ThumbBackfillMode = opts.mode === 'rebuild' ? 'rebuild' : 'fill'
  const queue = scanAll(normRoot, mode).list.slice(0, opts.maxItems ?? Infinity)
  const run: ThumbBackfillRun = {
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
  console.log(`[thumb] 开始${mode === 'rebuild' ? '重新生成' : '补齐'}${scope}：待处理 ${run.total} 张`)

  state.done = (async () => {
    try {
      await fsp.mkdir(PATHS.THUMBS_BASE_PATH, { recursive: true })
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
    const db = getDB()
    const updateThumbOnly = db.prepare(
      `UPDATE photos SET thumbnailKey = ?, thumbnailUrl = ?, thumbnailHash = ? WHERE id = ?`,
    )
    const updateThumbhash = db.prepare(`UPDATE photos SET thumbhash = ? WHERE id = ?`)
    const updateMini = db.prepare(`UPDATE photos SET miniThumbnailKey = ?, miniThumbnailUrl = ? WHERE id = ?`)

    let next = 0
    const worker = async () => {
      while (!opts.signal?.aborted && next < queue.length) {
        const item = queue[next++]
        try {
          let src = item.sourcePath
          if (item.sourceKind === 'heic-original' && item.heicPreviewPath) {
            await createHeicPreview(item.sourcePath, item.heicPreviewPath)
            src = item.heicPreviewPath
          }
          const thumbDest = safeResolve(PATHS.THUMBS_BASE_PATH, item.thumbnailKey)
          if (!thumbDest) throw new Error('缩略图路径无效')
          const g = await generateThumbnail(src)
          await fsp.mkdir(path.dirname(thumbDest), { recursive: true })
          const tmpThumb = `${thumbDest}.${process.pid}.tmp`
          await fsp.writeFile(tmpThumb, g.thumbnailBuffer)
          await fsp.rename(tmpThumb, thumbDest)

          const thumbUrl = `/thumb/${item.thumbnailKey}?v=${g.thumbnailVersion}`
          if (mode === 'rebuild') {
            updateThumbOnly.run(item.thumbnailKey, thumbUrl, g.thumbnailHash, item.id)
            // 连带刷新占位图和迷你缩略图，但所属图库已停用的那一项不碰
            if (!item.skipThumbhash) updateThumbhash.run(g.thumbhash, item.id)
            if (!item.skipMini) {
              const miniDest = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, item.thumbnailKey)
              if (!miniDest) throw new Error('迷你缩略图路径无效')
              await fsp.mkdir(path.dirname(miniDest), { recursive: true })
              const tmpMini = `${miniDest}.${process.pid}.tmp`
              await fsp.writeFile(tmpMini, g.miniThumbnailBuffer)
              await fsp.rename(tmpMini, miniDest)
              updateMini.run(item.thumbnailKey, `/mini-thumb/${item.thumbnailKey}?v=${g.miniThumbnailVersion}`, item.id)
            }
          } else {
            updateThumbOnly.run(item.thumbnailKey, thumbUrl, g.thumbnailHash, item.id)
            if (!item.hasThumbhash) updateThumbhash.run(g.thumbhash, item.id)
            if (!item.hasMini) {
              const miniDest = safeResolve(PATHS.MINI_THUMBS_BASE_PATH, item.thumbnailKey)
              if (miniDest) {
                await fsp.mkdir(path.dirname(miniDest), { recursive: true })
                const tmpMini = `${miniDest}.${process.pid}.tmp`
                await fsp.writeFile(tmpMini, g.miniThumbnailBuffer)
                await fsp.rename(tmpMini, miniDest)
                updateMini.run(item.thumbnailKey, `/mini-thumb/${item.thumbnailKey}?v=${g.miniThumbnailVersion}`, item.id)
              }
            }
          }
          run.generated++
        } catch (e: any) {
          run.failed++
          run.lastError = e?.message || String(e)
          console.warn(`[thumb] 处理失败 ${item.id}：${run.lastError}`)
        }
        run.processed++
        opts.onProgress?.(run)
        if (run.processed % LOG_EVERY === 0 || run.processed === run.total) {
          console.log(`[thumb] ${run.processed}/${run.total}（成功 ${run.generated}，失败 ${run.failed}）`)
        }
        if (PAUSE_MS > 0) await sleep(PAUSE_MS)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? CONCURRENCY) }, worker))
    run.stopped = run.processed < run.total
    console.log(
      run.stopped
        ? `[thumb] 已中断${scope}：本次处理 ${run.processed}/${run.total} 张`
        : `[thumb] 完成${scope}：本次处理 ${run.processed} 张（成功 ${run.generated}，失败 ${run.failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`,
    )
  }
}
