import test from 'node:test'
import assert from 'node:assert/strict'
import { useTempHome } from './helpers'

const home = useTempHome()
process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_AI_HOME = home.dir
const { getDB, prepareDB, closeDB } = await import('../src/db')
const { aiLibrary: ai } = await import('../src/services/ai')
const { withDevice } = await import('../src/services/ai/client')
const { photo, saveJob, writeResult } = await import('../src/services/ai/store')
const { addPhotos, createAlbum } = await import('../src/services/albums')
const { previewModel: model, rules, unit, score, compatible } = await import('../src/services/scenes/rules')
const { queryScenes, classifyScenes, setExclusion } = await import('../src/services/scenes')
const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')

function vector(x: number, y = 0, device: string | null = 'cuda') {
  const v = new Float32Array(768)
  v.set([x, y])
  return withDevice(v, device)
}
function index(id: string, v = vector(1), device: string | null = 'cuda') {
  getDB().prepare('INSERT OR IGNORE INTO photos(id,storageKey) VALUES (?,?)').run(id, id + '.jpg')
  writeResult(model, photo(id)!, Buffer.from(v.buffer), null, device)
}
function activate(activeModel = model) {
  saveJob({ task: 'clip', activeModel, model: activeModel, scopes: [], scopeLimited: false, mode: 'on-demand', paused: false, error: null })
}
const calls: string[] = []
const library = { ...ai, async encodeText(text: string) { calls.push(text); return vector(1) } }
test.beforeEach(() => {
  prepareDB()
  getDB().exec('DELETE FROM photos; DELETE FROM scene_exclusions; DELETE FROM scene_prompts; DELETE FROM trash')
  activate()
  calls.length = 0
})
test.after(home.cleanup)

test('相册授权只限制新分类，撤回后保留旧标签、离线排除和恢复', async () => {
  const ids = ['saved', 'pending', 'outside']
  for (const id of ids) index(id)
  const albumId = createAlbum({ name: '测试范围' }).id
  addPhotos(albumId, { ids: ['saved', 'pending'] })
  ai.configure({ task: 'clip', mode: 'on-demand', model, scopes: [{ kind: 'album', albumId }] })
  assert.deepEqual(queryScenes(library, ids).pending.sort(), ['pending', 'saved'])
  assert.equal(await classifyScenes(library, ['saved', 'outside']), 3)
  const db = getDB()
  db.prepare('DELETE FROM albums WHERE id=?').run(albumId)
  const offline = { ...ai, encodeText: async () => { throw new Error('offline') } }
  assert.equal(await classifyScenes(offline, ids), 0)
  const state = queryScenes(offline, ids)
  assert.deepEqual(state.pending, [])
  assert.equal(state.available, 1)
  assert.deepEqual(state.matches.map(m => m.photoId), ['saved', 'saved', 'saved'])
  setExclusion(offline, ['saved'], 'dog', true)
  assert.ok(queryScenes(offline, ids).matches.some(m => m.excluded))
  setExclusion(offline, ['saved'], 'dog', false)
  assert.equal(queryScenes(offline, ids).matches.filter(m => !m.excluded).length, 3)
  assert.equal(db.prepare('SELECT count(*) FROM scene_scores').pluck().get(), 3)
})

test('文字向量返回前撤回最后一个范围，不再给照片评分', async () => {
  index('a')
  const albumId = createAlbum({ name: '撤回范围' }).id
  addPhotos(albumId, { ids: ['a'] })
  ai.configure({ task: 'clip', mode: 'on-demand', model, scopes: [{ kind: 'album', albumId }] })
  const revoke = async (prompt: string) => {
    calls.push(prompt)
    getDB().prepare('DELETE FROM albums WHERE id=?').run(albumId)
    return vector(1)
  }
  assert.equal(await classifyScenes({ ...ai, encodeText: revoke }, ['a']), 0)
  assert.deepEqual(calls, [rules[0].prompts[0]])
  assert.equal(getDB().prepare('SELECT count(*) FROM scene_scores').pluck().get(), 0)
})

