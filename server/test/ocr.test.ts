import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import express from 'express'
import { createMemoryHistory, createRouter } from 'vue-router'
import { openAlbumSearch, takeAlbumSearch } from '../../web/src/components/ocr/gallerySearch'
import type { AiModel, OcrResult } from '../src/services/ai/contracts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-albums-'))
process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_AI_HOME = dir
process.env.PHOTOMAP_AI_TOKEN = randomUUID()
const { getDB, prepareDB, closeDB, closeUsageDB, currentDatabaseId } = await import('../src/db')
const { aiLibrary, suspendAi } = await import('../src/services/ai')
const { loadJob, saveJob, writeResult } = await import('../src/services/ai/store')
const { requirePhoto } = await import('../src/services/ocr/lines')
const { addPhotos, createAlbum, removePhotos, listAlbumPhotos } = await import('../src/services/albums')
const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')
const { onAppEvent } = await import('../src/services/websocket')
const { getToken } = await import('../src/services/runtime')
const { ocrRouter } = await import('../src/routes/ocr')

const model: AiModel = { task: 'ocr', modelName: 'test', normalization: 'none', revision: '1', preprocessing: 'v1',
  dimension: null, device: 'cpu', ready: true }
const result: OcrResult = { text: ['浮嵐書店', ' BOOK  Shop 02 '], box: [.1,.1,.5,.1,.5,.2,.1,.2, .1,.3,.6,.31,.6,.4,.1,.39],
  textScore: [1,1], boxScore: [1,1] }
async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  return 'http://127.0.0.1:' + addr.port
}

test('画廊的词只交给这次打开的相册，取消、换库、再次访问都不沿用', async () => {
  const history = createMemoryHistory()
  const router = createRouter({ history, routes: ['/gallery', '/albums/:id'].map(path => ({ path, component: {} })) })
  const store = { databaseId: 'first', libraryRevision: 1, writesInvalid: false }
  const enter = async (query: string, current = true) => {
    await router.push('/gallery')
    await openAlbumSearch(router, store, 1, query, () => current)
    assert.equal(router.currentRoute.value.fullPath, '/albums/1')
    assert.ok(!JSON.stringify(history.state).includes('浮岚'))
  }
  const read = () => takeAlbumSearch(router.currentRoute.value, store)
  await enter('浮岚')
  assert.equal(read(), '浮岚')
  assert.equal(read(), undefined)
  await enter('浮岚')
  await router.push('/gallery')
  await router.push('/albums/1')
  assert.equal(read(), undefined)
  await enter('')
  assert.equal(read(), '')
  await enter('浮岚', false)
  assert.equal(read(), undefined)
  await enter('浮岚')
  store.libraryRevision++
  assert.equal(read(), undefined)
  await enter('浮岚')
  store.databaseId = 'second'
  assert.equal(read(), undefined)
})

