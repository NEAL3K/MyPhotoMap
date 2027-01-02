/**
 * 只读当前生效的 CLIP 索引。分析计划、补齐和模型切换由 AI 服务统一处理。
 * 每份内容只保留少量近邻，新内容与旧内容双向更新；删除时补齐受影响的满额列表。
 */
import { pictureMemoryLimit } from './librarySettings'
import os from 'node:os'
import { getDB } from '../db'
import { modelKey } from './ai/client'
import { loadFeature, eligible } from './ai/store'
import { similarGroups } from './similarPairs'
import type { TaskContext } from './tasks'

type Hit = [string, number]
type Node = { version: string; hits: Hit[] }
export type Graph = { model: string; nodes: Record<string, Node> }
const LIMIT = 8
const MiB = 1024 * 1024

/**
 * 分数到这条线才列为画面相似，各模型的分数不能通用。只用来决定列不列出来，不代表是同一张照片。
 * EmbeddingGemma 2 用 54 张公开照片在 FP16 · 70 上量过：重新压缩、裁到八成、调色、调暗的版本全部在 0.90 以上，
 * 缩到三分之一、裁到六成的约 95%，黑白的有 76%；1,431 对不同的照片只有 4 对到线，都是同一题材。另外几款还没有这样量过
 */
function lineOf(modelName: string) {
  const name = modelName.toLowerCase()
  return name.startsWith('embeddinggemma') ? 0.9 : name.includes('siglip2') ? 0.94 : 0.96
}

/** 正在提供搜图结果的模型。模型或分数线变了就重算近邻 */
export function pictureSource() {
  const model = loadFeature('clip').active
  if (!model?.dimension || model.normalization !== 'l2') return null
  const min = lineOf(model.modelName)
  const identity = modelKey(model)
  return { model, dimension: model.dimension, min, key: JSON.stringify([identity, min, LIMIT]) }
}

type PictureRow = { id: string; root: string | null; row: number; version: string }

export function* picturePages(source: ReturnType<typeof pictureSource>) {
  if (!source) return
  const read = getDB().prepare(`SELECT p.id, p.scanRoot AS root, r.rowid AS row, r.fingerprint AS version
    FROM ai_results r INDEXED BY ai_clip_valid CROSS JOIN photos p ON p.id=r.photoId
    WHERE r.task='clip' AND r.model=? AND r.payload IS NOT NULL AND length(r.payload)=?
      AND r.photoId>? AND ${eligible} ORDER BY r.photoId LIMIT 512`)
  const model = modelKey(source.model)
  let cursor: string | number = -Infinity
  for (;;) {
    const rows = read.all(model, source.dimension * 4, cursor) as PictureRow[]
    yield rows
    if (rows.length < 512) return
    cursor = rows[rows.length - 1].id
  }
}

function insert(hits: Hit[], id: string, score: number, earlier?: Set<string>) {
  if (hits.length >= LIMIT && hits[LIMIT - 1][1] > score) return
  let pos = hits.length
  while (pos) {
    const hit = hits[pos - 1]
    if (hit[1] > score || (hit[1] === score && (!earlier || earlier.has(hit[0])))) break
    pos--
  }
  if (pos === LIMIT) return
  hits.splice(pos, 0, [id, score])
  if (hits.length > LIMIT) hits.pop()
}

