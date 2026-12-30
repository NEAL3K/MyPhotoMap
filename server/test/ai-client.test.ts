import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { capabilities, modelKey, predict } from '../src/services/ai/client'
import type { AiCapabilities, AiPicture } from '../src/services/ai/contracts'

const example: AiCapabilities = {
  protocolVersion: 1, serviceVersion: '0.1.0', features: ['clip', 'ocr', 'facial-recognition'],
  models: [
    { task: 'clip', modelName: 'sample', revision: 'r1', preprocessing: 'rgb-v1', dimension: 2, normalization: 'l2', device: 'cpu', ready: true },
    { task: 'ocr', modelName: 'letters', revision: 'r1', preprocessing: 'v1', dimension: null, normalization: 'none', device: 'cpu', ready: true },
    { task: 'facial-recognition', modelName: 'faces', revision: 'r1', preprocessing: 'v1', dimension: 2, normalization: 'l2', device: 'cpu', ready: true },
  ],
}
test('v1 服务探测、Immich ML v4.0.1 multipart 与失败隔离', async (t) => {
  const key = randomUUID()
  let response: object = {}
  let entries, image, text, redirects = 0
  const server = createServer(async (req, res) => {
    if (req.url === '/ping') return res.end('pong')
    if (req.url === '/redirect') redirects++
    if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end()
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify(example))
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
    entries = JSON.parse(String(form.get('entries')))
    image = form.get('image')
    text = form.get('text')
    if (text === 'redirect') return res.writeHead(307, { Location: '/redirect' }).end()
    res.end(JSON.stringify(response))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  const service = { address: 'http://127.0.0.1:' + addr.port, key }
  assert.deepEqual(await capabilities(service), example)
  await assert.rejects(capabilities({ ...service, key: randomUUID() }), { code: 'key' })
  await assert.rejects(capabilities({ ...service, address: 'http://example.invalid' }), { status: 400 })
  const [clip, ocr, face] = example.models
  assert.notEqual(modelKey(clip), modelKey({ ...clip, revision: 'r2' }))
  assert.equal(modelKey(clip), modelKey({ ...clip, device: 'cuda' }))
  const picture: AiPicture = { jpeg: Buffer.from([1]), width: 16, height: 12, source: 'screen' }
  const size = { imageWidth: 16, imageHeight: 12 }
  response = { ...size, clip: '[1,0]' }
  assert.deepEqual(await predict(service, 'clip', clip, picture), new Float32Array([1, 0]))
  assert.deepEqual(entries, { clip: { visual: { modelName: 'sample' } } })
  assert(image && !text)
  await predict(service, 'clip', clip, 'query')
  assert.deepEqual(entries, { clip: { textual: { modelName: 'sample' } } })
  assert(!image && text === 'query')
  const empty = { text: [], box: [], boxScore: [], textScore: [] }
  response = { ...size, ocr: empty }
  assert.deepEqual(await predict(service, 'ocr', ocr, picture), empty)
  response = { ...size, ocr: empty, error: key }
  await assert.rejects(predict(service, 'ocr', ocr, picture), { code: 'protocol' })
  response = { ...size, 'facial-recognition': [{ boundingBox: { x1: 0, y1: 0, x2: 8, y2: 9 }, score: 1, embedding: '[0,1]' }] }
  assert.deepEqual((await predict(service, 'facial-recognition', face, picture))[0].embedding, new Float32Array([0, 1]))
  response = { clip: '[1]' }
  await assert.rejects(predict(service, 'clip', clip, 'query'), { code: 'protocol' })
  await assert.rejects(predict(service, 'clip', clip, 'redirect'), { code: 'protocol' })
  assert.equal(redirects, 0)
})

test('仅有 ping 的原版服务不自动降级，能力查询超时不会继续发送照片', async t => {
  let hang = false
  const received: string[] = []
  const server = createServer((req, res) => {
    received.push(req.url!)
    if (req.url === '/ping') return res.end('pong')
    if (!hang) res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  const service = { address: 'http://127.0.0.1:' + addr.port, key: randomUUID() }
  await assert.rejects(capabilities(service), { code: 'protocol' })
  hang = true
  await assert.rejects(capabilities(service), { code: 'timeout' })
  assert.deepEqual(received, ['/ping', '/v1/capabilities', '/ping', '/v1/capabilities'])
})
