import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import sharp from 'sharp'
import type { AiModel, AiScope } from '../src/services/ai/contracts'
import { useTempHome } from './helpers'

const home = useTempHome()
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = home.dir
process.env.PHOTOMAP_AI_TOKEN = randomUUID()
const { prepareDB, getDB, currentDatabaseId } = await import('../src/db')
const { aiLibrary, modelKey } = await import('../src/services/ai')
const { createFinder, fillPhotos, listMissing, previewFind } = await import('../src/services/ai/findPhotos')
const { planJob, loadJob, saveJob, photo, writeResult } = await import('../src/services/ai/store')
const { changeAiRoot } = await import('../src/services/ai/schema')
const { createAlbum, deleteAlbum } = await import('../src/services/albums')

const model: AiModel = { task: 'clip', modelName: 'test', revision: 'one', preprocessing: 'rgb',
  dimension: 2, normalization: 'l2', device: 'cpu', ready: true }
const root = home.dir.replaceAll('\\', '/') + '/selected'
const other = root + '-other'
let predictions = 0
let onPredict: (() => void) | undefined
const service = createServer((req, res) => {
  if (req.url === '/ping') return res.end('pong')
  if (req.url === '/v1/capabilities') return res.end(JSON.stringify({
    protocolVersion: 1, serviceVersion: '1', features: ['clip'], models: [model],
  }))
  req.resume()
  predictions++
  onPredict?.()
  res.end(JSON.stringify({ imageWidth: 36, imageHeight: 24, clip: '[1,0]' }))
})
test.before(async () => {
  prepareDB()
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  const addr = service.address()
  assert(addr && typeof addr === 'object')
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:' + addr.port
  for (const folder of [root, other]) {
    mkdirSync(folder)
    for (const id of folder === root ? ['selected'] : ['indexed', 'failed', 'fill', 'reference']) {
      const file = folder + '/' + id + '.jpg'
      await sharp({ create: { width: 36, height: 24, channels: 3, background: 'red' } }).jpeg().toFile(file)
      const stat = statSync(file)
      getDB().prepare('INSERT INTO photos(id,storageKey,scanRoot,fileSize,lastModified,city) VALUES (?,?,?,?,?,?)')
        .run(id, file, folder, stat.size, stat.mtime.toISOString(), folder === root ? '山城' : '海城')
    }
  }
})
test.after(async () => {
  service.closeAllConnections()
  service.close()
  await home.cleanup()
})
test.beforeEach(() => {
  getDB().exec('DELETE FROM ai_results; DELETE FROM ai_scopes; DELETE FROM ai_jobs')
  writeResult(model, photo('indexed')!, Buffer.from(new Float32Array([1, 0]).buffer), null)
  writeResult(model, photo('failed')!, null, 'image')
  predictions = 0
  onPredict = undefined
})

const filter = { cities: ['海城'] }
const configure = (mode: 'eager' | 'on-demand', scopes: AiScope[]) =>
  saveJob(planJob({ task: 'clip', mode, model, scopes }))

async function checkClosedScope() {
  const db = currentDatabaseId()!
  const find = createFinder(aiLibrary)
  const coverage = previewFind(db, filter)
  const outside = listMissing(db, filter, 'outside', 1)
  const failures = listMissing(db, filter, 'failedOutside', 1)
  const cached = await find(db, filter, { kind: 'photo', photoId: 'indexed' })
  const fill = await fillPhotos(aiLibrary, db, filter, modelKey(model), ['fill', 'failed'], 2, () => false)
  const reference = await find(db, filter, { kind: 'photo', photoId: 'reference' })
    .then(() => 'saved', e => e.code)
  assert.deepEqual({
    groups: coverage.groups, fillable: coverage.fillable, outside: outside.ids, failed: failures.ids,
    analysed: 'analysed' in cached && cached.analysed, added: fill.added, reference, predictions,
    stored: [...aiLibrary.vectors()].map(row => row.photoId),
  }, {
    groups: { pending: 0, outside: 2, failedInside: 0, failedOutside: 1 }, fillable: 0,
    outside: ['fill', 'reference'], failed: ['failed'], analysed: 1, added: 0, reference: 'scope',
    predictions: 0, stored: ['indexed'],
  })
  const temporary = await find(db, filter, { kind: 'temporary', photoId: 'reference' })
  assert.deepEqual('ids' in temporary && temporary.ids, ['indexed'])
  assert.equal(predictions, 1)
  assert.equal(aiLibrary.vector('reference'), null)
  assert.equal(previewFind(db, filter).failed, 1)
}

