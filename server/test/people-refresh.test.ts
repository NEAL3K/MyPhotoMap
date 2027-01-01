import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { model } from './people-fixture'

const dir = mkdtempSync(join(tmpdir(), 'people-refresh-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
const { prepareDB, getDB, closeDB, closeUsageDB } = await import('../src/db')
const { saveFeature, writeResult, photo } = await import('../src/services/ai/store')
const { refreshPeople, faceModelKey } = await import('../src/services/peopleAi')
const { stageFaces } = await import('../src/services/faceResults')
const { listPeople, getFaceModel, renamePerson, hidePeople } = await import('../src/services/people')

test('刷新只归类进入人物页时已保存的人脸', async t => {
  prepareDB()
  t.after(() => {
    closeDB()
    closeUsageDB()
    rmSync(dir, { recursive: true, force: true })
  })
  const db = getDB()
  const feature = { task: model.task, model, active: model, chosen: null, error: null }
  const save = (id: string) => {
    db.prepare('INSERT INTO photos(id,storageKey,fileSize,lastModified) VALUES (?,?,1,?)').run(id, id, 'now')
    const pic = photo(id)!
    writeResult(model, pic, null, null)
    const vec = new Float32Array(512)
    vec[0] = 1
    stageFaces(id, faceModelKey(model), pic.fingerprint, { source: 'original', width: 400, height: 220 },
      [{ box: { x: 0, y: 0, w: 1, h: 1 }, score: 1, vec, crop: null }])
  }
  save('a')
  save('b')
  save('c')
  await t.test('换模型期间保留暂存结果', async () => {
    saveFeature({ ...feature, active: { ...model, revision: 'previous' } })
    await refreshPeople()
    assert.equal(getFaceModel(), '')
  })
  saveFeature(feature)
  await t.test('并发刷新共用一次归类，期间保存的结果留到下一次', async () => {
    const first = refreshPeople()
    save('d')
    assert.equal(refreshPeople(), first)
    await first
    assert.deepEqual(listPeople().map(p => p.photoCount), [3])
    await refreshPeople()
    assert.deepEqual(listPeople().map(p => p.photoCount), [4])
  })
  const pending = () => db.prepare('SELECT COUNT(*) FROM face_scans WHERE needsGrouping=1').pluck().get() as number
  await t.test('没有新暂存结果时继续上次发布后中断的分组', async () => {
    save('e')
    db.exec(`CREATE TEMP TRIGGER interrupt_group BEFORE UPDATE OF personId ON faces
      WHEN NEW.photoId='e' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`)
    try {
      await assert.rejects(refreshPeople(), /interrupted/)
    } finally {
      db.exec('DROP TRIGGER interrupt_group')
    }
    assert.equal(pending(), 1)
    await refreshPeople()
    assert.equal(pending(), 0)
    assert.deepEqual(listPeople().map(p => p.photoCount), [5])
  })
  await t.test('分批发布和分段读取期间改名、隐藏，所有人脸仍有归属', async () => {
    const { id } = listPeople()[0]
    const count = 1600
    db.transaction(() => {
      for (let i = 0; i < count; i++) save(String(i))
    })()
    const refresh = refreshPeople()
    assert.ok(pending() > 0 && pending() < count)
    await renamePerson(id, '甲')
    // 等最后一批发布完，再让分组读完第一段特征。
    for (let i = 0; i < count && pending() < count; i++) await setImmediate()
    assert.equal(pending(), count)
    await setImmediate()
    await hidePeople([id], true)
    await refresh
    assert.equal(pending(), 0)
    assert.deepEqual(listPeople().map(p => [p.id, p.name, p.hidden, p.photoCount]), [[id, '甲', true, count + 5]])
    assert.equal(db.prepare(`SELECT COUNT(*) FROM faces f LEFT JOIN face_marks m ON m.id=f.markId
      WHERE COALESCE(m.personId,f.personId)=?`).pluck().get(id), count + 5)
  })
  await t.test('没有新脸时不写数据库', async () => {
    const changes = () => db.prepare('SELECT total_changes()').pluck().get()
    const before = changes()
    await refreshPeople()
    assert.equal(changes(), before)
  })
})
