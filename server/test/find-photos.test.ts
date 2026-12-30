import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import express from 'express'
import type { AiModel } from '../src/services/ai/contracts'
import { useTempHome } from './helpers'

const home = useTempHome()
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = home.dir
const { prepareDB, currentDatabaseId, getDB } = await import('../src/db')
const { aiLibrary, modelKey, AiError } = await import('../src/services/ai')
const { saveJob, loadJob, planJob, photo, writeResult } = await import('../src/services/ai/store')
const { rankPhotos } = await import('../src/services/ai/findPhotos')
const { findPhotosRouter } = await import('../src/routes/findPhotos')
const { getToken } = await import('../src/services/runtime')
const { createAlbum } = await import('../src/services/albums')
const model: AiModel = {
  task: 'clip', modelName: 'test', revision: 'one', preprocessing: 'rgb',
  dimension: 2, normalization: 'l2', device: 'cpu', ready: true,
}
const vector = (...values: number[]) => Float32Array.from(values)
const put = (id: string, v: Float32Array, m = model) => writeResult(m, photo(id)!, Buffer.from(v.buffer), null)

test('画廊只保留最相关的照片，同分按编号排序，拒绝异常向量', () => {
  function* rows() {
    for (let n = 0; n < 5000; n++) yield { photoId: String(n), vector: vector(1, 5000 - n) }
  }
  const { ids } = rankPhotos(rows(), vector(2, 0), 2)
  assert.deepEqual(ids, Array.from({ length: 200 }, (_, i) => String(4999 - i)))
  assert.deepEqual(rankPhotos(['b', 'a'].map(photoId => ({ photoId, vector: vector(1, 0) })), vector(1, 0), 2).ids, ['a', 'b'])
  for (const bad of [vector(0, 0), vector(1), vector(0, Infinity), vector(NaN, 1)]) {
    assert.throws(() => rankPhotos([{ photoId: 'a', vector: bad }], vector(1, 0), 2), { code: 'protocol' })
    assert.throws(() => rankPhotos([], bad, 2), { code: 'protocol' })
  }
})

