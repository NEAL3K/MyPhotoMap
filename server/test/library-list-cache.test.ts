import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()
const { PATHS } = await import('../src/config')
const { getDB, prepareDB } = await import('../src/db')
const { listLibraries, listLibraryMaintSummary } = await import('../src/services/libraries')
const { pinLibraryCover } = await import('../src/services/libraryCovers')
const { refreshLibraryStorage } = await import('../src/services/libraryStorage')
const { scanOnce } = await import('../src/services/scan')
const { resetDatabase } = await import('../src/services/reset')
const { exiftool } = await import('exiftool-vendored')

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

test('图库列表复用时仍核对在线状态，扫描、照片变化和重置后按新数据展示', async () => {
  assert.equal(path.dirname(PATHS.DATA_DIR), home.dir)
  prepareDB()
  const dir = path.join(home.dir, 'samples')
  fs.mkdirSync(dir)
  const add = async (name: string, r: number) => {
    await sharp({ create: { width: 80, height: 60, channels: 3, background: { r, g: 120, b: 160 } } })
      .jpeg().toFile(path.join(dir, name))
  }
  assert.deepEqual(await listLibraries(), [])
  await add('one.jpg', 80)
  await scanOnce(dir)
  const [first] = await listLibraries()
  assert.equal(first.photoCount, 1)
  assert.equal(first.online, true)
  assert.equal(first.covers.length, 1)
  // 自动封面首次写入会标记图库，下一次读取处理完标记后应一直复用。
  assert.ok(getDB().prepare("SELECT 1 FROM auto_covers WHERE kind='library'").get())
  const settled = (await listLibraries(false))[0].covers
  const writes = getDB().prepare('SELECT total_changes()').pluck()
  const before = writes.get()
  for (let i = 0; i < 3; i++) assert.equal((await listLibraries(false))[0].covers, settled)
  assert.equal(writes.get(), before)
  await add('two.jpg', 200)
  await scanOnce(dir)
  await refreshLibraryStorage()
  assert.equal(listLibraryMaintSummary()[0].photoCount, 2)
  const [second] = await listLibraries()
  assert.equal(second.covers.length, 2)
  const id = second.covers[1].id
  const db = getDB()
  db.prepare("UPDATE photos SET portfolioPick = 1, dateTaken = '2001-02-03T04:05:06' WHERE id = ?").run(id)
  assert.equal(pinLibraryCover(second.root, 0, id), true)
  const [changed] = await listLibraries()
  assert.equal(changed.editedCount, 1)
  assert.equal(changed.dateFrom, '2001-02-03')
  assert.equal(changed.covers[0].id, id)
  assert.equal(changed.covers[0].pinned, true)
  db.prepare("INSERT INTO trash(photoId, addedAt) VALUES (?, datetime('now'))").run(id)
  assert.equal((await listLibraries())[0].covers.length, 1)
  db.exec('DELETE FROM trash')
  assert.equal((await listLibraries())[0].covers[0].id, id)

  fs.renameSync(dir, dir + '-away')
  assert.equal((await listLibraries())[0].online, false)
  await assert.rejects(scanOnce(dir))
  assert.equal((await listLibraries())[0].photoCount, 2)
  fs.renameSync(dir + '-away', dir)
  assert.equal((await listLibraries())[0].online, true)
  assert.equal((await resetDatabase()).success, true)
  assert.deepEqual(await listLibraries(), [])
  assert.deepEqual(listLibraryMaintSummary(), [])
  assert.equal((await scanOnce(dir)).added, 2)
  assert.equal((await listLibraries())[0].photoCount, 2)
})
