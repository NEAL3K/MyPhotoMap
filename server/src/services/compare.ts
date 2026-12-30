/**
 * 对照照片：找出内容完全相同的文件和画面相似的照片，供人核对。只读照片文件，不删除、不移动，也不改照片的任何标记。
 *
 * - 按组浏览（browse）：在选定的文件夹里两类都找；没选文件夹不能开始，不会默认查整个图库
 * - 从单张查找（single）：相同文件在所有图库里找（只读大小相同的那几个），画面相似只在选定的文件夹里找
 * - 每种方式只留最近一次的结果（compare_runs），重启后还在。每次读取都重新核对结果里的文件：删了、换了内容的不再列出
 * - 忽略按照片对记录（compare_ignored），同时记下两份文件当时的摘要。照片 id 或路径后来换成别的内容，忽略就不生效
 */
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { createLimiter, mapInOrder } from '../utils/concurrency'
import { ContentError, digestOf, fingerprint, findIdentical, readState, type SameFile, type Unchecked } from './fileContent'
import { filterToSql, validateFilter } from './photoFilter'
import { BATCH_SIZE, embedImages, loadPixels, MODEL_ID, similarState, type Pixels, type SimilarState } from './similarModel'
import { matchPairs, similarGroups, type IndexPair } from './similarPairs'
import { enqueueTask, hasActiveTask, type TaskContext, type TaskInfo } from './tasks'

/** 画面相似一次最多核对这么多张（取最近拍的），多出的不看：第一次约每秒三张 */
export const SIMILAR_LIMIT = 3000
const VECTOR_KEEP_DAYS = 90

/** 模型的两个入口，测试里换成假的 */
export const model = { state: similarState, embed: embedImages }

export type CompareMode = 'browse' | 'single'

type Row = { id: string; path: string }

type RunData = {
  at: string
  folders: string[]
  anchor: string | null
  /** 结果里出现的照片当时的内容 */
  digests: Record<string, string>
  exact: SameFile[][]
  similar: [string, string, number][]
  unchecked: Unchecked[]
  /** 画面相似看了几张、该看几张、超出上限没看几张；没做这一类时为 null */
  seen: { done: number; total: number; skipped: number } | null
  /** 模型出错没做完 */
  similarFailed: boolean
}

// ---------- 范围 ----------

const NOT_IN_TRASH = 'NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId = p.id)'

function rowsIn(folders: string[]): Row[] {
  const { where, params } = filterToSql({ folders }, 'p')
  return getDB()
    .prepare(`SELECT p.id, p.storageKey AS path FROM photos p WHERE ${where} AND ${NOT_IN_TRASH} ORDER BY p.dateTaken DESC, p.id`)
    .all(...params) as Row[]
}

function rowOf(id: string): Row | undefined {
  return getDB().prepare(`SELECT p.id, p.storageKey AS path FROM photos p WHERE p.id = ? AND ${NOT_IN_TRASH}`).get(id) as Row | undefined
}

// ---------- 忽略 ----------

type Ignored = { photoA: string; photoB: string; digestA: string; digestB: string; ignoredAt: string }

