import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { after, before, test } from 'node:test'
import { useTempHome } from './helpers'

/** 本机识别服务的接口：返回内容照 MT Photos AI 的真实返回写（buffalo_l，512 维） */
const home = useTempHome()
const { checkFaceService, cleanFaceKey, detectFaces, FaceServiceError, getFaceService, normalizeFaceAddress, saveFaceService } = await import('../src/services/faceClient')
const { prepareDB } = await import('../src/db')
prepareDB()

let handler: (req: IncomingMessage, body: Buffer, res: ServerResponse) => void
const hits: string[] = []
const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    hits.push(req.url ?? '')
    handler(req, Buffer.concat(chunks), res)
  })
})
let address = ''
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  address = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
after(async () => {
  server.closeAllConnections()
  server.close()
  await home.cleanup()
})

const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
const service = () => ({ address, key: 'secret-key' })
const kind = (k: string) => (e: unknown) => e instanceof FaceServiceError && e.kind === k && !e.message.includes('secret-key')

test('地址只接受本机', () => {
  assert.equal(normalizeFaceAddress('localhost:8060'), 'http://127.0.0.1:8060')
  assert.equal(normalizeFaceAddress(' http://127.0.0.1:8061/ '), 'http://127.0.0.1:8061')
  assert.equal(normalizeFaceAddress('http://[::1]:8060'), 'http://[::1]:8060')
  for (const bad of ['http://192.168.1.5:8060', 'http://example.com', 'https://127.0.0.1:1', 'http://127.0.0.1.example.com', 'http://u:p@127.0.0.1:1', 'http://127.0.0.1:1/x', 'file:///c:/', '', 5]) {
    assert.throws(() => normalizeFaceAddress(bad), undefined, String(bad))
  }
  for (const bad of ['', 'a b', 'a\r\nHost: x', '密钥']) assert.throws(() => cleanFaceKey(bad))
})

test('存下的密钥能读回', () => {
  assert.equal(getFaceService(), null)
  saveFaceService({ address: 'http://127.0.0.1:1', key: 'k1' })
  assert.deepEqual(getFaceService(), { address: 'http://127.0.0.1:1', key: 'k1' })
})

test('测试连接：密钥放在 api-key 头，返回模型；密钥错、不是识别服务、没开都说明原因', async () => {
  handler = (req, _body, res) => (req.headers['api-key'] === 'secret-key' ? json(res, 200, { result: 'pass', detector_backend: 'insightface', recognition_model: 'buffalo_l' }) : json(res, 401, { detail: 'Invalid API key' }))
  assert.deepEqual(await checkFaceService(service()), { model: 'insightface/buffalo_l' })
  await assert.rejects(checkFaceService({ address, key: 'wrong' }), kind('key'))
  handler = (_req, _body, res) => res.writeHead(200).end('<html>')
  await assert.rejects(checkFaceService(service()), kind('protocol'))
  await assert.rejects(checkFaceService({ address: 'http://127.0.0.1:9', key: 'secret-key' }), kind('offline'))
})

test('不跟随跳转：密钥和照片不会被转发到别处', async () => {
  hits.length = 0
  handler = (_req, _body, res) => res.writeHead(307, { Location: `${address}/elsewhere` }).end()
  await assert.rejects(checkFaceService(service()), kind('protocol'))
  await assert.rejects(detectFaces(service(), Buffer.from('x')), kind('protocol'))
  assert.deepEqual(hits, ['/check', '/represent'])
})

test('找脸：multipart 的 file 一项，不带照片名；解析位置、置信度和特征', async () => {
  let sent = ''
  const embedding = Array.from({ length: 512 }, (_, i) => (i === 3 ? 2 : 0))
  handler = (_req, body, res) => {
    sent = body.toString('latin1')
    json(res, 200, { detector_backend: 'insightface', recognition_model: 'buffalo_l', result: [{ embedding, facial_area: { x: -3, y: 10, w: 80, h: 90 }, face_confidence: 0.84 }] })
  }
  const r = await detectFaces(service(), Buffer.from('JPEGDATA'))
  assert.match(sent, /name="file"; filename="photo\.jpg"/)
  assert.ok(sent.includes('JPEGDATA'))
  assert.equal(r.model, 'insightface/buffalo_l')
  assert.deepEqual({ ...r.faces[0], embedding: null }, { x: -3, y: 10, w: 80, h: 90, score: 0.84, embedding: null })
  assert.equal(r.faces[0].embedding[3], 1, '特征归一化')
})

test('没有脸是空结果；坏图只影响这一张；格式不对要停', async () => {
  const head = { detector_backend: 'insightface', recognition_model: 'buffalo_l' }
  handler = (_req, _body, res) => json(res, 200, { ...head, result: [] })
  assert.deepEqual((await detectFaces(service(), Buffer.from('x'))).faces, [])
  handler = (_req, _body, res) => json(res, 200, { result: [], msg: 'The uploaded file a.jpg is not a valid image format or is corrupted.' })
  await assert.rejects(detectFaces(service(), Buffer.from('x')), (e) => !(e instanceof FaceServiceError))
  handler = (_req, _body, res) => json(res, 200, { ...head, result: [{ embedding: ['a'], facial_area: {}, face_confidence: 1 }] })
  await assert.rejects(detectFaces(service(), Buffer.from('x')), kind('protocol'))
  handler = (_req, _body, res) => json(res, 500, {})
  await assert.rejects(detectFaces(service(), Buffer.from('x')), kind('offline'))
})
