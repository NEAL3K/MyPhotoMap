import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { AiError, deviceOf } from '../ai/client'
import type { AiLibrary } from '../ai/contracts'
import { selection } from '../ai/store'
import { compatible, previewKey, previewModel, ruleKey, rules, score, textKey, unit, type Rule } from './rules'

type Library = Pick<AiLibrary, 'activeModel' | 'encodeText' | 'vector'>
type Row = { photoId: string; indexed: number; failed: number; device: string | null; category: string
  version: string | null; score: number | null; excluded: number }
type Match = { photoId: string; category: string; score: number | null; excluded: boolean }

// 只读当前画廊提供的编号。共用搜图的可见性、版本和模型选择，不为查看标签读取向量。
function inspect(library: Library, ids: string[], categories: Rule[]) {
  const active = library.activeModel('clip')
  const supported = compatible(active)
  const q = selection('clip', active)
  const rows = getDB().prepare(`
    WITH scope AS (
      SELECT p.id photoId, r.payload IS NOT NULL AS "indexed", r.error IS NOT NULL AS failed, r.device
      ${q.sql} AND p.id IN (SELECT value FROM json_each(?))
    )
    SELECT a.*, c.value category, s.version, s.score, e.photoId IS NOT NULL excluded
    FROM scope a CROSS JOIN json_each(?) c
    LEFT JOIN scene_scores s ON s.photoId=a.photoId AND s.category=c.value
    LEFT JOIN scene_exclusions e ON e.photoId=a.photoId AND e.category=c.value
  `).iterate(...q.params, JSON.stringify(ids), JSON.stringify(categories.map(r => r.id))) as Iterable<Row>
  const byId = new Map(categories.map(r => [r.id, { rule: r, version: ruleKey(r) }]))
  const pending = new Map<string, Rule[]>()
  const matches: Match[] = []
  let available = 0, indexed = 0, failed = 0
  for (const row of rows) {
    const { photoId, category, excluded } = row
    const { rule, version } = byId.get(category)!
    const valid = supported && row.indexed && row.device === previewModel.device
    if (rule === categories[0]) {
      indexed += row.indexed
      failed += row.failed
      if (valid) available++
    }
    const mean = valid && row.version === version ? row.score : null
    if (valid && mean === null) {
      if (!pending.has(photoId)) pending.set(photoId, [])
      pending.get(photoId)!.push(rule)
    }
    // 排除跟随照片与类别，不依赖某次模型或规则。旧评分失效时仍能撤掉排除。
    if (excluded || (mean !== null && mean >= rule.threshold)) {
      matches.push({ photoId, category, score: mean, excluded: !!excluded })
    }
  }
  return { supported, indexed, failed, available, pending, matches }
}

export function queryScenes(library: Library, ids: string[]) {
  const { pending, ...state } = inspect(library, ids, rules)
  return { ...state, pending: [...pending.keys()], categories: rules }
}

export function setExclusion(library: Library, ids: string[], category: unknown, excluded: unknown) {
  if (!rules.some(r => r.id === category) || typeof excluded !== 'boolean') {
    throw new ApiError(400, '场景标签无效')
  }
  const db = getDB()
  db.transaction(() => {
    const matches = queryScenes(library, ids).matches.filter(m => m.category === category && m.excluded !== excluded)
    if (matches.length !== ids.length) throw new ApiError(409, '场景标签已变更')
    const change = db.prepare(excluded ? 'INSERT INTO scene_exclusions VALUES (?,?)'
      : 'DELETE FROM scene_exclusions WHERE photoId=? AND category=?')
    for (const id of ids) change.run(id, category)
  })()
}

const encoding = new Map<string, Promise<Float64Array>>()
async function promptVector(library: Library, prompt: string) {
  const db = getDB()
  const cached = db.prepare('SELECT vector FROM scene_prompts WHERE identity=? AND prompt=?').pluck().get(textKey, prompt) as Buffer | undefined
  if (cached && cached.length === previewModel.dimension! * 4) {
    try { return unit(new Float32Array(Uint8Array.from(cached).buffer)) } catch { /* 缓存损坏时只补这一条 */ }
  }
  const running = encoding.get(prompt)
  if (running) return running
  const request = (async () => {
    const text = await library.encodeText(prompt)
    if (!db.open || !compatible(library.activeModel('clip'))) throw new AiError('cancelled')
    if (deviceOf(text) !== previewModel.device) throw new ApiError(409, '当前设备尚未验证场景分类')
    const normalized = unit(text)
    db.prepare('INSERT OR REPLACE INTO scene_prompts VALUES (?,?,?)')
      .run(textKey, prompt, Buffer.from(text.buffer, text.byteOffset, text.byteLength))
    return normalized
  })()
  encoding.set(prompt, request)
  try { return await request } finally { encoding.delete(prompt) }
}

// 仅在明确请求后补齐缺少的类别。每批最多 256 张，不持有跨推理的游标或写事务。
export async function classifyScenes(library: Library, ids: string[], categories = rules) {
  const db = getDB()
  const { pending, supported } = inspect(library, ids, categories)
  if (!supported) throw new ApiError(409, '当前搜图模型尚未验证场景分类')
  if (!pending.size) return 0
  const needed = new Set([...pending.values()].flat())
  const prepared = new Map<Rule, Float64Array[]>()
  for (const rule of needed) {
    const vectors = []
    for (const prompt of rule.prompts) vectors.push(await promptVector(library, prompt))
    prepared.set(rule, vectors)
  }
  if (!db.open || !compatible(library.activeModel('clip'))) throw new AiError('cancelled')
  return db.transaction(() => {
    const saveRule = db.prepare('INSERT OR IGNORE INTO scene_rules VALUES (?,?,?,?,?)')
    const save = db.prepare('INSERT OR REPLACE INTO scene_scores VALUES (?,?,?,?,?)')
    const versions = new Map<Rule, string>()
    for (const rule of needed) {
      const version = ruleKey(rule)
      versions.set(rule, version)
      saveRule.run(version, previewKey, previewModel.device, JSON.stringify(rule.prompts), rule.threshold)
    }
    let changed = 0
    // 可能已换照片、清除索引或由另一窗口完成。重新检查，只使用此刻有效的向量和实际设备。
    for (const [id, missing] of inspect(library, [...pending.keys()], categories).pending) {
      const vector = library.vector(id)
      if (!vector || deviceOf(vector) !== previewModel.device) continue
      const image = unit(vector)
      for (const rule of missing) {
        const texts = prepared.get(rule)
        if (!texts) continue
        const { mean, evidence } = score(image, texts)
        save.run(id, rule.id, versions.get(rule), mean, JSON.stringify(evidence))
        changed++
      }
    }
    return changed
  })()
}