/** candidates 里内容相同的几份（groupOf 相同）只用一份去比。识别结果无效、已被清除的跳过，usable 是其余的 */
export async function updatePictures(
  source: NonNullable<ReturnType<typeof pictureSource>>, candidates: PictureRow[],
  groupOf: (id: string) => string, previous: Graph | undefined, ctx: TaskContext,
) {
  const old = previous?.model === source.key ? previous.nodes : {}
  const db = getDB()
  const read = db.prepare('SELECT payload FROM ai_results WHERE rowid=? AND photoId=? AND model=? AND fingerprint=?').pluck()
  const key = modelKey(source.model)
  // 校验时留下第一块向量，重建时按块复用这份预算。
  // 自动档只在任务开始时读取一次可用内存，手动档使用固定上限。每条额外估留视图和索引开销。
  const bytes = source.dimension * 4
  const limit = pictureMemoryLimit()
  const budget = limit ? limit * MiB : Math.min(os.freemem() * 0.05, 1024 * MiB)
  let capacity = Math.min(candidates.length, Math.floor(budget / (bytes + 256)))
  const cache = new Map<string, Float32Array>()
  // 块结束后复用同一批视图。块内失效只能清映射，不能覆盖仍参与比较的向量。
  const slots: Float32Array[] = []
  let used = 0
  function grow() {
    let count = Math.min(capacity - slots.length, Math.max(1, Math.floor(MiB / bytes)))
    while (count > 0) {
      try {
        const slab = new Float32Array(count * source.dimension)
        for (let i = 0; i < count; i++) {
          slots.push(slab.subarray(i * source.dimension, (i + 1) * source.dimension))
        }
        return
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        count = Math.floor(count / 2)
        capacity = slots.length + count
      }
    }
  }
  const scratch = new Float32Array(source.dimension)
  const revision = db.prepare('SELECT total_changes(), * FROM pragma_data_version').raw()
  let stamp = String(revision.get())
  let databaseChanged = false
  function vector(r: typeof candidates[number], retain = true, pinned = false) {
    const cached = cache.get(r.id)
    if (cached) return cached
    const blob = read.get(r.row, r.id, key, r.version) as Buffer | undefined
    if (blob?.length !== source.dimension * 4) return
    if (retain && used === slots.length && used < capacity) grow()
    const keep = retain && used < slots.length
    const v = keep ? slots[used] : pinned ? new Float32Array(source.dimension) : scratch
    new Uint8Array(v.buffer, v.byteOffset, bytes).set(blob)
    let norm = 0
    for (let i = 0; i < v.length; i++) norm += v[i] * v[i]
    if (!Number.isFinite(norm) || norm <= 0) {
      return
    }
    norm = Math.sqrt(norm)
    for (let i = 0; i < v.length; i++) v[i] /= norm
    if (keep) {
      cache.set(r.id, v)
      used++
    }
    return v
  }
  let since = performance.now()
  const rest = async () => {
    await new Promise(resolve => setImmediate(resolve))
    ctx.signal.throwIfAborted()
    // 让出线程时本连接或其他连接可能清除了识别结果，恢复逐行版本检查。
    const current = String(revision.get())
    if (current !== stamp) {
      cache.clear()
      databaseChanged = true
      stamp = current
    }
    since = performance.now()
  }
  const usable = new Set<string>()
  const represented = new Set<string>()
  const rows: typeof candidates = []
  ctx.report(0, candidates.length, 'vectors')
  for (const [index, r] of candidates.entries()) {
    if (performance.now() - since >= 8) {
      ctx.report(index, candidates.length, 'vectors')
      await rest()
    }
    const group = groupOf(r.id)
    if (old[r.id]?.version !== r.row + ':' + r.version && !vector(r, !represented.has(group))) continue
    usable.add(r.id)
    if (represented.has(group)) continue
    represented.add(group)
    rows.push(r)
  }
  const nodes: Record<string, Node> = Object.create(null)
  const changed = new Set<string>()
  for (const r of rows) {
    const version = r.row + ':' + r.version
    nodes[r.id] = { version, hits: [] }
    if (old[r.id]?.version !== version) changed.add(r.id)
  }
  const refresh = new Set(changed)
  for (const { id } of rows) {
    if (changed.has(id)) continue
    const hits = old[id].hits
    const kept = hits.filter(([other]) => nodes[other] && !changed.has(other))
    if (hits.length === LIMIT && kept.length < LIMIT) refresh.add(id)
    else nodes[id].hits = kept
  }

  const work = rows.filter(r => refresh.has(r.id))
  ctx.report(candidates.length, candidates.length, 'vectors')
  const total = work.length * rows.length
  if (total) ctx.report(0, total, 'similar')
  // 计算途中识别结果被清除或重写。别的照片的近邻里留着它，下次更新时才知道要补齐空位。
  const gone = (id: string) => {
    usable.delete(id)
    delete nodes[id]
  }
  const dimension = source.dimension
  // 全部重算时，每张照片按编号从小到大收到其他照片的分数，换块大小不改变同分顺序。
  // 增量合并多个原有的 128 行批次。对每个重算行，早先批次的同分命中先于旧邻居。
  const rebuild = work.length === rows.length
  const legacy = 128
  while (slots.length < Math.min(work.length, capacity)) {
    if (performance.now() - since >= 8) await rest()
    grow()
  }
  const blockSize = rebuild || work.length <= capacity ? Math.max(1, capacity) : Math.max(1, Math.floor(capacity / legacy)) * legacy
  for (let start = 0; start < work.length; start += blockSize) {
    const block = work.slice(start, start + blockSize)
    // 预算连两个旧批次都放不下时，保持原批次和跨批可复用的缓存。
    const rotate = rebuild || blockSize > legacy
    if ((rotate && start) || databaseChanged || (rotate && !rebuild && used &&
      block.some(r => !cache.has(r.id)) && work.length > capacity)) {
      cache.clear()
      used = 0
    }
    // 只有下一批还会复用当前缓存时，才留下逐行扫描的向量。单批增量只保留待重算的照片。
    const retainScanned = !rotate && start + block.length < work.length
    const batch: { id: string; v: Float32Array; index: number }[] = []
    for (const [index, r] of block.entries()) {
      if (performance.now() - since >= 8) await rest()
      const v = vector(r, true, true)
      if (v) batch.push({ id: r.id, v, index })
      else gone(r.id)
    }
    let next = 0
    for (let j = rebuild ? start : 0; j < rows.length; j++) {
      if (performance.now() - since >= 8) {
        ctx.report(start * rows.length + j * block.length, total, 'similar')
        await rest()
      }
      const row = rows[j]
      const refreshing = refresh.has(row.id)
      // 已在先前批次双向比较过的行不必再读。保留原来的同分插入顺序。
      if (!databaseChanged && refreshing && row.id < work[start].id) continue
      const boundary = !rebuild && row === block[next] ? Math.floor(next++ / legacy) * legacy : 0
      const b = nodes[row.id] && vector(row, retainScanned)
      if (!b) { gone(row.id); continue }
      for (let i = 0; i < batch.length; i++) {
        if (i && i % 512 === 0 && performance.now() - since >= 8) {
          ctx.report(start * rows.length + j * block.length + i, total, 'similar')
          await rest()
        }
        const { id, v } = batch[i]
        if (!nodes[id]) continue
        if (refreshing && id >= row.id) break
        let score = 0
        for (let k = 0; k < dimension; k++) score += b[k] * v[k]
        if (score < source.min) continue
        insert(nodes[id].hits, row.id, score)
        // 仅为补齐删除留下的空位而重算时，对方已经有这条边。
        if (refreshing || changed.has(id)) insert(nodes[row.id].hits, id, score, batch[i].index < boundary ? refresh : undefined)
      }
    }
  }
  if (total) ctx.report(total, total, 'similar')
  // 大块计算期间可能清除或替换了先前读出的向量，发布前复核版本，不再读取内容。
  if (databaseChanged) {
    const exists = db.prepare('SELECT 1 FROM ai_results WHERE rowid=? AND photoId=? AND model=? AND fingerprint=? AND length(payload)=?')
    for (const r of rows) {
      if (performance.now() - since >= 8) await rest()
      if (nodes[r.id] && !exists.get(r.row, r.id, key, r.version, dimension * 4)) gone(r.id)
    }
  }
  cache.clear()
  slots.length = 0
  const edges = Object.entries(nodes).flatMap(([id, n]) => n.hits.flatMap(([other, score]) => nodes[other] ? [{ id, other, score }] : []))
  edges.sort((a, b) => b.score - a.score)
  return { graph: { model: source.key, nodes }, groups: similarGroups(edges.map(e => [e.id, e.other])), usable }
}
