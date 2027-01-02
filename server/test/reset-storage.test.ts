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
