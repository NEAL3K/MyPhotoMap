import assert from 'node:assert/strict'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { setTimeout as wait } from 'node:timers/promises'
import { useTempHome } from './helpers'

test('跨启动排版只接受完整的当前版本，修改和中断不能让旧结果复活', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { prepareDB, getDB, closeDB, currentDatabaseId } = await import('../src/db')
  const { photoIndex, invalidatePhotoIndex } = await import('../src/services/photoIndex')
  const { readLayout, reserveLayout, saveLayout } = await import('../src/services/layoutCache')
  const { broadcastEvent } = await import('../src/services/websocket')
  prepareDB()
  getDB().exec("INSERT INTO photos(id,storageKey,scanRoot) VALUES('a','A/a.jpg','A')")
  getDB().exec('CREATE TRIGGER layout_v0_photos_INSERT AFTER INSERT ON photos BEGIN SELECT 1; END')
  const first = await photoIndex()
  closeDB()
  prepareDB()
  const db = getDB()
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='layout_v0_photos_INSERT'").get(), undefined)
  const id = currentDatabaseId()!
  const token = () => db.prepare('SELECT token FROM gallery_layout').pluck().get()
  const old = token()
  assert.deepEqual(await photoIndex(), first)
  assert.equal(token(), old)
  db.exec("UPDATE photos SET previewLastViewedAt=1")
  assert.equal(token(), old)
  db.exec("BEGIN; UPDATE photos SET rating=3; ROLLBACK")
  assert.equal(token(), old)
  for (const damage of ["version=0", "databaseId='other'", "body=x'01'", 'body=NULL']) {
    db.exec('UPDATE gallery_layout SET ' + damage)
    invalidatePhotoIndex()
    assert.equal(readLayout(db, id), undefined)
    assert.deepEqual(await photoIndex(), first)
    assert.deepEqual(readLayout(db, id), first.compressed)
  }
  const interrupted = reserveLayout(db, id)!
  const newer = reserveLayout(db, id)!
  assert.equal(saveLayout(db, interrupted, first.compressed), false)
  assert.equal(readLayout(db, id), undefined)
  db.exec("UPDATE photos SET rating=2")
  assert.equal(saveLayout(db, newer, first.compressed), false)
  for (const sql of [
    "UPDATE photos SET userTags='[\"tag\"]'", "UPDATE photos SET portfolioPick=1", "UPDATE photos SET isEdited=1",
    "UPDATE photos SET scanRoot='B',storageKey='B/a.jpg'", "UPDATE photos SET manualLng=120,manualLat=30",
    "INSERT INTO pick_sources(photoId,mainStamp) VALUES('a','stamp')",
    "UPDATE pick_sources SET mainStamp='updated'", "DELETE FROM pick_sources",
    "INSERT OR REPLACE INTO settings(key,value) VALUES('libraryPreviewModes','{}')",
    "UPDATE settings SET value='{\"B\":\"off\"}' WHERE key='libraryPreviewModes'",
    "DELETE FROM settings WHERE key='libraryPreviewModes'",
    "INSERT INTO photos(id,storageKey) VALUES('b','b.jpg')", "DELETE FROM photos WHERE id='b'",
    "INSERT INTO photos(id,storageKey) VALUES('b','b.jpg')",
  ]) {
    invalidatePhotoIndex()
    await photoIndex()
    assert.ok(token())
    db.exec(sql)
    assert.equal(token(), undefined, sql)
  }
  invalidatePhotoIndex()
  await photoIndex()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const mark = (rating: number) => {
    db.prepare('UPDATE photos SET rating=? WHERE id=?').run(rating, 'a')
    broadcastEvent({ type: 'albums-changed', photos: [{ id: 'a', rating }] })
  }
  mark(3)
  t.mock.timers.tick(59_000)
  mark(4)
  t.mock.timers.tick(59_999)
  assert.equal(token(), undefined)
  t.mock.timers.tick(1)
  for (let i = 0; i < 100 && !readLayout(db, id); i++) await wait(5)
  const saved = readLayout(db, id)!
  assert.ok(saved)
  db.exec('DELETE FROM gallery_layout')
  invalidatePhotoIndex()
  assert.deepEqual(gunzipSync(saved), gunzipSync((await photoIndex()).compressed))
  mark(5)
  t.mock.timers.tick(299_999)
  assert.equal(token(), undefined)
  t.mock.timers.tick(1)
  for (let i = 0; i < 100 && !readLayout(db, id); i++) await wait(5)
  assert.ok(readLayout(db, id))
  assert.equal(db.prepare("SELECT rating FROM photos WHERE id='a'").pluck().get(), 5)
})