for (const mode of ['on-demand', 'eager'] as const) {
  test(`${mode} 删除最后一个相册后，搜图不能写入其他照片`, async () => {
    const album = createAlbum({ name: '选中', filter: { cities: ['山城'] } })
    configure(mode, [{ kind: 'album', albumId: album.id }])
    assert.equal(previewFind(currentDatabaseId()!, filter).fillable, 0)
    deleteAlbum(album.id)
    assert.deepEqual(loadJob('clip').scopes, [])
    await checkClosedScope()
  })
  test(`${mode} 移除最后一个图库根后，搜图不能写入其他照片`, async () => {
    configure(mode, [{ kind: 'library', root }])
    assert.equal(previewFind(currentDatabaseId()!, filter).fillable, 0)
    changeAiRoot(getDB(), root)
    assert.deepEqual(loadJob('clip').scopes, [])
    await checkClosedScope()
  })
  test(`${mode} 旧库只有任务记录、没有可核实的范围时，搜图不扩大范围`, async () => {
    const encoded = JSON.stringify(model)
    getDB().prepare('INSERT INTO ai_jobs(task,mode,model,active,paused) VALUES (?,?,?,?,0)')
      .run('clip', mode, encoded, encoded)
    await checkClosedScope()
  })
}

test('移除部分范围后只补齐剩余计划，既有向量照常可查', async () => {
  const db = currentDatabaseId()!
  const album = createAlbum({ name: '海城', filter })
  configure('eager', [{ kind: 'library', root }, { kind: 'album', albumId: album.id }])
  assert.equal(previewFind(db, {}).fillable, 4)
  deleteAlbum(album.id)
  assert.deepEqual(listMissing(db, {}, 'pending', 1).ids, ['selected'])
  const fill = await fillPhotos(aiLibrary, db, {}, modelKey(model), ['selected', 'fill'], 2, () => false)
  assert.equal(fill.added, 1)
  assert.equal(predictions, 1)
  const result = await createFinder(aiLibrary)(db, {}, { kind: 'photo', photoId: 'indexed' })
  assert.deepEqual('ids' in result && result.ids, ['selected'])
})

test('同一批补齐在两张之间失去最后的选择时，旧确认不能授权下一张', async () => {
  const db = currentDatabaseId()!
  configure('on-demand', [{ kind: 'library', root: other }])
  const library = {
    ...aiLibrary,
    async ensureVector(id: string) {
      const v = await aiLibrary.ensureVector(id)
      changeAiRoot(getDB(), other)
      return v
    },
  }
  const fill = await fillPhotos(library, db, filter, modelKey(model), ['fill', 'reference'], 2, () => false)
  assert.equal(fill.added, 1)
  assert.equal(predictions, 1)
  assert.ok(aiLibrary.vector('fill'))
  assert.equal(aiLibrary.vector('reference'), null)
})

test('普通参考图推理期间撤销范围，返回时不写结果或失败记录，重选后才能保存', async () => {
  const db = currentDatabaseId()!
  const find = createFinder(aiLibrary)
  const query = { kind: 'photo', photoId: 'reference' } as const
  configure('on-demand', [{ kind: 'library', root: other }])
  onPredict = () => changeAiRoot(getDB(), other)
  await assert.rejects(find(db, filter, query), { code: 'cancelled' })
  assert.equal(predictions, 1)
  assert.deepEqual(listMissing(db, filter, 'outside', 1).ids, ['fill', 'reference'])
  assert.equal(aiLibrary.vector('reference'), null)
  onPredict = undefined
  configure('on-demand', [])
  await assert.rejects(find(db, filter, query), { code: 'scope' })
  assert.equal(predictions, 1)
  configure('on-demand', [{ kind: 'library', root: other }])
  await find(db, filter, query)
  assert.ok(aiLibrary.vector('reference'))
  assert.equal(predictions, 2)
})

test('明确选择不限范围的按需计划仍可补齐、保存参考照片', async () => {
  configure('on-demand', [])
  const db = currentDatabaseId()!
  assert.equal(previewFind(db, filter).fillable, 3)
  const fill = await fillPhotos(aiLibrary, db, filter, modelKey(model), ['fill'], 1, () => false)
  assert.equal(fill.added, 1)
  await createFinder(aiLibrary)(db, filter, { kind: 'photo', photoId: 'reference' })
  assert.ok(aiLibrary.vector('reference'))
  assert.equal(predictions, 2)
})

test('单次查找仅处理参考图，计划内外、已有向量和失败记录均不写库', async () => {
  configure('on-demand', [{ kind: 'library', root }])
  const db = currentDatabaseId()!
  const find = createFinder(aiLibrary)
  const changes = getDB().prepare('SELECT total_changes()').pluck()
  const before = changes.get()
  for (const photoId of ['selected', 'reference', 'failed']) {
    const result = await find(db, {}, { kind: 'temporary', photoId })
    assert.deepEqual('ids' in result && result.ids, ['indexed'])
    assert.ok(result.key)
    const cached = await find(db, { cities: ['山城'] }, { kind: 'saved', key: result.key })
    assert.deepEqual('ids' in cached && cached.ids, [])
  }
  const existing = await find(db, {}, { kind: 'temporary', photoId: 'indexed' })
  assert.deepEqual('ids' in existing && existing.ids, [])
  assert.equal(predictions, 3)
  assert.equal(changes.get(), before)
})
