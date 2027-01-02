import assert from 'node:assert/strict'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { useTempHome } from './helpers'

test('重启后电脑时区改变，无时区的照片按当前时区重新排序', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const previous = process.env.TZ
  t.after(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  const { getDB, closeDB, prepareDB } = await import('../src/db')
  const { photoIndex } = await import('../src/services/photoIndex')
  const order = async () => JSON.parse(gunzipSync((await photoIndex()).compressed).toString()).rows.map((r: string[]) => r[0])
  process.env.TZ = 'UTC'
  prepareDB()
  getDB().exec(`INSERT INTO photos(id,storageKey,dateTaken,tzOffset) VALUES
    ('local','local.jpg','2025-01-01T10:00:00',NULL),
    ('fixed','fixed.jpg','2025-01-01T08:00:00','+00:00')`)
  assert.deepEqual(await order(), ['local', 'fixed'])
  closeDB()
  process.env.TZ = 'Asia/Tokyo'
  prepareDB()
  assert.deepEqual(await order(), ['fixed', 'local'])
  // 旧版缓存没有时区列，升级后不能按当前时区认领旧内容。
  getDB().exec('ALTER TABLE gallery_layout DROP COLUMN timeZone')
  closeDB()
  process.env.TZ = 'UTC'
  prepareDB()
  assert.deepEqual(await order(), ['local', 'fixed'])
})