const pairKey = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`)

/** 现在记着的忽略；两张照片的内容都和忽略时一样才算数 */
function ignoredLookup(): (a: string, digestA: string, b: string, digestB: string) => boolean {
  const known = new Map((getDB().prepare('SELECT * FROM compare_ignored').all() as Ignored[]).map((r) => [pairKey(r.photoA, r.photoB), r]))
  return (a, digestA, b, digestB) => {
    const r = known.get(pairKey(a, b))
    if (!r) return false
    return a < b ? r.digestA === digestA && r.digestB === digestB : r.digestA === digestB && r.digestB === digestA
  }
}

const readId = (v: unknown): string => {
  if (typeof v !== 'string' || !v) throw new ApiError(400, '请求格式不正确')
  return v
}

/** 忽略一对。digests 是界面上显示的那次结果里的，文件已经变了就不记 */
export async function ignorePair(body: { a?: unknown; b?: unknown; digestA?: unknown; digestB?: unknown }): Promise<void> {
  const a = readId(body.a)
  const b = readId(body.b)
  if (a === b) throw new ApiError(400, '请求格式不正确')
  const [rowA, rowB] = [rowOf(a), rowOf(b)]
  if (!rowA || !rowB) throw new ApiError(404, '照片不存在')
  let now: string[]
  try {
    now = await Promise.all([rowA, rowB].map((r) => digestOf(r.path, { fresh: true })))
  } catch (e) {
    if (e instanceof ContentError) throw new ApiError(409, '文件已更改或无法读取，请重新查找')
    throw e
  }
  // 读文件的时候照片可能被移走或删掉
  if (now[0] !== body.digestA || now[1] !== body.digestB || rowOf(a)?.path !== rowA.path || rowOf(b)?.path !== rowB.path) {
    throw new ApiError(409, '文件已更改或无法读取，请重新查找')
  }
  const [first, second] = a < b ? [[a, now[0]], [b, now[1]]] : [[b, now[1]], [a, now[0]]]
  getDB()
    .prepare('INSERT OR REPLACE INTO compare_ignored (photoA, photoB, digestA, digestB, ignoredAt) VALUES (?, ?, ?, ?, ?)')
    .run(first[0], second[0], first[1], second[1], new Date().toISOString())
}

/** 移回待看 */
export function restorePair(body: { a?: unknown; b?: unknown }): void {
  const [a, b] = [readId(body.a), readId(body.b)].sort()
  const { changes } = getDB().prepare('DELETE FROM compare_ignored WHERE photoA = ? AND photoB = ?').run(a, b)
  if (!changes) throw new ApiError(404, '这一对已不在已忽略里')
}

// ---------- 查找 ----------

export function startCompare(body: { anchor?: unknown; folders?: unknown }): TaskInfo {
  const folders = validateFilter({ folders: body.folders ?? [] }).folders ?? []
  const anchor = body.anchor == null ? null : readId(body.anchor)
  if (anchor && !rowOf(anchor)) throw new ApiError(404, '照片不存在')
  if (!anchor && !folders.length) throw new ApiError(400, '请先选择文件夹')
  if (hasActiveTask('compare')) throw new ApiError(409, '正在查找，请等结束后再试')
  return enqueueTask({ kind: 'compare', target: null, run: (ctx) => runCompare(folders, anchor, ctx) }).task
}

async function runCompare(folders: string[], anchor: string | null, ctx: TaskContext): Promise<Record<string, unknown>> {
  const rows = folders.length ? rowsIn(folders) : []
  const lead = anchor ? rowOf(anchor) : undefined
  if (anchor && !lead) throw new Error('照片不存在')

  const state = folders.length ? await model.state() : 'off'
  const others = state === 'ready' ? rows.filter((r) => r.id !== anchor) : []
  const scope = others.slice(0, SIMILAR_LIMIT)
  const skipped = others.length - scope.length
  if (lead && scope.length) scope.unshift(lead)

  const forExact = lead ? await sameSizeAs(lead) : rows
  const total = forExact.length + scope.length
  let processed = 0
  const step = () => ctx.report(++processed, total)
  ctx.report(0, total)

  let found
  try {
    found = await findIdentical(forExact, { signal: ctx.signal, onRead: step })
  } catch (e) {
    if (ctx.cancelled()) return { cancelled: true } // 相同文件还没查完：留着上一次的结果
    throw e
  }
  const data: RunData = {
    at: new Date().toISOString(), folders, anchor, digests: {}, similar: [], similarFailed: false,
    exact: found.groups.filter((g) => !anchor || g.some((f) => f.id === anchor || f.aliases.includes(anchor))),
    unchecked: found.unchecked, seen: null,
  }

  if (state === 'ready') await findSimilar(data, scope, skipped, ctx, step)

  const paths = new Map([...forExact, ...scope].map((r) => [r.id, r.path]))
  await recordDigests(data, paths)
  saveRun(data, ctx)
  return { cancelled: ctx.cancelled(), mode: anchor ? 'single' : 'browse' }
}

// 单张查相同文件：只看大小一样的，不用读整个图库
async function sameSizeAs(lead: Row): Promise<Row[]> {
  let size: number
  try {
    size = (await readState(lead.path)).size
  } catch {
    return [lead] // 交给后面统一记成无法读取
  }
  const others = getDB()
    .prepare(`SELECT p.id, p.storageKey AS path FROM photos p WHERE p.fileSize = ? AND p.id <> ? AND ${NOT_IN_TRASH} ORDER BY p.id`)
    .all(size, lead.id) as Row[]
  return [lead, ...others]
}

const toVector = (blob: Buffer) => new Float32Array(new Uint8Array(blob).buffer)

async function findSimilar(data: RunData, scope: Row[], skipped: number, ctx: TaskContext, step: () => void): Promise<void> {
  const db = getDB()
  const known = db.prepare('SELECT vector FROM image_vectors WHERE digest = ? AND model = ?').pluck()
  const save = db.prepare('INSERT OR REPLACE INTO image_vectors (digest, model, vector, usedAt) VALUES (?, ?, ?, ?)')
  const touch = db.prepare('UPDATE image_vectors SET usedAt = ? WHERE digest = ? AND model = ?')
  const now = new Date().toISOString()
  const vectors = new Map<string, Float32Array>()
  const queued = new Set<string>()
  const done: { id: string; digest: string }[] = []

  type Prepared = { row: Row; digest?: string; pixels?: Pixels; failure?: Unchecked['reason'] }
  const prepare = async (row: Row): Promise<Prepared> => {
    try {
      const digest = await digestOf(row.path, { signal: ctx.signal })
      if (queued.has(digest)) return { row, digest } // 内容相同的只算一次
      queued.add(digest)
      const blob = known.get(digest, MODEL_ID) as Buffer | undefined
      if (blob) {
        vectors.set(digest, toVector(blob))
        touch.run(now, digest, MODEL_ID)
        return { row, digest }
      }
      try {
        const pixels = await loadPixels(row.path)
        if ((await digestOf(row.path, { signal: ctx.signal })) !== digest) throw new ContentError('changed')
        return { row, digest, pixels }
      } catch (e) {
        queued.delete(digest)
        throw e
      }
    } catch (e) {
      return { row, failure: e instanceof ContentError ? e.reason : 'unreadable' }
    }
  }

  let batch: Required<Pick<Prepared, 'digest' | 'pixels'>>[] = []
  const flush = async () => {
    const ready = batch
    batch = []
    if (!ready.length) return
    const result = await model.embed(ready.map((b) => b.pixels))
    db.transaction(() => ready.forEach(({ digest }, i) => {
      vectors.set(digest, result[i])
      save.run(digest, MODEL_ID, Buffer.from(result[i].buffer, result[i].byteOffset, result[i].byteLength), now)
    }))()
  }

  try {
    for await (const p of mapInOrder(scope, 3, prepare, { ahead: 12, stop: ctx.cancelled })) {
      if (ctx.cancelled()) break
      step()
      if (p.failure) data.unchecked.push({ id: p.row.id, reason: p.failure })
      else {
        done.push({ id: p.row.id, digest: p.digest! })
        if (p.pixels) batch.push({ digest: p.digest!, pixels: p.pixels })
      }
      if (batch.length >= BATCH_SIZE) await flush()
    }
    if (!ctx.cancelled()) await flush()
  } catch (e) {
    console.error('[compare] 画面相似没有做完:', e)
    data.similarFailed = true
  }

  const ready = done.filter((d) => vectors.has(d.digest))
  // 从单张查找时，那一张也占一个位置，但不算在「看了几张」里
  const lead = data.anchor ? ready.find((d) => d.id === data.anchor) : undefined
  data.seen = { done: ready.length - (lead ? 1 : 0), total: Math.max(0, scope.length - (data.anchor ? 1 : 0)), skipped }
  if (data.anchor && !lead) return

  const isIgnored = ignoredLookup()
  // 按组浏览时内容相同的只拿一张去配，副本已经列在「文件完全相同」里；从单张查找时每一张都列，忽略其中一对不影响另一对
  const list = lead ? [lead, ...ready.filter((d) => d !== lead && d.digest !== lead.digest)] : oncePerContent(ready)
  const pairs = await matchPairs(list.map((d) => vectors.get(d.digest)!), {
    anchor: !!lead,
    keep: (i, j) => isIgnored(list[i].id, list[i].digest, list[j].id, list[j].digest),
  })
  data.similar = pairs.map(({ i, j, score }: IndexPair) => [list[i].id, list[j].id, Number(score.toFixed(4))])
}

function oncePerContent<T extends { id: string; digest: string }>(list: T[]): T[] {
  const first = new Map<string, T>()
  for (const d of list) {
    const other = first.get(d.digest)
    if (!other || d.id < other.id) first.set(d.digest, d)
  }
  return [...first.values()]
}

async function recordDigests(data: RunData, paths: Map<string, string>): Promise<void> {
  const ids = new Set([
    ...data.exact.flatMap((g) => g.flatMap((f) => [f.id, ...f.aliases])),
    ...data.similar.flatMap(([a, b]) => [a, b]),
    ...(data.anchor ? [data.anchor] : []),
  ])
  for (const id of ids) {
    try {
      data.digests[id] = await digestOf(paths.get(id)!)
    } catch {
      // 刚被改掉或删掉：没有摘要的照片读取结果时不列
    }
  }
}

function saveRun(data: RunData, ctx: TaskContext): void {
  const db = getDB()
  db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO compare_runs (mode, data) VALUES (?, ?)').run(data.anchor ? 'single' : 'browse', JSON.stringify(data))
    if (ctx.cancelled()) return
    // 照片已不在库里的摘要不用留；很久没用到、也没有照片对应的画面向量一起清掉
    db.exec('DELETE FROM file_digests WHERE path NOT IN (SELECT storageKey FROM photos WHERE storageKey IS NOT NULL)')
    db.prepare('DELETE FROM image_vectors WHERE usedAt < ? AND digest NOT IN (SELECT digest FROM file_digests)')
      .run(new Date(Date.now() - VECTOR_KEEP_DAYS * 86_400_000).toISOString())
  })()
}

// ---------- 读取 ----------

export type CompareView = {
  similar: SimilarState
  similarLimit: number
  ignoredCount: number
  run: {
    at: string
    folders: string[]
    anchor: string | null
    /** 照片 → 内容摘要、同一个文件的其他照片记录 */
    files: Record<string, { digest: string; aliases: string[] }>
    /** 文件组和画面组只传成员。单张查找只列与基准直接匹配的结果。 */
    exact: string[][]
    similar: string[][]
    excluded: [string, string][]
    unchecked: Unchecked[]
    seen: RunData['seen']
    similarFailed: boolean
  } | null
}

const verifySlot = createLimiter(16)

/** 这些照片现在还是不是当时的内容：在库里、不在垃圾桶、文件没变。返回还对得上的，变了的记进 changed */
async function stillSame(digests: Record<string, string>): Promise<{ same: Map<string, string>; changed: Unchecked[] }> {
  const same = new Map<string, string>()
  const changed: Unchecked[] = []
  await Promise.all(Object.entries(digests).map(([id, digest]) => verifySlot(async () => {
    const row = rowOf(id)
    if (!row) return
    try {
      const now = await fingerprint(row.path)
      if (now.digest === digest) same.set(id, now.physical ?? row.path)
      else changed.push({ id, reason: 'changed' })
    } catch (e) {
      changed.push({ id, reason: e instanceof ContentError ? e.reason : 'unreadable' })
    }
  })))
  return { same, changed }
}

export async function compareView(mode: CompareMode, anchor?: string): Promise<CompareView> {
  const saved = getDB().prepare('SELECT data FROM compare_runs WHERE mode = ?').pluck().get(mode) as string | undefined
  const data = saved ? (JSON.parse(saved) as RunData) : null
  const [availability, ignored] = await Promise.all([model.state(), ignoredPairs()])
  const view: CompareView = { similar: availability, similarLimit: SIMILAR_LIMIT, ignoredCount: ignored.length, run: null }
  if (!data || (mode === 'single' && data.anchor !== anchor)) return view

  const { same, changed } = await stillSame(data.digests)
  const files: NonNullable<CompareView['run']>['files'] = {}
  // 已保存的结果可能来自旧版；同时核对当前文件编号，避免单张结果把硬链接列成多份。
  const physical = new Map<string, string>()
  const canonical = new Map<string, string>()
  const ordered = [...same.keys()].sort((a, b) => Number(b === data.anchor) - Number(a === data.anchor) || a.localeCompare(b))
  for (const id of ordered) {
    const key = same.get(id)!
    const other = physical.get(key)
    if (other) files[other].aliases.push(id)
    else {
      physical.set(key, id)
      files[id] = { digest: data.digests[id], aliases: [] }
    }
    canonical.set(id, other ?? id)
  }

  const excluded: [string, string][] = []
  const blocked = new Map<string, Set<string>>()
  const block = (a: string, b: string) => {
    if (!blocked.has(a)) blocked.set(a, new Set())
    blocked.get(a)!.add(b)
  }
  for (const pair of ignored) {
    const a = canonical.get(pair.a)
    const b = canonical.get(pair.b)
    if (!a || !b || a === b || blocked.get(a)?.has(b)) continue
    block(a, b)
    block(b, a)
    excluded.push([a, b])
  }
  // 只隐藏已经没有任何可核对对象的成员，不为同一文件的 N 份副本生成 N × (N - 1) / 2 对。
  const visible = (ids: string[]) => {
    const members = new Set(ids)
    if (data.anchor) {
      const anchor = data.anchor
      if (!members.has(anchor)) return []
      const rest = ids.filter((id) => id !== anchor && !blocked.get(anchor)?.has(id))
      return rest.length ? [anchor, ...rest] : []
    }
    return ids.filter((id) => {
      const skip = blocked.get(id)
      return ids.length > 1 && (!skip || skip.size < ids.length - 1 || ids.some((other) => id !== other && !skip.has(other)))
    })
  }
  const copies = new Map<string, string[]>()
  const exact = data.exact.map((g) => {
    const ids = [...new Set(g.flatMap((f) => [f.id, ...f.aliases].flatMap((id) => canonical.get(id) ?? [])))]
    for (const id of ids) copies.set(id, ids)
    return visible(ids)
  }).filter((ids) => ids.length)
  // 模型按内容只算一次。展示时把已逐字节核实的各份副本都还给这一组。
  const edges: [string, string][] = []
  for (const [left, right] of data.similar) {
    const a = canonical.get(left)
    const b = canonical.get(right)
    if (a && b && a !== b) edges.push([a, b])
  }
  const similar = data.anchor
    ? [visible([...new Set(edges.flat())])].filter((ids) => ids.length)
    : similarGroups(edges).map((group) => {
        const ids = visible([...new Set(group.flatMap((id) => copies.get(id) ?? id))])
        return new Set(ids.map((id) => files[id].digest)).size > 1 ? ids : []
      }).filter((ids) => ids.length)

  const listed = new Set<string>()
  const unchecked = [...data.unchecked, ...changed].filter((u) => {
    if (listed.has(u.id) || !rowOf(u.id)) return false
    listed.add(u.id)
    return true
  })
  view.run = { at: data.at, folders: data.folders, anchor: data.anchor, files, exact, similar, excluded, unchecked, seen: data.seen, similarFailed: data.similarFailed }
  return view
}

export type IgnoredPair = { a: string; b: string; digestA: string; digestB: string; exact: boolean }

/** 已忽略的照片对，最近忽略的在前；照片不在了或内容变了的不列 */
export async function ignoredPairs(): Promise<IgnoredPair[]> {
  const rows = getDB().prepare('SELECT * FROM compare_ignored ORDER BY ignoredAt DESC, photoA, photoB').all() as Ignored[]
  const out = await Promise.all(rows.map(async (r): Promise<IgnoredPair | null> => {
    const checks = await Promise.all([[r.photoA, r.digestA], [r.photoB, r.digestB]].map(([id, digest]) => verifySlot(async () => {
      const row = rowOf(id)
      if (!row) return false
      try {
        return (await digestOf(row.path)) === digest
      } catch {
        return false
      }
    })))
    return checks.every(Boolean) ? { a: r.photoA, b: r.photoB, digestA: r.digestA, digestB: r.digestB, exact: r.digestA === r.digestB } : null
  }))
  return out.filter((x) => x !== null)
}
