import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, it, type TestContext } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import WebSocket from 'ws'
import { useTempHome } from './helpers'

/** 移除图库、更改位置、重置数据库成功后通知已打开的页面，失败时不通知（全部用临时数据） */
const home = useTempHome()

const { exiftool } = await import('exiftool-vendored')
const { PATHS } = await import('../src/config')
const { closeDB, currentDatabaseId, getDB, prepareDB } = await import('../src/db')
const { resetDatabase } = await import('../src/services/reset')
const { createAlbum, getAlbum, listAlbumPhotos } = await import('../src/services/albums')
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
const oldRoot = slash(path.join(home.dir, 'source', 'old'))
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
  await exiftool.end()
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
  it('只有缓存缺失时不作废照片；原图与缩略图都已不在时只发一次失效通知', async () => {
    const { scanOnce } = await import('../src/services/scan')
    const root = path.join(home.dir, 'samples')
    fs.mkdirSync(root)
    const file = path.join(root, 'blue.jpg')
    await sharp({ create: { width: 120, height: 80, channels: 3, background: '#096aa2' } }).jpeg().toFile(file)
    await scanOnce(root)
    const thumbnail = () => getDB().prepare('SELECT thumbnailKey FROM photos WHERE storageKey = ?').pluck().get(slash(file)) as string
    const dropThumbnail = () => fs.unlinkSync(path.join(PATHS.THUMBS_BASE_PATH, thumbnail()))
    dropThumbnail()
    events = []
    const cache = await scanOnce(root)
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(cache.cleaned, 0)
    assert.equal(cache.removed, 0)
    assert.ok(thumbnail())
    assert.equal(events.some(e => e.type === 'photos-changed' && 'invalidated' in e), false)

    dropThumbnail()
    fs.unlinkSync(file)
    events = []
    const missing = await scanOnce(root)
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(missing.cleaned, 0)
    assert.equal(missing.removed, 1)
    assert.equal(thumbnail(), undefined)
    assert.deepEqual(events.filter(e => e.type === 'photos-changed'), [{ type: 'photos-changed', invalidated: true }])
  })

  it('即使没有缩略图也通知所有窗口重读垃圾桶，批量清理只发一次', async () => {
    const { scanOnce } = await import('../src/services/scan')
    fs.mkdirSync(oldRoot, { recursive: true })
    const db = getDB()
    db.prepare('INSERT INTO trash (photoId, addedAt) SELECT id, ? FROM photos').run(new Date().toISOString())
    events = []
    const batch = await scanOnce(oldRoot)
    assert.equal(batch.removed, 3)
    assert.equal(batch.cleaned, 0)
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(db.prepare('SELECT COUNT(*) FROM trash').pluck().get(), 0)
    assert.equal(events.filter((e) => e.type === 'trash-changed').length, 1)
    assert.deepEqual(events.filter(e => e.type === 'photos-changed'), [{ type: 'photos-changed', invalidated: true }])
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
  // 重置结束后会延迟启动自动分组，避免它抢在用例安排的扫描前触发忙碌保护。
  let resumeComparison: () => void
  before(async () => {
    const { pauseComparison } = await import('../src/services/compareLibrary')
    resumeComparison = await pauseComparison()
  })
  after(() => resumeComparison())

  // 只暂停指定的磁盘检查。请求若提前结束，直接报错，不靠延时猜测核对进度。
  async function pauseRelocate(t: TestContext, file: string, check = false) {
    fs.mkdirSync(newRoot, { recursive: true })
    fs.writeFileSync(`${newRoot}/a.jpg`, 'x')
    const entered = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const stat = fs.promises.stat
    t.mock.method(fs.promises, 'stat', async (p: fs.PathLike, opts?: fs.StatOptions) => {
      if (slash(String(p)) === file) {
        entered.resolve()
        await resume.promise
      }
      return stat(p, opts)
    })
    const response = call('POST', '/api/libraries/relocate' + (check ? '/check' : ''), { root: oldRoot, newRoot })
    await Promise.race([entered.promise, response.then(status => assert.fail(`请求提前结束 ${status}`))])
    t.after(() => resume.resolve())
    return { response, resume: resume.resolve }
  }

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

  for (const [name, root] of [['父目录', slash(path.dirname(oldRoot))], ['相同根目录', oldRoot]]) {
    it(`核对照片期间重置并重扫${name}，旧请求不改新库路径、相册条件和收录`, async (t) => {
      const { scanOnce } = await import('../src/services/scan')
      const { response, resume } = await pauseRelocate(t, `${newRoot}/a.jpg`)
      assert.equal((await resetDatabase()).success, true)
      fs.mkdirSync(oldRoot, { recursive: true })
      const file = `${oldRoot}/fresh.jpg`
      await sharp({ create: { width: 48, height: 32, channels: 3, background: '#096aa2' } }).jpeg().toFile(file)
      assert.equal((await scanOnce(root)).added, 1)
      const filter = { folders: [oldRoot] }
      const album = createAlbum({ name: '新相册', filter })
      const paths = () => getDB().prepare('SELECT id, scanRoot, storageKey, originalUrl, rawKey FROM photos').all()
      const before = paths()
      const members = listAlbumPhotos(album.id)
      assert.equal(members.total, 1)
      assert.deepEqual(before, [{
        id: members.photos[0].id, scanRoot: root, storageKey: file,
        originalUrl: `/local-image/${encodeURIComponent(file)}`, rawKey: null,
      }])
      resume()
      assert.equal(await response, 409)
      assert.deepEqual(sent(), NONE)
      assert.deepEqual(paths(), before)
      assert.deepEqual(getAlbum(album.id).filter, filter)
      assert.deepEqual(listAlbumPhotos(album.id), members)
    })
  }

  for (const file of [newRoot, `${newRoot}/a.jpg`]) {
    it(`只读核对${file === newRoot ? '目录' : '照片'}时重置，拒绝返回旧结果`, async (t) => {
      const { response, resume } = await pauseRelocate(t, file, true)
      assert.equal((await resetDatabase()).success, true)
      resume()
      assert.equal(await response, 409)
      assert.deepEqual(sent(), NONE)
    })
  }

  it('重置刚开始、原连接尚未关闭时，不再开始核对文件', async (t) => {
    const { checkRelocate, applyRelocate } = await import('../src/services/libraryRelocate')
    const stat = t.mock.method(fs.promises, 'stat')
    const db = getDB()
    const resetting = resetDatabase()
    assert.ok(db.open)
    const check = assert.rejects(checkRelocate(oldRoot, newRoot), { code: 'busy' })
    const apply = assert.rejects(applyRelocate(oldRoot, newRoot), { code: 'busy' })
    const [result] = await Promise.all([resetting, check, apply])
    assert.equal(result.success, true)
    assert.equal(stat.mock.calls.some(c => c.arguments[0] === newRoot), false)
  })

  it('连接关闭时拒绝核对和更改，不重新打开数据库', async () => {
    const { flushLibraryStorage } = await import('../src/services/libraryStorage')
    await flushLibraryStorage()
    closeDB()
    try {
      for (const url of ['/api/libraries/relocate/check', '/api/libraries/relocate']) {
        assert.equal(await call('POST', url, { root: oldRoot, newRoot }), 409)
        assert.equal(currentDatabaseId(), undefined)
        assert.deepEqual(sent(), NONE)
      }
    } finally {
      prepareDB()
    }
  })

  it('核对照片后发现扫描正在运行，仍拒绝更改且不通知', async (t) => {
    const { enqueueTask } = await import('../src/services/tasks')
    const { response, resume } = await pauseRelocate(t, `${newRoot}/a.jpg`)
    const scan = Promise.withResolvers<void>()
    enqueueTask({ kind: 'scan', target: oldRoot, run: () => scan.promise })
    try {
      resume()
      assert.equal(await response, 409)
      assert.deepEqual(sent(), NONE)
    } finally {
      scan.resolve()
    }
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
