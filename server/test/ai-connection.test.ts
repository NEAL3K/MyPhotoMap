import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request, type Server } from 'node:http'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-connect-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_AI_HOME = process.env.PHOTOMAP_HOME = dir
const { aiRouter } = await import('../src/routes/ai')
const { listModels, modelKey, parseModel } = await import('../src/services/ai/client')
const { getToken } = await import('../src/services/runtime')
const { connection } = await import('../src/services/ai/connection')
const { linkStatus, refreshLink } = await import('../src/services/ai/link')
const { createAccountAgent } = await import('../src/services/ai/peer')
const { closeUsageDB, closeDB, prepareDB } = await import('../src/db')
prepareDB()
delete process.env.PHOTOMAP_AI_TOKEN
const key = randomBytes(32).toString('base64url')
test.after(() => { closeDB(); closeUsageDB(); fs.rmSync(dir, { recursive: true, force: true }) })

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  return 'http://127.0.0.1:' + addr.port
}

test('自动连接只解密当前用户的凭据，端口固定，在已核对账户的连接上复用请求', { skip: process.platform !== 'win32' }, async t => {
  const encrypted = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::ASCII.GetBytes([Console]::In.ReadToEnd()),$null,"CurrentUser"))'],
    { input: key, windowsHide: true })
  fs.writeFileSync(path.join(dir, 'token.dpapi'), Buffer.from(encrypted.toString().trim(), 'base64'))
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1111'
  const automatic = await connection()
  assert.deepEqual(automatic, { address: 'http://127.0.0.1:5321', key, automatic: true })
  let connections = 0
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end()
    res.end('{"models":[]}')
  })
  server.on('connection', () => connections++)
  const address = await listen(server)
  t.after(() => { server.closeAllConnections(); server.close() })
  await listModels({ address, key })
  await listModels({ ...automatic, address })
  await listModels({ ...automatic, address })
  assert.equal(connections, 2)
})

test('自动连接无法确认对端时连 HTTP 头也不发送，每次新连接重新核对', { timeout: 5000 }, async t => {
  let bytes = 0, checks = 0
  const server = createServer()
  server.on('connection', socket => socket.on('data', chunk => { bytes += chunk.length }))
  const address = await listen(server)
  const agent = createAccountAgent(async () => { checks++; return false })
  t.after(() => { agent.destroy(); server.closeAllConnections(); server.close() })
  for (let i = 0; i < 2; i++) {
    const accepted = once(server, 'connection')
    const req = request(address, { agent, method: 'POST', headers: { Authorization: 'test' } })
    req.end('sample')
    const denied = once(req, 'error')
    const [socket] = await accepted
    await Promise.all([denied, once(socket, 'close')])
  }
  assert.equal(checks, 2)
  assert.equal(bytes, 0)
})

