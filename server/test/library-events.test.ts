import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, it } from 'node:test'
import express from 'express'
import WebSocket from 'ws'
import { useTempHome } from './helpers'

/** 移除图库、更改位置、重置数据库成功后通知已打开的页面，失败时不通知（全部用临时数据） */
const home = useTempHome()

const { PATHS } = await import('../src/config')
const { getDB, prepareDB } = await import('../src/db')
const { initWebSocketServer } = await import('../src/services/websocket')
const { librariesRouter } = await import('../src/routes/libraries')
const { resetRouter } = await import('../src/routes/reset')
const { getToken } = await import('../src/services/runtime')

prepareDB()

const app = express()
app.use(express.json())
app.use('/api/libraries', librariesRouter)
app.use('/api/reset', resetRouter)
const server = createServer(app)
initWebSocketServer(server)

let base = ''
let ws: WebSocket
let events: { type: string; rev?: string; photos?: unknown }[] = []

const slash = (p: string) => p.replace(/\\/g, '/')
const oldRoot = slash(path.join(home.dir, 'old'))
const newRoot = slash(path.join(home.dir, 'new'))

before(async () => {
  // 重置会删整个数据目录，先确认指向临时目录
  for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH]) assert.match(dir, /photomap-test-/)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  base = `http://127.0.0.1:${port}`
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`)
  ws.on('message', (data) => events.push(JSON.parse(String(data))))
  await new Promise((resolve) => ws.once('message', resolve))
})

after(async () => {
  ws.close()
  server.closeAllConnections()
  server.close()
  await home.cleanup()
})

async function call(method: string, url: string, body?: unknown) {
  events = []
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  await res.json()
  await new Promise((r) => setTimeout(r, 60))
  return res.status
}

/** 整体重读的通知（不带单张内容）和建议变化的通知各几条 */
const sent = () => ({
  photos: events.filter((e) => e.type === 'photos-changed' && !e.rev && !e.photos).length,
  suggestions: events.filter((e) => e.type === 'suggestions-changed').length,
})
const ONCE = { photos: 1, suggestions: 1 }
const NONE = { photos: 0, suggestions: 0 }

beforeEach(() => {
  const db = getDB()
  db.exec('DELETE FROM photos')
  const insert = db.prepare('INSERT INTO photos (id, storageKey, scanRoot) VALUES (?, ?, ?)')
  for (const id of ['a', 'b', 'c']) insert.run(id, `${oldRoot}/${id}.jpg`, oldRoot)
})

describe('扫描清理垃圾桶', () => {
  it('即使没有缩略图也通知所有窗口重读垃圾桶，批量清理只发一次', async () => {
    const { scanOnce } = await import('../src/services/scan')
    fs.mkdirSync(oldRoot, { recursive: true })
    const db = getDB()
    db.prepare('INSERT INTO trash (photoId, addedAt) SELECT id, ? FROM photos').run(new Date().toISOString())
    events = []
    await scanOnce(oldRoot)
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(db.prepare('SELECT COUNT(*) FROM trash').pluck().get(), 0)
    assert.equal(events.filter((e) => e.type === 'trash-changed').length, 1)
  })
})

describe('移除图库', () => {
  it('成功后只通知一次', async () => {
    assert.equal(await call('DELETE', '/api/libraries', { root: oldRoot }), 200)
    assert.deepEqual(sent(), ONCE)
  })

  it('图库不存在：不通知', async () => {
    assert.equal(await call('DELETE', '/api/libraries', { root: `${oldRoot}-none` }), 404)
    assert.deepEqual(sent(), NONE)
  })
})

describe('更改图库位置', () => {
  it('成功后只通知一次；只核对位置不通知', async () => {
    fs.mkdirSync(newRoot, { recursive: true })
    for (const id of ['a', 'b', 'c']) fs.writeFileSync(`${newRoot}/${id}.jpg`, 'x')
    assert.equal(await call('POST', '/api/libraries/relocate/check', { root: oldRoot, newRoot }), 200)
    assert.deepEqual(sent(), NONE)
    assert.equal(await call('POST', '/api/libraries/relocate', { root: oldRoot, newRoot }), 200)
    assert.deepEqual(sent(), ONCE)
  })

  it('失败：不通知', async () => {
    assert.notEqual(await call('POST', '/api/libraries/relocate', { root: oldRoot, newRoot: `${newRoot}-none` }), 200)
    assert.deepEqual(sent(), NONE)
  })
})

describe('重置数据库', () => {
  it('失败：不通知', async () => {
    const db = getDB()
    const close = db.close.bind(db)
    db.close = () => { throw new Error('关闭失败') }
    try {
      assert.equal(await call('POST', '/api/reset'), 500)
    } finally {
      db.close = close
    }
    assert.deepEqual(sent(), NONE)
  })

  it('重置完成后只通知一次，收到时已经是空库', async () => {
    let countAtNotice: unknown
    const onMessage = (data: unknown) => {
      if (JSON.parse(String(data)).type === 'photos-changed') countAtNotice = getDB().prepare('SELECT COUNT(*) n FROM photos').get()
    }
    ws.on('message', onMessage)
    try {
      assert.equal(await call('POST', '/api/reset'), 200)
    } finally {
      ws.off('message', onMessage)
    }
    assert.deepEqual(sent(), ONCE)
    assert.deepEqual(countAtNotice, { n: 0 })
  })
})
