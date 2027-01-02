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
const { aiLibrary, AiError } = await import('../src/services/ai')
const { loadFeature, photo, saveFeature, savePaused, saveSwitches, writeResult } = await import('../src/services/ai/store')
const { rankPhotos } = await import('../src/services/ai/findPhotos')
const { findPhotosRouter } = await import('../src/routes/findPhotos')
const { getToken } = await import('../src/services/runtime')
const model: AiModel = {
  task: 'clip', modelName: 'test', revision: 'one', preprocessing: 'rgb',
  dimension: 2, normalization: 'l2', device: 'cpu', ready: true,
}
const vector = (...values: number[]) => Float32Array.from(values)
const put = (id: string, v: Float32Array, m = model) => writeResult(m, photo(id)!, Buffer.from(v.buffer), null)

test('取消搜索立即停止等待，保留在途推理的连接并跳过已取消的排队请求', async () => {
  const { searchInference } = await import('../src/services/ai/inference')
  const page = new AbortController()
  const queued = new AbortController()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const events: string[] = []
  const first = searchInference(page.signal, async task => {
    events.push('start')
    await pending
    assert.equal(task.aborted, false)
    events.push('done')
  })
  await Promise.resolve()
  const skipped = searchInference(queued.signal, async () => { events.push('skipped') })
  const next = searchInference(undefined, async () => { events.push('next') })
  page.abort()
  queued.abort()
  await Promise.all([assert.rejects(first, { name: 'AbortError' }), assert.rejects(skipped, { name: 'AbortError' })])
  assert.deepEqual(events, ['start'])
  release()
  await next
  assert.deepEqual(events, ['start', 'done', 'next'])
})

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