test('按描述和参考图查找共用真实画廊筛选、版本与范围，只为用户确认的照片补齐', async t => {
  prepareDB()
  const db = getDB()
  const app = express()
  app.use(express.json())
  app.use('/api/ai/find', findPhotosRouter)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { server.closeAllConnections(); server.close(); await home.cleanup() })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  const database = currentDatabaseId()!
  const send = async (path: string, body: unknown, token = getToken(), id = database) => {
    const file = Buffer.isBuffer(body)
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/ai/find/${path}`, {
      method: 'POST', headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json',
        'X-PhotoMap-Token': token, 'X-PhotoMap-Database': id },
      body: file ? body : JSON.stringify(body),
    })
    return { status: res.status, ...await res.json() }
  }
  const query = (q: unknown, filter = {}) => send('query', { query: q, filter })
  const text = { kind: 'text', text: '海边' }
  assert.equal((await query(text)).code, 'unavailable')
  assert.equal((await send('image', Buffer.from([1]), '')).status, 401)
  assert.equal((await send('query', { query: text }, getToken(), 'different')).code, 'library')
  assert.equal((await query({ kind: 'text', text: ' ' })).status, 400)
  assert.equal((await query(text, { unknown: true })).status, 400)
  assert.equal((await send('image', { path: 'a.jpg' })).status, 400)

  const insert = db.prepare('INSERT INTO photos (id,storageKey,city,fileSize) VALUES (?,?,?,1)')
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) insert.run(id, id + '.jpg', id === 'b' ? '山城' : '海城')
  const job = planJob({ task: 'clip', mode: 'on-demand', model, scopes: [] })
  saveJob(job)
  put('a', vector(1, 0))
  put('b', vector(0, 1))
  put('c', vector(3, 1))
  put('d', vector(1, 0), { ...model, preprocessing: 'older' })
  writeResult(model, photo('e')!, null, 'image')
  put('f', vector(1, 0))
  db.prepare("UPDATE photos SET fileSize=2 WHERE id='f'").run()
  const encodes: string[] = []
  const ensured: string[] = []
  t.mock.method(aiLibrary, 'encodeText', async (value: string) => {
    encodes.push(value)
    if (value === 'offline') throw new AiError('offline')
    return value === '海边' ? vector(1, 0) : vector(0, 1)
  })
  t.mock.method(aiLibrary, 'encodeImage', async () => { encodes.push('image'); return vector(0, 1) })
  t.mock.method(aiLibrary, 'ensureVector', async (id: string) => {
    ensured.push(id)
    const v = vector(1, 1)
    put(id, v)
    return v
  })
  const cn = await query(text)
  assert.deepEqual(cn.ids, ['a', 'c', 'b'])
  assert.equal(cn.analysed, 3)
  assert.equal(cn.failed, 1)
  assert.equal(cn.unanalysed, 2)
  assert.deepEqual(cn.groups, { pending: 2, outside: 0, failedInside: 1, failedOutside: 0 })
  assert.equal(cn.fillable, 3)
  assert.equal(cn.total, 6)
  const en = await query({ kind: 'text', text: 'mountain' })
  assert.deepEqual(en.ids, ['b', 'c', 'a'])
  const filter = { cities: ['海城'] }
  const saved = { kind: 'saved', key: en.key }
  const filtered = await query(saved, filter)
  assert.deepEqual(filtered.ids, ['c', 'a'])
  assert.equal(filtered.total, 5)
  assert.equal(filtered.analysed, 2)
  assert.deepEqual(encodes, ['海边', 'mountain'])
  assert.deepEqual(ensured, [])
  const count = () => db.prepare('SELECT COUNT(*) FROM ai_results').pluck().get()
  const before = count()
  const upload = await send('image', Buffer.from([1]))
  assert.deepEqual((await query({ kind: 'saved', key: upload.key })).ids, en.ids)
  assert.equal(count(), before)
  assert.equal((await query({ kind: 'text', text: 'offline' })).code, 'offline')
  saveJob({ ...job, mode: 'off' })
  assert.equal((await query(text)).code, 'disabled')
  assert.deepEqual((await query({ kind: 'photo', photoId: 'a' })).ids, ['c', 'b'])
  assert.deepEqual((await query(saved)).ids, en.ids)
  assert.equal((await send('preview', { filter })).fillable, 0)
  assert.deepEqual(ensured, [])
  const album = createAlbum({ name: '山城', filter: { cities: ['山城'] } })
  saveJob(planJob({ task: 'clip', mode: 'on-demand', model, scopes: [{ kind: 'album', albumId: album.id }] }))
  await t.test('未分析与失败按计划范围分开，只读当前筛选内的一页编号', async () => {
    const missing = (group: string, page = 1, scope = {}) => send('missing', { group, page, filter: scope })
    assert.equal((await send('missing', { filter, group: 'outside', page: 1 }, '')).status, 401)
    assert.equal((await missing('unknown')).status, 400)
    assert.equal((await missing('outside', -1)).status, 400)
    assert.equal((await missing('outside', 1, { unknown: true })).status, 400)
    const outside = await missing('outside')
    assert.deepEqual(outside.groups, { pending: 0, outside: 2, failedInside: 0, failedOutside: 1 })
    assert.deepEqual(outside.ids, ['d', 'f'])
    assert.deepEqual((await missing('failedOutside')).ids, ['e'])
    assert.deepEqual((await missing('outside', 1, { cities: ['山城'] })).ids, [])
    const restore = loadJob('clip')
    const previous = count()
    for (let i = 0; i < 55; i++) insert.run('extra' + i, 'extra' + i + '.jpg', '山城')
    const first = await missing('pending')
    assert.equal(first.pages, 2)
    assert.equal(first.ids.length, 48)
    assert.equal(first.fillable, 55)
    assert.equal(first.analysed, 3)
    assert.equal(first.unanalysed, 57)
    saveJob({ ...restore, paused: true })
    const last = await missing('pending', Number.MAX_SAFE_INTEGER)
    assert.equal(last.page, 2)
    assert.equal(last.fillable, 0)
    assert.equal(new Set([...first.ids, ...last.ids]).size, 55)
    assert.deepEqual((await missing('outside', 1, filter)).ids, ['d', 'f'])
    assert.equal(count(), previous)
    assert.deepEqual(ensured, [])
    db.prepare("DELETE FROM photos WHERE id LIKE 'extra%'").run()
    saveJob(restore)
  })
  assert.equal((await send('preview', { filter })).fillable, 0)
  assert.equal((await query({ kind: 'photo', photoId: 'd' })).code, 'scope')
  assert.equal((await send('fill', { ids: ['d'], filter, identity: modelKey(model), confirm: true, remaining: 1 })).added, 0)
  assert.deepEqual(ensured, [])
  await t.test('计划外参考图须明确确认，只发送一张派生 JPEG，筛选复用临时结果，关闭或暂停不推理', async t => {
    const file = join(home.dir, 'reference.jpg')
    await sharp({ create: { width: 36, height: 24, channels: 3, background: 'green' } }).jpeg().withMetadata().toFile(file)
    const { size, mtime } = statSync(file)
    db.prepare("UPDATE photos SET storageKey=?, fileSize=?, lastModified=? WHERE id='d'").run(file, size, mtime.toISOString())
    let calls = 0
    let received
    const mock = createServer(async (req, res) => {
      if (req.url === '/ping') return res.end('pong')
      if (req.url === '/v1/capabilities') return res.end(JSON.stringify({
        protocolVersion: 1, serviceVersion: '1', features: ['clip'], models: [model],
      }))
      calls++
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
      const image = form.get('image') as File
      const meta = await sharp(Buffer.from(await image.arrayBuffer())).metadata()
      received = [image.name, meta.format, !!meta.exif, form.has('text')]
      res.end(JSON.stringify({ imageWidth: 36, imageHeight: 24, clip: '[0,1]' }))
    }).listen(0, '127.0.0.1')
    t.after(() => { mock.closeAllConnections(); mock.close() })
    await once(mock, 'listening')
    const address = mock.address()
    assert(address && typeof address === 'object')
    process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:' + address.port
    process.env.PHOTOMAP_AI_TOKEN = randomUUID()
    const plan = loadJob('clip')
    const previous = count()
    const onceOnly = { kind: 'temporary', photoId: 'd', confirm: true }
    assert.equal((await query({ kind: 'temporary', photoId: 'd' })).status, 400)
    assert.equal((await query({ ...onceOnly, confirm: false })).status, 400)
    assert.equal((await query({ ...onceOnly, confirm: 'true' })).status, 400)
    assert.equal((await query({ ...onceOnly, photoId: file })).code, 'image')
    assert.equal((await query({ kind: 'photo', photoId: 'd' })).code, 'scope')
    saveJob({ ...plan, paused: true })
    assert.equal((await query(onceOnly)).code, 'paused')
    saveJob({ ...plan, mode: 'off' })
    assert.equal((await query(onceOnly)).code, 'disabled')
    assert.equal(calls, 0)
    saveJob(plan)
    const result = await query(onceOnly)
    assert.deepEqual(result.ids, en.ids)
    assert.deepEqual(received, ['image.jpg', 'jpeg', false, false])
    assert.deepEqual(loadJob('clip'), plan)
    assert.equal(count(), previous)
    assert.equal(aiLibrary.vector('d'), null)
    assert.deepEqual(ensured, [])
    saveJob({ ...plan, paused: true })
    const reuse = { kind: 'saved', key: result.key }
    assert.deepEqual((await query(reuse, filter)).ids, filtered.ids)
    put('d', vector(0, 1))
    assert.deepEqual((await query(reuse)).ids, en.ids)
    db.prepare("UPDATE photos SET fileSize=fileSize+1 WHERE id='d'").run()
    assert.equal((await query(reuse)).code, 'expired')
    assert.equal(calls, 1)
  })
  saveJob(job)
  assert.equal((await query({ kind: 'photo', photoId: 'd', saved: true })).code, 'reference')
  assert.deepEqual((await query({ kind: 'photo', photoId: 'd' })).ids, ['c', 'a', 'b'])
  assert.deepEqual(ensured, ['d'])
  const fill = { ids: ['a', 'e', 'd', 'e', 'f'], filter: { fileNames: ['e.jpg'] }, identity: modelKey(model), remaining: 1 }
  assert.equal((await send('fill', fill)).status, 400)
  assert.equal((await send('fill', { ...fill, confirm: true })).added, 1)
  assert.deepEqual(ensured, ['d', 'e'])
  const next = { ...model, revision: 'two' }
  saveJob({ ...job, activeModel: next, model: next })
  assert.equal((await query(saved)).code, 'expired')
  assert.equal((await send('fill', { ...fill, confirm: true })).code, 'model')
  assert.equal((await send('preview', {})).analysed, 0)
  t.mock.method(aiLibrary, 'encodeText', async () => { saveJob(job); return vector(1, 0) })
  assert.equal((await query(text)).code, 'model')
})
