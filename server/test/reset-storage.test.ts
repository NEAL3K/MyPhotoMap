import { promises as fs } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { after, describe, it, mock } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

const { PATHS } = await import('../src/config')
const { getDB, getOpenDB, prepareDB } = await import('../src/db')
const storage = await import('../src/services/libraryStorage')
const { resetDatabase } = await import('../src/services/reset')

after(async () => {
  await home.cleanup()
})

describe('重置数据库时的缓存统计', () => {
  it('统计进行中、重置途中再来读，都不会读到没建好的库；重置完照常统计', async () => {
    // 重置会删整个数据目录，先确认指向临时目录
    for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH]) assert.match(dir, /photomap-test-/)
    prepareDB()
    getDB().prepare("INSERT INTO photos (id, scanRoot) VALUES ('p1', 'C:/photos')").run()
    const errors = mock.method(console, 'error', () => {})

    const scanning = storage.refreshLibraryStorage()
    const resetting = resetDatabase()
    storage.getLibraryStorage()
    const result = await resetting
    await scanning
    const snapshot = await storage.refreshLibraryStorage()
    errors.mock.restore()

    assert.equal(result.success, true)
    assert.deepEqual(errors.mock.calls.map((c) => String(c.arguments[0])), [])
    assert.deepEqual(snapshot?.counts, {})
  })
})

describe('重置与只读快照', () => {
  it('同时停止综合搜索、文字搜索和画廊排版，关库期间不能重新打开', async t => {
    assert.match(PATHS.DB_PATH, /photomap-test-/)
    const { searchPhotos } = await import('../src/services/gallerySearch')
    const { galleryText } = await import('../src/services/ocr/gallery')
    const { photoIndex } = await import('../src/services/photoIndex')
    prepareDB()
    getDB().exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1024)
      INSERT INTO photos(id,storageKey) SELECT 't'||i, i||'.jpg' FROM n`)
    const unlink = fs.unlink
    let stopped = 0
    t.mock.method(fs, 'unlink', async (file: string) => {
      if (file === PATHS.DB_PATH) {
        assert.equal(stopped, 3)
        assert.equal(getOpenDB(), null)
        assert.throws(getDB)
      }
      return unlink(file)
    })
    const cancelled = (job: Promise<unknown>, expected: object) =>
      assert.rejects(job, expected).then(() => { stopped++ })
    const jobs = [
      cancelled(searchPhotos('公园'), { code: 'cancelled' }),
      cancelled(galleryText({ query: '公园' }), { code: 'cancelled' }),
      cancelled(photoIndex(), { status: 409 }),
    ]
    await Promise.resolve()
    const [result] = await Promise.all([resetDatabase(), ...jobs])
    assert.equal(result.success, true)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM photos').pluck().get(), 0)
  })

  it('后台分批保存排版时重置，关闭快照并且不向新库写入旧索引', async t => {
    assert.match(PATHS.DB_PATH, /photomap-test-/)
    const { photoIndex } = await import('../src/services/photoIndex')
    const { broadcastEvent } = await import('../src/services/websocket')
    const db = getDB()
    db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1536)
      INSERT INTO photos(id,storageKey) SELECT 'old'||i, i||'.jpg' FROM n`)
    await photoIndex()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    db.exec("UPDATE photos SET rating=3 WHERE id='old1'")
    broadcastEvent({ type: 'albums-changed', photos: [{ id: 'old1', rating: 3 }] })
    t.mock.timers.tick(60_000)
    t.mock.timers.reset()
    assert.ok(db.prepare('SELECT 1 FROM gallery_layout WHERE body IS NULL').get())
    const result = await resetDatabase()
    assert.equal(result.success, true)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(db.open, false)
    assert.equal(getDB().prepare('SELECT 1 FROM gallery_layout').get(), undefined)
  })

  it('主库被占用时保留原记录、缩略图、预览图和辅助文件，重新开放读取', async t => {
    for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH]) assert.match(dir, /photomap-test-/)
    prepareDB()
    getDB().exec("INSERT INTO photos(id) VALUES ('kept')")
    const files = [PATHS.THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH].map(dir => path.join(dir, 'kept.jpg'))
    for (const file of files) {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, 'fixture')
    }
    const unlink = t.mock.method(fs, 'unlink', async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) })
    const result = await resetDatabase()
    assert.equal(result.success, false)
    assert.equal(result.error, '无法删除数据库文件，数据未改变。')
    assert.deepEqual(unlink.mock.calls.map(call => call.arguments[0]), [PATHS.DB_PATH])
    assert.ok(getOpenDB())
    assert.equal(getDB().prepare("SELECT id FROM photos WHERE id='kept'").pluck().get(), 'kept')
    for (const file of files) assert.equal(await fs.readFile(file, 'utf8'), 'fixture')
  })
})