test('仅开放经过验证的模型、精度、处理和描述，拒绝非法向量', () => {
  assert.deepEqual(rules.map(r => [r.id, r.prompts.length, r.threshold]),
    [['food', 4, 0.655], ['dog', 2, 0.66], ['boat', 2, 0.665]])
  assert.equal(compatible(null), false)
  for (const mismatch of [{ task: 'ocr' as const }, { modelName: 'embeddinggemma-2-70-q8' }, { revision: 'previous' },
    { preprocessing: 'old' }, { dimension: 512 }, { normalization: 'none' }]) assert.equal(compatible({ ...model, ...mismatch }), false)
  for (const invalid of [vector(0), vector(NaN), vector(Infinity), new Float32Array(1)]) assert.throws(() => unit(invalid))
  assert.deepEqual(score(unit(vector(2)), [unit(vector(20)), unit(vector(0, 0.1))]), { mean: 0.5, evidence: [1, 0] })
})

test('只处理指定的可用索引，支持多标签、拒识、等于阈值、记录依据、重启停服与增量分类', async () => {
  index('positive')
  index('other', vector(-1))
  index('later')
  index('unknown', vector(1), null)
  index('different', vector(1), 'unverified')
  index('failed')
  writeResult(model, photo('failed')!, null, 'image')
  const ids = ['positive', 'other', 'unknown', 'different', 'failed', 'missing']
  const before = queryScenes(library, ids)
  assert.deepEqual([before.available, before.indexed, before.failed, before.matches.length], [2, 4, 1, 0])
  assert.equal(await classifyScenes(library, ['unknown', 'different', 'failed']), 0)
  assert.deepEqual(calls, [])
  await Promise.all([classifyScenes(library, ids), classifyScenes(library, ids)])
  assert.deepEqual(calls, rules.flatMap(r => r.prompts))
  assert.ok(calls.every(t => !t.includes('task:')))
  const rows = queryScenes(library, ids)
  assert.equal(rows.matches.length, 3)
  assert.ok(rows.matches.every(r => r.photoId === 'positive' && r.score === 1))
  const db = getDB()
  assert.equal(db.prepare('SELECT count(*) FROM scene_scores').pluck().get(), 6)
  assert.equal(db.prepare("SELECT evidence FROM scene_scores WHERE photoId='positive' AND category='dog'").pluck().get(), '[1,1]')
  db.prepare("UPDATE scene_scores SET score=? WHERE photoId='positive' AND category='dog'").run(rules[1].threshold)
  assert.equal(queryScenes(library, ids).matches.length, 3)
  db.prepare("UPDATE scene_scores SET score=score-0.000001 WHERE photoId='positive' AND category='dog'").run()
  assert.equal(queryScenes(library, ids).matches.length, 2)
  closeDB()
  prepareDB()
  const offline = { ...ai, encodeText: async () => { throw new Error('offline') } }
  assert.equal(queryScenes(offline, ids).matches.length, 2)
  assert.equal(await classifyScenes(offline, ids), 0)
  assert.equal(await classifyScenes(offline, ['later']), 3)
  const changed = rules.map(r => r.id === 'food' ? { ...r, threshold: 0.9 } : r)
  assert.equal(await classifyScenes(offline, ['positive'], changed), 1)
  assert.deepEqual(queryScenes(offline, ['positive']).pending, ['positive'])
  changed[0] = { ...changed[0], prompts: [...changed[0].prompts, 'new'] }
  await assert.rejects(classifyScenes(offline, ['positive'], changed), /offline/)
  assert.equal(await classifyScenes(library, ['positive'], changed), 1)
  assert.deepEqual(calls.slice(8), ['new'])
})

