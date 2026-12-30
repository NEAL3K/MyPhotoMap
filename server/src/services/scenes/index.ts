import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { AiError, deviceOf } from '../ai/client'
import type { AiLibrary } from '../ai/contracts'
import { analysisScopes, loadJob, scopeSql, selection } from '../ai/store'
import { cacheDevices, compatible, previewKey, previewModel, ruleKey, rules, score, textKey, unit, verifiedDevice, type Rule } from './rules'

type Library = Pick<AiLibrary, 'activeModel' | 'encodeText' | 'vector'>
type Row = { photoId: string; indexed: number; failed: number; device: string | null; category: string; allowed: number
  version: string | null; score: number | null; excluded: number }
type Match = { photoId: string; category: string; score: number | null; excluded: boolean }

// 只读当前画廊提供的编号。共用搜图的可见性、版本和模型选择，不为查看标签读取向量。
function inspect(library: Library, ids: string[], categories: Rule[]) {
  const active = library.activeModel('clip')
  const supported = compatible(active)
  const q = selection('clip', active)
  // 授权只限制新增评分，不能把范围外已有的标签或人工排除一起过滤掉。
  const job = loadJob('clip')
  const allowed = scopeSql(job.mode !== 'off' && !job.paused && compatible(job.model) ? analysisScopes(job) : [])
  const rows = getDB().prepare(`
    WITH scope AS (
      SELECT p.id photoId, r.payload IS NOT NULL AS "indexed", r.error IS NOT NULL AS failed, r.device,
        (${allowed.where}) AS allowed
      ${q.sql} AND p.id IN (SELECT value FROM json_each(?))
    )
    SELECT a.*, c.value category, s.version, s.score, e.photoId IS NOT NULL excluded
    FROM scope a CROSS JOIN json_each(?) c
    LEFT JOIN scene_scores s ON s.photoId=a.photoId AND s.category=c.value
    LEFT JOIN scene_exclusions e ON e.photoId=a.photoId AND e.category=c.value
  `).iterate(...allowed.params, ...q.params, JSON.stringify(ids), JSON.stringify(categories.map(r => r.id))) as Iterable<Row>
  // 规则保存各条描述的实际设备。同一设备时仅记一次，兼容已有 CUDA 缓存。
  const devices = getDB().prepare('SELECT DISTINCT device FROM scene_rules WHERE model=?').pluck().all(previewKey) as string[]
  const byId = new Map(categories.map(rule => {
    const versions = new Set<string>()
    for (const key of devices) {
      const list = key.split(',')
      if ((list.length === 1 || list.length === rule.prompts.length) && list.every(verifiedDevice)) versions.add(ruleKey(rule, key))
    }
    return [rule.id, { rule, versions }]
  }))
  const pending = new Map<string, Rule[]>()
  const unavailable = new Set<string>()
  const matches: Match[] = []
  let available = 0, indexed = 0, failed = 0
  for (const row of rows) {
    const { photoId, category, excluded } = row
    const { rule, versions } = byId.get(category)!
    const valid = supported && row.indexed && verifiedDevice(row.device)
    if (rule === categories[0]) {
      indexed += row.indexed
      failed += row.failed
      if (valid) available++
    }
    const mean = valid && row.version && versions.has(row.version) ? row.score : null
    if (valid && mean === null) {
      if (!row.allowed) unavailable.add(photoId)
      else {
        if (!pending.has(photoId)) pending.set(photoId, [])
        pending.get(photoId)!.push(rule)
      }
    }
    // 排除跟随照片与类别，不依赖某次模型或规则。旧评分失效时仍能撤掉排除。
    if (excluded || (mean !== null && mean >= rule.threshold)) {
      matches.push({ photoId, category, score: mean, excluded: !!excluded })
    }
  }
  return { supported, indexed, failed, available: available - unavailable.size, pending, matches }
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

type Text = { vector: Float64Array; device: string }
const encoding = new Map<string, Promise<Text>>()
async function promptVector(library: Library, prompt: string, canStart: () => boolean) {
  const db = getDB()
  const read = db.prepare('SELECT vector FROM scene_prompts WHERE identity=? AND prompt=?').pluck()
  for (const device of cacheDevices) {
    const cached = read.get(textKey(device), prompt) as Buffer | undefined
    if (!cached || cached.length !== previewModel.dimension! * 4) continue
    try { return { vector: unit(new Float32Array(Uint8Array.from(cached).buffer)), device } } catch { /* 忽略损坏的缓存 */ }
  }
  const running = encoding.get(prompt)
  if (running) return running
  if (!canStart()) return null
  const request = (async () => {
    const text = await library.encodeText(prompt)
    if (!db.open || !compatible(library.activeModel('clip'))) throw new AiError('cancelled')
    const device = deviceOf(text)
    if (!verifiedDevice(device)) throw new ApiError(409, '当前设备尚未验证场景分类')
    const normalized = unit(text)
    db.prepare('INSERT OR REPLACE INTO scene_prompts VALUES (?,?,?)')
      .run(textKey(device), prompt, Buffer.from(text.buffer, text.byteOffset, text.byteLength))
    return { vector: normalized, device }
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
  // 首次补文字可能跨多次请求。重新检查授权，不再启动无用的推理，写分前再查一次。
  const requested = [...pending.keys()]
  const remaining = () => inspect(library, requested, categories).pending
  const canStart = () => remaining().size > 0
  const needed = new Set([...pending.values()].flat())
  const prepared = new Map<Rule, Text[]>()
  for (const rule of needed) {
    const vectors = []
    for (const prompt of rule.prompts) {
      const text = await promptVector(library, prompt, canStart)
      if (!text) return 0
      vectors.push(text)
    }
    prepared.set(rule, vectors)
  }
  if (!db.open || !compatible(library.activeModel('clip'))) throw new AiError('cancelled')
  return db.transaction(() => {
    const current = remaining()
    if (!current.size) return 0
    const saveRule = db.prepare('INSERT OR IGNORE INTO scene_rules VALUES (?,?,?,?,?)')
    const save = db.prepare('INSERT OR REPLACE INTO scene_scores VALUES (?,?,?,?,?)')
    const versions = new Map<Rule, string>()
    for (const rule of needed) {
      const devices = prepared.get(rule)!.map(t => t.device)
      const key = new Set(devices).size === 1 ? devices[0] : devices.join(',')
      const version = ruleKey(rule, key)
      versions.set(rule, version)
      saveRule.run(version, previewKey, key, JSON.stringify(rule.prompts), rule.threshold)
    }
    let changed = 0
    // 可能已换照片、清除索引或由另一窗口完成。重新检查，只使用此刻有效的向量和实际设备。
    for (const [id, missing] of current) {
      const vector = library.vector(id)
      if (!vector || !verifiedDevice(deviceOf(vector))) continue
      const image = unit(vector)
      for (const rule of missing) {
        const texts = prepared.get(rule)
        if (!texts) continue
        const { mean, evidence } = score(image, texts.map(t => t.vector))
        save.run(id, rule.id, versions.get(rule), mean, JSON.stringify(evidence))
        changed++
      }
    }
    return changed
  })()
}
