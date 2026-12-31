import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import express from 'express'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-immich-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
delete process.env.PHOTOMAP_AI_TOKEN
const { aiRouter } = await import('../src/routes/ai')
const { getToken } = await import('../src/services/runtime')
const { connection } = await import('../src/services/ai/connection')
const { aiLibrary, deviceOf, modelKey } = await import('../src/services/ai')
const { inferPhoto, signalFor } = await import('../src/services/ai/inference')
const { photo } = await import('../src/services/ai/store')
const { predict } = await import('../src/services/ai/client')
const { closeUsageDB, closeDB, prepareDB, getDB } = await import('../src/db')
prepareDB()

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  return 'http://127.0.0.1:' + addr.port
}

// 测试替身只复现上游返回结构。向量、文字与坐标均为合成数据。
const clip = 'ViT-B-16-SigLIP2__webli'
const ocr = 'PP-OCRv5_mobile'
const protocol = 'immich-ml-4.0.1'
const vector = (index: number) => JSON.stringify(Array.from({ length: 768 }, (_, i) => Number(i === index)))
const digits = { text: ['12345'], box: [0, 0, 1, 0, 1, 1, 0, 1], boxScore: [1], textScore: [1] }
const empty = { text: [], box: [], boxScore: [], textScore: [] }
const urls: string[] = []
const entries: object[] = []
let override: object | string | undefined
let visual = 0, v1Status = 404, predictStatus = 200, photos = 0
let v1Result: object | undefined
let flipOnPhoto = false
const ml = createServer(async (req, res) => {
  urls.push(req.url!)
  if (req.url === '/v1/capabilities') return res.writeHead(v1Status).end(JSON.stringify(v1Result))
  assert(!req.headers.authorization && !req.headers['x-photomap-token'] && !req.headers['api-key'])
  if (req.url === '/ping') return res.end('pong')
  assert.equal(req.url, '/predict')
  if (predictStatus !== 200) return res.writeHead(predictStatus, { Location: '/leak' }).end()
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
  const entry = JSON.parse(String(form.get('entries')))
  entries.push(entry)
  const file = form.get('image') as File | null
  assert.equal(!!file, !form.has('text'))
  const meta = file && await sharp(Buffer.from(await file.arrayBuffer())).metadata()
  const size = meta ? { imageWidth: meta.width, imageHeight: meta.height } : {}
  if (meta && meta.width !== 320) {
    photos++
    assert(!meta.exif && !meta.icc && !meta.orientation)
    if (flipOnPhoto) visual++
  }
  res.setHeader('x-photomap-ai-device', 'cuda')
  const output = entry.clip ? { clip: vector(file ? visual : 1) } : { ocr: meta?.width === 320 ? digits : empty }
  res.end(typeof override === 'string' ? override : JSON.stringify({ ...size, ...(override ?? output) }))
})
const address = await listen(ml)
const server = createServer(express().use(express.json()).use('/api/ai', aiRouter))
const api = await listen(server) + '/api/ai'
const config = { protocol, address, trustedOffline: true, installedModels: [clip, ocr] }
const call = (path: string, body?: object) => fetch(api + path, {
  method: path === '/connection' ? 'PUT' : body ? 'POST' : 'GET',
  headers: { 'X-PhotoMap-Token': getToken(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
test.after(() => {
  for (const s of [server, ml]) { s.closeAllConnections(); s.close() }
  closeDB()
  closeUsageDB()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('默认关闭，拒绝未知协议、未确认的模型、密钥和非指定回环端口，v1 鉴权或能力失败不降级', async () => {
  const status = await (await call('/state')).json()
  assert.deepEqual(status.immich, { protocol, supportedModels: [clip, ocr], installedModels: null })
  assert.equal(status.configured, false)
  assert.equal((await fetch(api + '/check', { method: 'POST' })).status, 401)
  for (const change of [
    { protocol: 'other' }, { protocol: undefined }, { trustedOffline: false }, { installedModels: [] },
    { installedModels: ['Gemma'] }, { installedModels: ['buffalo_l'] }, { installedModels: [clip, clip] },
    { key: randomUUID() }, { auto: true }, { address: 'http://127.0.0.1' }, { address: 'http://example.invalid:8080' },
    { address: address + '/predict' }, { address: 'http://127.0.0.1:0' }, { address: address + '@example.invalid' },
  ]) assert.equal((await call('/connection', { ...config, ...change })).status, 400)
  process.env.PHOTOMAP_AI_TOKEN = randomUUID()
  assert.equal((await call('/connection', config)).status, 409)
  delete process.env.PHOTOMAP_AI_TOKEN
  assert.deepEqual(urls, [])
  for (v1Status of [401, 403, 404]) {
    assert.equal((await call('/connection', { address, key: randomUUID() })).status, 503)
    assert.deepEqual(urls.splice(0), ['/ping', '/v1/capabilities'])
  }
})

test('只探测已选模型，错误响应、空结果、错维度、重定向都不能保存连接', async () => {
  const only = { ...config, installedModels: [ocr] }
  assert.equal((await call('/check', only)).status, 200)
  assert.equal(aiLibrary.state().configured, false)
  assert.deepEqual(entries.splice(0), [{ ocr: {
    detection: { modelName: ocr, options: { minScore: 0.5, maxResolution: 960 } },
    recognition: { modelName: ocr, options: { minScore: 0.5 } },
  } }])
  for (predictStatus of [307, 401, 403, 404, 422, 500]) {
    assert.equal((await call('/connection', only)).status, 503)
  }
  assert(!urls.includes('/leak'))
  predictStatus = 200
  for (override of ['', 'null', {}, { ocr: empty }, { ocr: { ...empty, error: 'failure' } },
    { ocr: { ...digits, box: [] } }, { ocr: { ...digits, textScore: [2] } }, { ocr: digits, imageWidth: 1 }]) {
    assert.equal((await call('/connection', only)).status, 503)
  }
  for (override of [{ clip: '[]' }, { clip: '[1]' }, { clip: [1] }, { clip: vector(0) },
    { clip: JSON.stringify(Array(768).fill(1)) }, { clip: vector(0), error: 'failure' }]) {
    assert.equal((await call('/connection', config)).status, 503)
  }
  override = undefined
  assert.equal(aiLibrary.state().configured, false)
  assert.equal(photos, 0)
})

test('显式保存并重读，禁止模型管理、人物和跨模型请求，探针变化阻止照片发送或结果入库', { timeout: 15000 }, async () => {
  entries.length = 0
  const saved = await (await call('/connection', config)).json()
  assert.deepEqual(saved.features, ['clip', 'ocr'])
  assert.equal(saved.serviceVersion, null)
  assert.equal(saved.protocolVersion, protocol)
  assert.deepEqual(entries.slice(0, 2), [{ clip: { visual: { modelName: clip } } }, { clip: { textual: { modelName: clip } } }])
  assert.equal(photos, 0)
  closeUsageDB()
  assert.deepEqual(await connection(), config)
  const status = await (await call('/state')).json()
  assert.deepEqual(status.immich.installedModels, [clip, ocr])
  assert.equal(status.source, 'manual')
  const [model, letters] = saved.models
  const before = urls.length
  for (const action of ['/models/download', '/models/cancel']) {
    assert.equal((await call(action, model)).status, 409)
  }
  const service = await connection()
  const jpeg = await sharp({ create: { width: 80, height: 64, channels: 3, background: 'white' } }).jpeg().withMetadata().toBuffer()
  const picture = { jpeg: await sharp(jpeg).jpeg().toBuffer(), width: 80, height: 64, source: 'screen' as const }
  await assert.rejects(predict(service, 'facial-recognition', { task: 'facial-recognition', modelName: 'buffalo_l', dimension: 512 }, picture), { code: 'model' })
  await assert.rejects(predict(service, 'clip', { ...model, modelName: 'other' }, picture), { code: 'model' })
  assert.equal(urls.length, before)
  assert.notEqual(modelKey(model), modelKey({ ...model, revision: 'v1' }))
  v1Status = 200
  v1Result = { protocolVersion: 1, serviceVersion: '1', features: ['clip'], models: [model] }
  assert.equal((await call('/connection', { address, key: randomUUID() })).status, 503)
  assert.deepEqual(await connection(), config)
  // 连上后自动选用这边的模型
  assert.deepEqual([aiLibrary.activeModel('clip'), aiLibrary.activeModel('ocr')], [model, letters])
  const ensureVector = (id: string) => inferPhoto('clip', model, photo(id)!, signalFor('use:clip'))
  entries.length = 0
  assert.equal(deviceOf(await aiLibrary.encodeText('blue')), null)
  const image = await aiLibrary.encodeImage(jpeg)
  assert.equal(image.length, 768)
  assert.equal(deviceOf(image), null)
  assert(entries.every(e => 'clip' in e))
  assert.equal(entries.length, 2, '文字和图片搜索复用刚确认过的连接，不重复识别样例')
  assert.equal(photos, 1)
  const file = path.join(dir, 'test.jpg')
  fs.writeFileSync(file, jpeg)
  getDB().prepare('INSERT INTO photos(id,storageKey,fileSize,lastModified,mimeType) VALUES (?,?,?,?,?)')
    .run('sample', file, jpeg.length, fs.statSync(file).mtime.toISOString(), 'image/jpeg')
  visual = 2
  await assert.rejects(ensureVector('sample'), { code: 'model' })
  assert.equal(photos, 1)
  assert.equal(aiLibrary.vector('sample'), null)
  visual = 0
  flipOnPhoto = true
  await assert.rejects(ensureVector('sample'), { code: 'model' })
  assert.equal(aiLibrary.vector('sample'), null)
  flipOnPhoto = false
  visual = 0
  override = { clip: '[]' }
  await assert.rejects(aiLibrary.encodeText('blue'), { code: 'protocol' })
  override = undefined
  assert.equal((await ensureVector('sample')).length, 768)
  assert.deepEqual(await aiLibrary.ensureOcr('sample'), empty)
  assert.deepEqual(aiLibrary.ocr('sample'), empty)
  // 替身即使返回合法的 cuda 响应头，兼容连接也不采信，保存后仍为未知。
  assert.equal(deviceOf(aiLibrary.vector('sample')!), null)
  assert.equal(deviceOf(aiLibrary.ocr('sample')!), null)
  assert.deepEqual(getDB().prepare('SELECT task,device FROM ai_results ORDER BY task').all(), [
    { task: 'clip', device: null }, { task: 'ocr', device: null },
  ])
  override = { ocr: digits }
  const recognized = await predict(service, 'ocr', letters, picture)
  assert.deepEqual(recognized, digits)
  assert.equal(deviceOf(recognized), null)
  override = { ocr: { ...digits, text: [' '] } }
  await assert.rejects(predict(service, 'ocr', letters, picture), { code: 'protocol' })
  override = { ocr: empty, detail: 'failure' }
  await assert.rejects(predict(service, 'ocr', letters, picture), { code: 'protocol' })
  assert.equal((await call('/connection', config)).status, 503)
  assert.deepEqual(await connection(), config)
})
