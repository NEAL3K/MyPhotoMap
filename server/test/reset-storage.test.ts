import assert from 'node:assert/strict'
import { after, describe, it, mock } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

const { PATHS } = await import('../src/config')
const { getDB, prepareDB } = await import('../src/db')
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
