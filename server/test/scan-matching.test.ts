import assert from 'node:assert/strict'
import { after, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
after(home.cleanup)
const { getDB, getSetting, prepareDB } = await import('../src/db')
const { recomputeEditDetection } = await import('../src/services/editDetection')
const { recomputeSequenceGroups } = await import('../src/services/sequenceGroups')
const { markMatchingPending, settleMatching } = await import('../src/services/scanMatching')
prepareDB()
const db = getDB()
const results = () => db.prepare(`SELECT id,isEdited,editReasons,originalPhotoId,seqGroupId,seqIndex,seqKind
  FROM photos ORDER BY rowid`).all()

it('跨批的原片、尺寸平票和连拍与完整重算一致，未变时不写照片', async () => {
  const insert = db.prepare(`INSERT INTO photos(id,title,storageKey,dateTaken,subSecTimeOriginal,exif,burstUuid,fileSize)
    VALUES(?,?,?,'2025-01-01T00:00:00',?,?,?,?)`)
  db.transaction(() => {
    for (let i = 0; i < 1026; i++) {
      const name = i === 1025 ? 'export-edit' : String(i)
      const exif = JSON.stringify({ Model: 'camera', ImageWidth: i % 2 ? 400 : 600, ImageHeight: 300 })
      insert.run(String(i), name, '/photos/' + name + '.jpg', String(i === 1025 ? 0 : i), exif, i % 512 === 0 ? 'burst' : null, i)
    }
    db.exec("UPDATE photos SET exif='invalid' WHERE id IN ('3','4')")
    db.exec(`UPDATE photos SET bodySerial='sony', releaseMode='Continuous', shutterCount=CAST(id AS INTEGER),
      seqNumber=CAST(id AS INTEGER) WHERE id IN ('510','511');
      UPDATE photos SET bodySerial='canon', bracketMode='AEB', bracketShot=CAST(id AS INTEGER)-1021
      WHERE id IN ('1022','1023')`)
  })()
  recomputeEditDetection()
  recomputeSequenceGroups()
  const expected = results()
  for (const [a, b] of [['510','511'], ['1022','1023']]) {
    const group = db.prepare('SELECT seqGroupId FROM photos WHERE id=?').pluck()
    assert.ok(group.get(a))
    assert.equal(group.get(a), group.get(b))
  }
  db.exec('UPDATE photos SET isEdited=NULL,editReasons=NULL,originalPhotoId=NULL,seqGroupId=NULL,seqIndex=NULL,seqKind=NULL')
  markMatchingPending()
  assert.equal(await settleMatching(), true)
  assert.deepEqual(results(), expected)
  assert.equal(getSetting('scanMatchingPending'), null)
  markMatchingPending()
  assert.equal(await settleMatching(), false)
  assert.equal(await settleMatching(), false)
})

it('计算期间修改输入时重试，写回失败后保留待办并整体回滚', async () => {
  markMatchingPending()
  const work = settleMatching()
  db.exec("UPDATE photos SET software='Lightroom' WHERE id IN ('1','900')")
  markMatchingPending()
  await work
  const actual = results()
  recomputeEditDetection()
  recomputeSequenceGroups()
  assert.deepEqual(actual, results())
  db.exec("UPDATE photos SET isEdited=NULL WHERE id IN ('1','900')")
  const before = results()
  markMatchingPending()
  db.exec(`CREATE TEMP TRIGGER reject_match BEFORE UPDATE OF isEdited ON photos WHEN NEW.id='900'
    BEGIN SELECT RAISE(ABORT, 'write failure'); END`)
  await assert.rejects(settleMatching(), /write failure/)
  assert.deepEqual(results(), before)
  assert.ok(getSetting('scanMatchingPending'))
  db.exec('DROP TRIGGER reject_match')
  await settleMatching()
  assert.deepEqual(results(), actual)
})

it('地名持续写入不打断匹配，补读拍摄时间产生的新待办不会被清掉', async () => {
  db.exec("INSERT INTO place_groups (id,lat,lng,anchorLat,anchorLng) VALUES (1,1,2,1,2)")
  for (const times of [false, true]) {
    db.exec("INSERT OR REPLACE INTO photos(id,storageKey,software) VALUES ('new','/photos/new.jpg','Lightroom')")
    markMatchingPending()
    let ticks = 0
    const tick = () => {
      ticks++
      if (times) {
        db.prepare("UPDATE photos SET dateTaken=? WHERE id='new'").run(new Date(ticks * 1000).toISOString())
        markMatchingPending()
      } else db.prepare('UPDATE place_groups SET city=? WHERE id=1').run(String(ticks))
      timer = setImmediate(tick)
    }
    let timer = setImmediate(tick)
    try {
      await settleMatching()
      assert.ok(ticks >= 2)
      assert.equal(db.prepare("SELECT isEdited FROM photos WHERE id='new'").pluck().get(), 1)
      assert.equal(!!getSetting('scanMatchingPending'), times)
    } finally { clearImmediate(timer) }
  }
})
