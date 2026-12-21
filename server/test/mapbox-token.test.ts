import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'

function startServer(app: express.Express): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolve({ server, port: addr.port })
    })
  })
}

function getJson(port: number, reqPath: string, hostHeader?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers: hostHeader ? { Host: hostHeader } : undefined,
      },
      (res) => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { raw += chunk })
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: JSON.parse(raw) })
          } catch {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: raw })
          }
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

test('GET /api/config/mapbox-token：无密钥、界面优先、删除回退与本机限制', async () => {
  const home = useTempHome()
  const prevEnv = process.env.MAPBOX_TOKEN
  process.env.MAPBOX_TOKEN = 'pk.env_fallback_token_1234'
  let server: http.Server | null = null
  try {
    const { prepareDB } = await import('../src/db')
    const { loopbackGuard } = await import('../src/middleware/auth')
    const { configRouter } = await import('../src/routes/config')
    const { setApiKey, deleteApiKeys } = await import('../src/services/apiKeys')
    const { MAPBOX } = await import('../src/config')

    prepareDB()
    // 明确测试无环境变量回退的场景
    const savedMapbox = MAPBOX.TOKEN
    MAPBOX.TOKEN = ''

    const app = express()
    app.use('/api', loopbackGuard)
    app.use('/api/config', configRouter)
    const started = await startServer(app)
    server = started.server

    // 1. 库和 env 都为空
    let r = await getJson(started.port, '/api/config/mapbox-token')
    assert.equal(r.status, 200)
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.deepEqual(r.body, { token: '' })

    // 2. 只有 env 时回退 env
    MAPBOX.TOKEN = savedMapbox || 'pk.env_fallback_token_1234'
    r = await getJson(started.port, '/api/config/mapbox-token')
    assert.equal(r.status, 200)
    assert.equal(r.body.token, MAPBOX.TOKEN)

    // 3. 界面保存后优先返回界面密钥
    setApiKey('mapbox', 'default', 'pk.ui_saved_token_5678')
    r = await getJson(started.port, '/api/config/mapbox-token')
    assert.equal(r.status, 200)
    assert.equal(r.body.token, 'pk.ui_saved_token_5678')

    // 4. 删除界面密钥后回退 env
    deleteApiKeys('mapbox')
    r = await getJson(started.port, '/api/config/mapbox-token')
    assert.equal(r.status, 200)
    assert.equal(r.body.token, MAPBOX.TOKEN)

    // 5. 清空 env 后返回空字符串
    MAPBOX.TOKEN = ''
    r = await getJson(started.port, '/api/config/mapbox-token')
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { token: '' })

    // 6. 非回环 Host 被 loopbackGuard 拒绝
    r = await getJson(started.port, '/api/config/mapbox-token', 'evil.example.com')
    assert.equal(r.status, 403)
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()))
    if (prevEnv === undefined) delete process.env.MAPBOX_TOKEN
    else process.env.MAPBOX_TOKEN = prevEnv
    await home.cleanup()
  }
})
