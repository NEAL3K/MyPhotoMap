import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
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
const { getToken } = await import('../src/services/runtime')
const { connection } = await import('../src/services/ai/connection')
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

test('自动连接只解密当前用户的凭据，端口固定', { skip: process.platform !== 'win32' }, async () => {
  const encrypted = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::ASCII.GetBytes([Console]::In.ReadToEnd()),$null,"CurrentUser"))'],
    { input: key, windowsHide: true })
  fs.writeFileSync(path.join(dir, 'token.dpapi'), Buffer.from(encrypted.toString().trim(), 'base64'))
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1111'
  assert.deepEqual(await connection(), { address: 'http://127.0.0.1:5321', key })
})

test('会话鉴权、只转发允许字段，拒绝把已存密钥发到其他端口', async t => {
  let body, calls = 0
  const model = { task: 'clip', modelName: 'sample', revision: 'r1', source: 'public', license: 'test',
    requiresAcceptance: true, ready: false, downloadable: true, bytes: 10, downloadedBytes: 3, status: 'paused', error: null }
  const service = createServer(async (req, res) => {
    calls++
    if (req.url === '/ping') return res.end('pong')
    if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end()
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1', features: [], models: [], key }))
    if (req.url === '/v1/models') return res.end(JSON.stringify({ models: [{ ...model, path: key }] }))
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
  assert.equal((await fetch(url + '/models')).status, 401)
  const checked = await call('/connection', { address, key }, 'PUT')
  assert.equal(checked.status, 200)
  assert(!(await checked.text()).includes(key))
  assert.deepEqual(await (await call('/models')).json(), { models: [model] })
  const before = calls
  assert.equal((await call('/check', { address: url })).status, 400)
  assert.equal(calls, before)
  assert.equal((await call('/models/download', model)).status, 409)
  assert.deepEqual(await (await call('/models/download', { ...model, accepted: true, address: url })).json(), { ok: true })
  assert.deepEqual(body, { task: 'clip', modelName: 'sample', revision: 'r1', accepted: true })
  process.env.PHOTOMAP_AI_TOKEN = randomBytes(32).toString('base64url')
  process.env.PHOTOMAP_AI_URL = address
  assert.equal((await call('/models')).status, 503)
  assert.equal((await call('/connection', { address, key }, 'PUT')).status, 409)
})