test('已验证的三种实际设备可交叉使用文字缓存，停服后仍保留每次推理的设备', async () => {
  const ids = ['cpu', 'directml', 'cuda']
  for (const device of ids) index(device, vector(1), device)
  // 配置设备和上次执行器均不代表这批文字的执行器。
  activate({ ...model, device: 'cpu', actualDevice: 'cuda' })
  let n = 0
  const mixed = { ...ai, encodeText: async () => vector(1, 0, ids[n++ % ids.length]) }
  assert.equal(await classifyScenes(mixed, ['cpu']), 3)
  assert.equal(n, 8)
  const offline = { ...ai, encodeText: async () => { throw new Error('offline') } }
  assert.equal(await classifyScenes(offline, ids), 6)
  assert.equal(queryScenes(offline, ids).matches.length, 9)
  const evidence = getDB().prepare(`
    SELECT DISTINCT r.device FROM scene_scores s JOIN scene_rules r ON r.version=s.version
    WHERE s.category='dog'
  `).pluck().all()
  assert.deepEqual(evidence, ['directml,cuda'])
  assert.equal(await classifyScenes(offline, ids), 0)
})

test('文字推理设备未知、未经验证、结果损坏或切换中的模型均不会污染缓存', async () => {
  index('a')
  for (const v of [vector(1, 0, null), vector(1, 0, 'unverified'), vector(0)]) {
    await assert.rejects(classifyScenes({ ...ai, encodeText: async () => v }, ['a']))
  }
  const next = { ...model, modelName: 'embeddinggemma-2-70-q8' }
  await assert.rejects(classifyScenes({ ...ai, encodeText: async () => { activate(next); return vector(1) } }, ['a']))
  await assert.rejects(classifyScenes(library, ['a']), { status: 409 })
  assert.equal(getDB().prepare('SELECT count(*) FROM scene_prompts').pluck().get(), 0)
  assert.deepEqual(queryScenes(library, ['a']).matches, [])
  activate()
  const clear = async () => { getDB().exec('DELETE FROM ai_results'); return vector(1) }
  assert.equal(await classifyScenes({ ...ai, encodeText: clear }, ['a']), 0)
  assert.equal(getDB().prepare('SELECT count(*) FROM scene_scores').pluck().get(), 0)
})

test('批量纠正原子生效，垃圾桶、内容变更、换模型、局部清除和重算都不丢排除', async () => {
  index('a')
  index('b')
  const ids = ['a', 'b']
  const db = getDB()
  await classifyScenes(library, ids)
  assert.throws(() => setExclusion(library, ['a', 'missing'], 'dog', true))
  assert.throws(() => setExclusion(library, ids, 'restaurant', true))
  assert.equal(db.prepare('SELECT count(*) FROM scene_exclusions').pluck().get(), 0)
  setExclusion(library, ids, 'dog', true)
  const count = () => queryScenes(library, ids).matches.filter(m => m.excluded).length
  assert.equal(count(), 2)
  db.exec("INSERT INTO trash(photoId,addedAt) VALUES ('a','now')")
  assert.equal(count(), 1)
  db.exec("DELETE FROM trash; UPDATE photos SET width=55 WHERE id='a'")
  assert.equal(count(), 2)
  assert.equal(db.prepare('SELECT count(*) FROM scene_scores').pluck().get(), 3)
  activate({ ...model, revision: 'new' })
  assert.ok(queryScenes(library, ids).matches.every(m => m.excluded && m.score === null))
  activate()
  ai.clear('clip', [{ kind: 'library', root: null }])
  assert.equal(db.prepare('SELECT count(*) FROM scene_scores').pluck().get(), 0)
  assert.equal(count(), 2)
  index('a')
  await classifyScenes(library, ids)
  assert.equal(count(), 2)
  setExclusion(library, ids, 'dog', false)
  assert.equal(count(), 0)
  assert.equal(queryScenes(library, ['a']).matches.length, 3)
  setExclusion(library, ['a'], 'dog', true)
  db.exec("DELETE FROM photos WHERE id='a'; INSERT INTO deleted_photos(photoId,deletedAt) VALUES('a','2000-01-01')")
  assert.equal(purgeDeletedPhotos(), 1)
  assert.equal(db.prepare('SELECT count(*) FROM scene_exclusions').pluck().get(), 0)
})