test('临时提取、按需保存、两本浮岚相册、离线订正、换模型与清除', async t => {
  prepareDB()
  const events: string[] = []
  const off = onAppEvent(e => events.push(e.type))
  let calls = 0
  const fake = createServer(async (req, res) => {
    if (req.url === '/ping') return res.end('pong')
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1', features: ['ocr'], models: [model] }))
    const chunks = []
    for await (const c of req) chunks.push(c)
    const form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': req.headers['content-type']! } }).formData()
    const meta = await sharp(Buffer.from(await (form.get('image') as File).arrayBuffer())).metadata()
    assert.deepEqual([meta.width, meta.height, meta.orientation], [80, 160, undefined])
    calls++
    res.end(JSON.stringify({ imageWidth: 80, imageHeight: 160, ocr: result }))
  })
  const api = createServer(express().use(express.json()).use('/api/ocr', ocrRouter))
  t.after(() => {
    off()
    suspendAi()
    for (const s of [api, fake]) { s.closeAllConnections(); if (s.listening) s.close() }
    closeDB()
    closeUsageDB()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  process.env.PHOTOMAP_AI_URL = await listen(fake)
  const url = await listen(api)
  async function send(action: string, body: object, code = 200, token = getToken()) {
    const res = await fetch(url + '/api/ocr/' + action, { method: action === 'line' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token }, body: JSON.stringify(body) })
    assert.equal(res.status, code)
    if (code === 200) assert.equal(res.headers.get('cache-control'), 'no-store')
    return res.json()
  }
  const file = path.join(dir, 'ticket.jpg')
  const bytes = await sharp({ create: { width: 160, height: 80, channels: 3, background: 'navy' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer()
  fs.writeFileSync(file, bytes)
  for (const id of ['a', 'b', 'shared', 'empty', 'bad', 'pending']) {
    getDB().prepare('INSERT INTO photos(id, storageKey, fileSize, lastModified, mimeType) VALUES (?,?,?,?,?)')
      .run(id, id === 'a' ? file : path.join(dir, id + '.jpg'), bytes.length, fs.statSync(file).mtime.toISOString(), 'image/jpeg')
  }
  const a = createAlbum({ name: '第一册' }).id
  const b = createAlbum({ name: '第二册' }).id
  addPhotos(a, { ids: ['a', 'shared', 'empty', 'bad', 'pending'] })
  addPhotos(b, { ids: ['b', 'shared'] })
  const scope = (albumId: number) => ({ kind: 'album' as const, albumId })
  const search = async (albumId: number, query = '浮岚') => (await send('search', { albumId, query })).ids.sort()
  const albums = () => send('albums', { databaseId: currentDatabaseId() })
  const read = (photoId = 'a') => send('photo', { photoId, query: '浮岚' })
  const plan = { task: 'ocr' as const, mode: 'on-demand' as const, model }
  aiLibrary.configure({ ...plan, scopes: [] })
  events.length = 0
  await send('photo', { photoId: 'a' }, 401, randomUUID())
  await send('save', { photoId: 'a' }, 400)
  assert.equal(calls, 0)
  const temp = await send('extract', { photoId: 'a' })
  assert.deepEqual(temp.lines.map((l: { text: string }) => l.text), result.text)
  assert.deepEqual(temp.lines[1].box, result.box.slice(8))
  assert.equal((await read()).lines, null)
  assert.deepEqual(events, [])
  await send('save', { photoId: 'a', confirm: true })
  assert.deepEqual(events, ['ai-changed'])
  assert.equal((await read()).inScope, false)
  await send('albums', { databaseId: currentDatabaseId() }, 401, randomUUID())
  await send('albums', { databaseId: 'another' }, 409)
  assert.deepEqual(await albums(), [])
  assert.deepEqual(await search(a), [])
  assert.equal(calls, 2)
  fake.closeAllConnections()
  fake.close()
  const put = (id: string, text: string[], m = model) => writeResult(m, requirePhoto(id),
    Buffer.from(JSON.stringify({ text, box: result.box.slice(0, text.length * 8), textScore: text.map(() => 1), boxScore: text.map(() => 1) })), null)
  put('b', ['浮岚茶馆'])
  put('shared', ['浮岚公园'])
  put('empty', [])
  writeResult(model, requirePhoto('bad'), null, 'image')
  aiLibrary.configure({ ...plan, scopes: [scope(a)] })
  assert.deepEqual(await albums(), [{ id: a, name: '第一册' }])
  await send('search', { albumId: a, query: '浮岚', databaseId: 'another' }, 409)
  const first = await send('search', { albumId: a, query: '浮 岚' })
  assert.deepEqual(first.ids.sort(), ['a','shared'])
  assert.deepEqual(first.coverage, { total: 5, analysed: 3, failed: 1, pending: 1 })
  assert.deepEqual(await search(b), [])
  assert.deepEqual(await search(a, 'bookSHOP  02'), ['a'])
  assert.deepEqual(await search(a, '店 BOOK'), [])
  assert.deepEqual((await read('empty')).lines, [])
  assert.equal((await read('bad')).failure, 'image')
  assert.equal((await read('pending')).failure, null)
  await send('search', { albumId: null, query: 'a' }, 400)
  aiLibrary.configure({ ...plan, scopes: [scope(a), scope(b)] })
  assert.deepEqual(await search(b), ['b','shared'])
  removePhotos(b, { ids: ['shared'] })
  assert.deepEqual(await search(b), ['b'])
  addPhotos(b, { ids: ['shared'] })
  aiLibrary.action('ocr', 'cancel')
  assert.deepEqual(await albums(), [{ id: a, name: '第一册' }, { id: b, name: '第二册' }])
  const before = await read()
  assert.equal(before.enabled, false)
  assert.equal(before.lines[0].hit, true)
  const change = (version: string, value: string | null, code = 200) => send('line', { photoId: 'a', version, index: 0, value }, code)
  const corrected = await change(before.version, '星屿书屋')
  assert.equal(corrected.lines[0].original, '浮嵐書店')
  await change(before.version, '过期', 409)
  await change(corrected.version, '  ', 400)
  closeDB()
  prepareDB()
  assert.deepEqual(await search(a, '星嶼'), ['a'])
  assert.deepEqual(await search(a), ['shared'])
  await change(corrected.version, null)
  assert.deepEqual(await search(a), ['a','shared'])
  await change((await read()).version, '星屿书屋')
  const next = { ...model, revision: '2' }
  put('a', ['新行'], next)
  saveJob({ ...loadJob('ocr'), model: next })
  assert.deepEqual(await search(a, '星屿'), ['a'])
  saveJob({ ...loadJob('ocr'), activeModel: next })
  assert.deepEqual((await read()).retained, ['星屿书屋'])
  assert.deepEqual(await search(a, '星屿'), [])
  saveJob({ ...loadJob('ocr'), activeModel: model, model })
  aiLibrary.clear('ocr', [scope(a)])
  assert.deepEqual(await search(a, '星屿'), [])
  assert.deepEqual(await search(b), ['b','shared'])
  assert.equal((await read()).lines, null)
  assert.deepEqual((await read()).retained, ['星屿书屋'])
  aiLibrary.configure({ ...plan, scopes: [scope(a), scope(b)] })
  put('a', result.text)
  assert.deepEqual(await search(a, '星屿'), ['a'])
  await send('clear', { photoId: 'a', version: before.version, confirm: true }, 409)
  await send('clear', { photoId: 'a', version: (await read()).version, confirm: true })
  assert.deepEqual(await search(a, '星屿'), [])
  getDB().prepare("UPDATE photos SET fileSize = fileSize + 1 WHERE id='a'").run()
  put('a', result.text)
  assert.deepEqual(await search(a, '星屿'), [])
  assert.equal(listAlbumPhotos(a).total, 5)
  assert.equal(listAlbumPhotos(b).total, 2)
  assert.deepEqual(fs.readFileSync(file), bytes)
  assert.equal(calls, 2)
  getDB().prepare("INSERT INTO deleted_photos(photoId, deletedAt) VALUES ('a', '2001-01-01')").run()
  assert.equal(purgeDeletedPhotos(), 0)
  assert.deepEqual((await read()).retained, ['星屿书屋'])
  getDB().prepare("DELETE FROM photos WHERE id='a'").run()
  assert.equal(purgeDeletedPhotos(), 1)
  assert.equal(getDB().prepare('SELECT count(*) FROM ocr_corrections').pluck().get(), 0)
})