test('会话鉴权、只转发允许字段，拒绝把已存密钥发到其他端口', async t => {
  let body, calls = 0
  const model = { task: 'clip', modelName: 'sample', revision: 'r1', source: 'public', license: 'test',
    requiresAcceptance: true, ready: false, downloadable: true, bytes: 10, downloadedBytes: 3, status: 'paused', error: null }
  let catalog: unknown[] = [{ ...model, path: key }]
  const service = createServer(async (req, res) => {
    calls++
    if (req.url === '/ping') return res.end('pong')
    if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end()
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1', features: [], models: [], key }))
    if (req.url === '/v1/models') return res.end(JSON.stringify({ models: catalog }))
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    body = JSON.parse(Buffer.concat(chunks).toString())
    if (!body.accepted) return res.writeHead(409).end(JSON.stringify({ detail: 'license_required' }))
    res.writeHead(202).end(JSON.stringify(model))
  })
  const address = await listen(service)
  const app = express().use(express.json()).use('/api/ai', aiRouter)
  const server = createServer(app)
  const url = await listen(server) + '/api/ai'
  t.after(() => { for (const s of [server, service]) { s.closeAllConnections(); s.close() } })
  const call = (path: string, data?: object, method = data ? 'POST' : 'GET') => fetch(url + path, {
    method, headers: { 'X-PhotoMap-Token': getToken(), 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  assert.equal((await fetch(url + '/state')).status, 401)
  const checked = await call('/connection', { address, key }, 'PUT')
  assert.equal(checked.status, 200)
  assert(!(await checked.text()).includes(key))
  const files = async () => { await call('/refresh', {}); return linkStatus().files }
  assert.deepEqual(await files(), [model])
  const ocr = { ...model, task: 'ocr', source: 'https://huggingface.co/sample/recognizer' }
  const sources = [
    { role: 'detection', source: 'https://huggingface.co/sample/detector' },
    { role: 'recognition', source: ocr.source },
    { role: 'orientation', source: 'https://huggingface.co/SWHL/RapidOCR' },
  ]
  catalog = [{ ...ocr, sources: sources.map(s => ({ ...s, key, path: key })) }, model]
  const beforeList = calls
  assert.deepEqual(await files(), [{ ...ocr, sources }, model])
  assert(!(await (await call('/state')).text()).includes(key))
  assert.equal(calls, beforeList + 3)
  const before = calls
  assert.equal((await call('/check', { address: url })).status, 400)
  assert.equal(calls, before)
  assert.equal((await call('/models/download', model)).status, 409)
  assert.equal((await call('/models/download', { ...model, sources, accepted: true, address: url })).status, 200)
  assert.deepEqual(body, { task: 'clip', modelName: 'sample', revision: 'r1', accepted: true })
  process.env.PHOTOMAP_AI_TOKEN = randomBytes(32).toString('base64url')
  process.env.PHOTOMAP_AI_URL = address
  assert.equal((await call('/models/download', model)).status, 503)
  assert.equal((await call('/connection', { address, key }, 'PUT')).status, 409)
})

test('换了服务后第一次检测还没有结果时是正在连接，之后写明原因', async t => {
  const waiting: (() => void)[] = []
  const server = createServer((_req, res) => { waiting.push(() => res.writeHead(401).end()) })
  process.env.PHOTOMAP_AI_TOKEN = key
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1'
  await refreshLink()
  assert.deepEqual([linkStatus().connecting, linkStatus().failure], [false, 'offline'])
  process.env.PHOTOMAP_AI_URL = await listen(server)
  t.after(() => { delete process.env.PHOTOMAP_AI_TOKEN; server.closeAllConnections(); server.close() })
  for (const first of [true, false]) {
    const asked = once(server, 'request')
    const checked = refreshLink()
    await asked
    assert.equal(linkStatus().connecting, first)
    waiting.pop()!()
    await checked
    assert.deepEqual([linkStatus().connected, linkStatus().connecting, linkStatus().failure], [false, false, 'key'])
  }
})

test('多来源仅用于展示，过滤危险地址与未知角色，按组件和仓库去重，旧清单仍可用', async t => {
  const model = { task: 'ocr', modelName: 'sample', revision: 'r1', source: 'https://huggingface.co/sample/text',
    license: 'sample', requiresAcceptance: true, ready: false, downloadable: true, bytes: 5, downloadedBytes: 0, status: 'missing', error: null }
  const detection = { role: 'detection', source: 'https://huggingface.co/sample/boxes' }
  const recognition = { role: 'recognition', source: model.source }
  const orientation = { ...detection, role: 'orientation' }
  const main = { role: 'model', source: 'https://github.com/sample/model' }
  const unsafe = [
    'http://example.org/a/b', 'javascript:alert(1)', 'file:///a/b', 'https://127.0.0.1/a/b', 'https://localhost/a/b',
    'https://example.org:123/a/b', 'https://example.org/a/../b', 'https://example.org/a/%2Fb', 'https://example.org/a/b#part',
    'https://example.org/a/b?', 'https://example.org/a/\nb', 'https://example.org/a/' + 'b'.repeat(257),
    'https://user:' + key + '@example.org/a/b', 'https://example.org/a/b?token=' + key, 'https://example.org/a/' + key,
  ]
  const fallback = [null, 'unsupported', {}, [], [recognition], [orientation, detection],
    Array.from({ length: 100 }, (_, i) => i % 2 ? recognition : detection)]
  let catalog = [
    ...fallback.map(sources => ({ ...model, sources })),
    ...unsafe.map(source => ({ ...model, sources: [recognition, { role: 'model', source }] })),
    { ...model, sources: [null, {}, detection, recognition, { role: 'unknown', source: main.source },
      { role: 'detection', source: 'https://HUGGINGFACE.CO/sample/boxes/' }, orientation, main] },
  ]
  const server = createServer((_req, res) => res.end(JSON.stringify({ models: catalog })))
  const service = { address: await listen(server), key }
  t.after(() => { server.closeAllConnections(); server.close() })
  const models = await listModels(service)
  assert(!JSON.stringify(models).includes(key))
  assert.deepEqual(models.slice(0, -1), Array(fallback.length + unsafe.length).fill(model))
  assert.deepEqual(models.at(-1), { ...model, sources: [detection, recognition, orientation, main] })
  const identity = { ...model, preprocessing: 'v1', device: 'cpu', dimension: null, normalization: 'none' }
  assert.equal(modelKey(parseModel(identity)), modelKey(parseModel({ ...identity, sources: models.at(-1)?.sources })))
  catalog = [{ ...model, source: model.source + '?token=' + key, sources: [] }]
  await assert.rejects(listModels(service), { code: 'protocol' })
})