it('重置期间和查询候选途中换库，两个地点接口都返回冲突，重置后仍可请求', { timeout: 10000 }, async t => {
  assert.match(PATHS.DB_PATH, /photomap-test-/)
  const { default: express } = await import('express')
  const { once } = await import('node:events')
  const { placesRouter } = await import('../src/routes/places')
  const { setApiKey } = await import('../src/services/apiKeys')
  prepareDB()
  getDB().exec("INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng,provider) VALUES(1,31,121,31,121,'amap')")
  setApiKey('amap', 'default', 'test')
  const server = express().use(placesRouter).listen(0, '127.0.0.1')
  t.after(() => { server.closeAllConnections(); server.close() })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const request = fetch
  const post = (action: string) => request(`http://127.0.0.1:${address.port}/groups/1/${action}`, { method: 'POST' })
  const both = () => Promise.all(['regeocode', 'far'].map(post))
  const started = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 2) started.resolve()
    await reply.promise
    return Response.json({ status: '1', regeocode: { addressComponent: {} }, pois: [] })
  })
  const pending = both()
  await started.promise
  const unlink = fs.unlink
  const closed = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  t.mock.method(fs, 'unlink', async (file: string) => {
    if (file === PATHS.DB_PATH) {
      closed.resolve()
      await proceed.promise
    }
    return unlink(file)
  })
  const resetting = resetDatabase()
  try {
    await closed.promise
    for (const res of await both()) {
      assert.equal(res.status, 409)
      assert.deepEqual(await res.json(), { error: '正在重置数据库' })
    }
  } finally {
    proceed.resolve()
    reply.resolve()
  }
  assert.equal((await resetting).success, true)
  for (const res of await pending) {
    assert.equal(res.status, 409)
    assert.deepEqual(await res.json(), { error: '图库已更改' })
  }
  assert.deepEqual((await both()).map(r => r.status), [404, 404])
})

it('主库删除失败后只为开启的 MT 人物识别重新检查服务', { timeout: 10000 }, async t => {
  assert.match(PATHS.DB_PATH, /photomap-test-/)
  const { default: http } = await import('node:http')
  const { saveFaceService } = await import('../src/services/faceClient')
  const { savePeopleProvider } = await import('../src/services/faceTask')
  const { saveSwitches } = await import('../src/services/ai/store')
  const requests = t.mock.method(http, 'request', () => { throw new Error('模拟服务未连接') })
  prepareDB()
  getDB().exec("INSERT INTO photos(id,storageKey) VALUES('face','face.jpg')")
  saveFaceService({ address: 'http://127.0.0.1:5250', key: 'test' })
  savePeopleProvider('mt')
  t.mock.method(fs, 'unlink', async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) })
  saveSwitches('facial-recognition', [''], false)
  assert.equal((await resetDatabase()).success, false)
  assert.equal(requests.mock.callCount(), 0)
  saveSwitches('facial-recognition', [''], true)
  assert.equal((await resetDatabase()).success, false)
  assert.equal(requests.mock.callCount(), 1)
  assert.equal(String(requests.mock.calls[0].arguments[0]), 'http://127.0.0.1:5250/check')
})
