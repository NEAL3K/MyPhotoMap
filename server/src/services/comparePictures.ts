/**
 * 只读当前生效的 CLIP 索引。分析计划、补齐和模型切换由 AI 服务统一处理。
 * 每份内容只保留少量近邻，新内容与旧内容双向更新；删除时补齐受影响的满额列表。
 */
import { getDB } from '../db'
import { modelKey } from './ai/client'
import { loadFeature, selection } from './ai/store'
import { similarGroups } from './similarPairs'
import type { TaskContext } from './tasks'

type Hit = [string, number]
type Node = { version: string; hits: Hit[] }
export type Graph = { model: string; nodes: Record<string, Node> }
const LIMIT = 8

/**
 * 分数到这条线才列为画面相近，各模型的分数不能通用。只用来决定列不列出来，不代表是同一张照片。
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

export function pictureRows(source: ReturnType<typeof pictureSource>) {
  if (!source) return []
  const q = selection('clip', source.model)
  return getDB().prepare(`SELECT p.id, r.rowid AS row, r.fingerprint AS version ${q.sql}
    AND r.payload IS NOT NULL AND length(r.payload)=? ORDER BY p.id`)
    .all(...q.params, source.dimension * 4) as {id: string; row: number; version: string}[]
}

function insert(hits: Hit[], id: string, score: number) {
  if (hits.length >= LIMIT && hits[LIMIT - 1][1] >= score) return
  let pos = hits.length
  while (pos && hits[pos - 1][1] < score) pos--
  hits.splice(pos, 0, [id, score])
  if (hits.length > LIMIT) hits.pop()
}

/** candidates 里内容相同的几份（groupOf 相同）只用一份去比。识别结果无效、已被清除的跳过，usable 是其余的 */
export async function updatePictures(
  source: NonNullable<ReturnType<typeof pictureSource>>, candidates: ReturnType<typeof pictureRows>,
  groupOf: (id: string) => string, previous: Graph | undefined, ctx: TaskContext,
) {
  const old = previous?.model === source.key ? previous.nodes : {}
  // 按块取出向量，计算时不占用数据库读事务，也不把整个图库的向量常驻内存。
  const read = getDB().prepare('SELECT payload FROM ai_results WHERE rowid=? AND photoId=? AND model=? AND fingerprint=?').pluck()
  const key = modelKey(source.model)
  function vector(r: typeof candidates[number]) {
    const blob = read.get(r.row, r.id, key, r.version) as Buffer | undefined
    if (blob?.length !== source.dimension * 4) return
    const v = new Float32Array(Uint8Array.from(blob).buffer)
    let norm = 0
    for (const x of v) norm += x*x
    if (!Number.isFinite(norm) || norm <= 0) return
    norm = Math.sqrt(norm)
    for (let i = 0; i < v.length; i++) v[i] /= norm
    return v
  }
  let since = performance.now()
  const rest = async () => {
    await new Promise(resolve => setImmediate(resolve))
    ctx.signal.throwIfAborted()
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
    if (old[r.id]?.version !== r.row + ':' + r.version && !vector(r)) continue
    usable.add(r.id)
    const group = groupOf(r.id)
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
  for (let start = 0; start < work.length; start += 128) {
    const batch = work.slice(start, start + 128).flatMap(r => {
      const v = vector(r)
      if (v) return [{ id: r.id, v }]
      gone(r.id)
      return []
    })
    for (let j = 0; j < rows.length; j++) {
      if (performance.now() - since >= 8) {
        ctx.report(start * rows.length + j * Math.min(128, work.length - start), total, 'similar')
        await rest()
      }
      const row = rows[j]
      const b = nodes[row.id] && vector(row)
      if (!b) { gone(row.id); continue }
      for (const { id, v } of batch) {
        if (!nodes[id]) continue
        if (id === row.id || (refresh.has(row.id) && id > row.id)) continue
        let score = 0
        for (let k = 0; k < v.length; k++) score += b[k] * v[k]
        if (score < source.min) continue
        insert(nodes[id].hits, row.id, score)
        // 仅为补齐删除留下的空位而重算时，对方已经有这条边。
        if (refresh.has(row.id) || changed.has(id)) insert(nodes[row.id].hits, id, score)
      }
    }
  }
  if (total) ctx.report(total, total, 'similar')
  const edges = Object.entries(nodes).flatMap(([id, n]) => n.hits.flatMap(([other, score]) => nodes[other] ? [{ id, other, score }] : []))
  edges.sort((a, b) => b.score - a.score)
  return { graph: { model: source.key, nodes }, groups: similarGroups(edges.map(e => [e.id, e.other])), usable }
}
