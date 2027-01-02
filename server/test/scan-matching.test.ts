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
  })()
  recomputeEditDetection()
  recomputeSequenceGroups()
  const expected = results()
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
  assert.equal(getSetting('scanMatchingPending'), '1')
  db.exec('DROP TRIGGER reject_match')
  await settleMatching()
  assert.deepEqual(results(), actual)
})