test('按描述和参考图查找共用真实画廊筛选与版本，图库关闭、暂停后照常能搜，查找不写入识别结果', async t => {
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
  const feature = { task: 'clip' as const, model, active: model, chosen: null, error: null }
  saveFeature(feature)
  put('a', vector(1, 0))
  put('b', vector(0, 1))
  put('c', vector(3, 1))
  put('d', vector(1, 0), { ...model, preprocessing: 'older' })
  writeResult(model, photo('e')!, null, 'image')
  put('f', vector(1, 0))
  db.prepare("UPDATE photos SET fileSize=2 WHERE id='f'").run()
  const encodes: string[] = []
  t.mock.method(aiLibrary, 'encodeText', async (value: string) => {
    encodes.push(value)
    if (value === 'offline') throw new AiError('offline')
    return value === '海边' ? vector(1, 0) : vector(0, 1)
  })
  t.mock.method(aiLibrary, 'encodeImage', async () => { encodes.push('image'); return vector(0, 1) })
  const cn = await query(text)
  assert.deepEqual(cn.ids, ['a', 'c', 'b'])
  assert.equal(cn.analysed, 3)
  assert.equal(cn.failed, 1)
  assert.equal(cn.unanalysed, 2)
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
  const count = () => db.prepare('SELECT COUNT(*) FROM ai_results').pluck().get()
  const before = count()
  const upload = await send('image', Buffer.from([1]))
  assert.deepEqual((await query({ kind: 'saved', key: upload.key })).ids, en.ids)
  assert.equal(count(), before)
  assert.equal((await query({ kind: 'text', text: 'offline' })).code, 'offline')
  // 关闭图库、暂停识别都不影响搜索
  saveSwitches('clip', [''], false)
  savePaused(true)
  assert.deepEqual((await query(text)).ids, ['a', 'c', 'b'])
  assert.deepEqual((await query({ kind: 'photo', photoId: 'a' })).ids, ['c', 'b'])
  assert.deepEqual((await query(saved)).ids, en.ids)
  const preview = await send('preview', { filter })
  assert.equal(preview.analysed, 2)
  assert.deepEqual(await send('preview', { filter }), preview)
  db.prepare("UPDATE photos SET city='山城' WHERE id='a'").run()
  assert.equal((await send('preview', { filter })).analysed, 1)
  db.prepare("UPDATE photos SET city='海城' WHERE id='a'").run()
  assert.deepEqual(await send('preview', { filter }), preview)
  await t.test('没识别过的和失败的分开列出，只读当前筛选内的一页编号', async () => {
    const missing = (group: string, page = 1, scope = {}) => send('missing', { group, page, filter: scope })
    assert.equal((await send('missing', { filter, group: 'pending', page: 1 }, '')).status, 401)
    assert.equal((await missing('unknown')).status, 400)
    assert.equal((await missing('pending', -1)).status, 400)
    assert.equal((await missing('pending', 1, { unknown: true })).status, 400)
    assert.deepEqual((await missing('pending')).ids, ['d', 'f'])
    assert.deepEqual((await missing('failed')).ids, ['e'])
    assert.deepEqual((await missing('pending', 1, { cities: ['山城'] })).ids, [])
    const previous = count()
    for (let i = 0; i < 55; i++) insert.run('extra' + i, 'extra' + i + '.jpg', '山城')
    const first = await missing('pending')
    assert.equal(first.pages, 2)
    assert.equal(first.ids.length, 48)
    assert.equal(first.analysed, 3)
    assert.equal(first.unanalysed, 57)
    const last = await missing('pending', Number.MAX_SAFE_INTEGER)
    assert.equal(last.page, 2)
    assert.equal(new Set([...first.ids, ...last.ids]).size, 57)
    assert.equal(count(), previous)
    db.prepare("DELETE FROM photos WHERE id LIKE 'extra%'").run()
  })
  await t.test('没识别过的参考图当场识别一次，只发送一张派生 JPEG，不保存，筛选复用临时结果', async t => {
    const file = join(home.dir, 'reference.jpg')
    await sharp({ create: { width: 36, height: 24, channels: 3, background: 'green' } }).jpeg().withMetadata().toFile(file)
    const { size, mtime } = statSync(file)
    db.prepare("UPDATE photos SET storageKey=?, fileSize=?, lastModified=? WHERE id='d'").run(file, size, mtime.toISOString())
    let calls = 0
    let received
    let hold: ((res: import('node:http').ServerResponse) => void) | undefined
    const mock = createServer(async (req, res) => {
      if (req.url === '/ping') return res.end('pong')
      if (req.url === '/v1/capabilities') return res.end(JSON.stringify({
        protocolVersion: 1, serviceVersion: '1', features: ['clip'], models: [model],
      }))
      if (hold) {
        req.resume()
        hold(res)
        return
      }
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
    const before = loadFeature('clip')
    const previous = count()
    const onceOnly = { kind: 'photo', photoId: 'd' }
    assert.equal((await query({ ...onceOnly, photoId: file })).code, 'image')
    assert.equal(calls, 0)
    const { encode, searchInference } = await import('../src/services/ai/inference')
    const { createFinder } = await import('../src/services/ai/findPhotos')
    const find = createFinder(aiLibrary)
    for (const start of [
      (signal: AbortSignal) => encode('山谷', signal),
      (signal: AbortSignal) => find(database, {}, onceOnly, signal),
    ]) {
      const page = new AbortController()
      const arrived = new Promise<import('node:http').ServerResponse>(resolve => { hold = resolve })
      const pending = start(page.signal)
      const response = await arrived
      page.abort()
      await assert.rejects(pending, { name: 'AbortError' })
      response.end(JSON.stringify({ imageWidth: 36, imageHeight: 24, clip: '[0,1]' }))
      await searchInference(undefined, async () => {})
      assert.equal(response.writableFinished, true)
      hold = undefined
    }
    const result = await query(onceOnly)
    assert.deepEqual(result.ids, en.ids)
    assert.deepEqual(received, ['image.jpg', 'jpeg', false, false])
    assert.deepEqual(loadFeature('clip'), before)
    assert.equal(count(), previous)
    assert.equal(aiLibrary.vector('d'), null)
      const reuse = { kind: 'saved', key: result.key }
    assert.deepEqual((await query(reuse, filter)).ids, filtered.ids)
    put('d', vector(0, 1))
    assert.deepEqual((await query(reuse)).ids, en.ids)
    db.prepare("UPDATE photos SET fileSize=fileSize+1 WHERE id='d'").run()
    assert.equal((await query(reuse)).code, 'expired')
    assert.equal(calls, 1)
  })
  await t.test('直接排序与快照一致，取消和中途写入都不能留下旧结果', async () => {
    const { createFinder } = await import('../src/services/ai/findPhotos')
    const find = createFinder(aiLibrary)
    const request = { kind: 'photo' as const, photoId: 'a' }
    const read = (signal?: AbortSignal) => find(database, {}, request, signal)
    const compare = async () => {
      const expected = rankPhotos(aiLibrary.vectors(), aiLibrary.vector('a')!, 2, 'a')
      const actual = await read()
      assert.deepEqual(actual.ids, expected.ids)
      assert.equal(actual.capped, expected.capped)
    }
    const controller = new AbortController()
    const cancelled = read(controller.signal)
    controller.abort()
    await assert.rejects(cancelled, { name: 'AbortError' })
    await compare()
    const write = db.transaction((both: boolean) => {
      put('b', both ? vector(0, 1) : vector(1, 0))
      db.prepare("UPDATE photos SET city=? WHERE id='c'").run(both ? '山城' : '海城')
    })
    const filtered = () => find(database, { cities: ['山城'] }, request)
    write(false)
    const pending = filtered()
    // 两种完整版本分别只有 b 或按 c、b 排序。跨版本拼接会得到 b、c 或错误的覆盖数。
    for (let i = 0; i < 12; i++) {
      write(i % 2 === 0)
      await new Promise<void>(resolve => setImmediate(resolve))
    }
    const during = await pending
    assert.deepEqual(during.ids, during.total === 1 ? ['b'] : ['c', 'b'])
    assert.equal(during.analysed, during.ids.length)
    assert.equal(during.total, during.ids.length)
    // 即使快照恰好与最后一次写入相同，也不能复用在途版本的排名。
    assert.notStrictEqual((await filtered()).ids, during.ids)
    write(during.total === 1)
    assert.deepEqual((await filtered()).ids, during.total === 1 ? ['c', 'b'] : ['b'])
    write(false)
    put('b', vector(0, 1))
    await compare()
    db.exec("UPDATE photos SET rating=3 WHERE id='b'")
    const switching = read()
    saveFeature({ ...feature, active: { ...model, revision: 'new' } })
    await assert.rejects(switching, { code: 'model' })
    saveFeature(feature)
    await compare()
  })
  const next = { ...model, revision: 'two' }
  // 换到一半仍用原来的结果，换好以后旧的查询不能再用
  saveFeature({ ...feature, model: next })
  assert.deepEqual((await query(saved)).ids, en.ids)
  saveFeature({ ...feature, active: next, model: next })
  assert.equal((await query(saved)).code, 'expired')
  assert.equal((await send('preview', {})).analysed, 0)
  t.mock.method(aiLibrary, 'encodeText', async () => { saveFeature(feature); return vector(1, 0) })
  assert.equal((await query(text)).code, 'model')
})
