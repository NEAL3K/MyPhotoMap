import assert from 'node:assert/strict'
import { after, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
after(home.cleanup)
const { prepareDB, getDB, closeDB } = await import('../src/db')
const { assignPlaceGroups, checkUnchangedPlaces, resolvePhotos, settlePlaces } = await import('../src/services/places')
prepareDB()

// 先在保存点内走完整入口，退回到完全相同的输入（包括自增组号），再走增量入口。
function compare() {
  const db = getDB()
  const read = () => ({
    photos: db.prepare('SELECT * FROM photos ORDER BY id').all(),
    groups: db.prepare('SELECT * FROM place_groups ORDER BY id').all(),
    raw: db.prepare('SELECT * FROM place_raw ORDER BY groupId').all(),
  })
  db.exec('SAVEPOINT reference')
  assignPlaceGroups()
  resolvePhotos()
  const expected = read()
  db.exec('ROLLBACK TO reference; RELEASE reference')
  settlePlaces()
  assert.deepEqual(read(), expected)
}

it('随机增删、还原、移动、改坐标和时间后逐轮对照整库分组和地名', () => {
  const db = getDB()
  db.exec(`INSERT INTO favorite_places(name,lat,lng,radius,createdAt,updatedAt) VALUES('公园',1,2,300,'','')`)
  let seed = 123
  const random = (n: number) => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) % n
  const add = db.prepare('INSERT INTO photos(id,storageKey,latitude,longitude,dateTaken) VALUES(?,?,?,2,?)')
  const time = () => random(4) ? new Date(random(72) * 3600000).toISOString() : null
  const lat = () => 1 + random(20) / 1000
  db.exec('CREATE TEMP TABLE saved AS SELECT id,storageKey,latitude,longitude,dateTaken,placeGroupId,manualLat,manualLng,placeOverride FROM photos')
  for (let i = 0; i < 60; i++) {
    for (let j = 0; j < 3; j++) {
      const id = String(i * 3 + j)
      add.run(id, id, lat(), time())
    }
    const id = String(random(3 * i + 3))
    db.prepare('UPDATE photos SET latitude=?,dateTaken=?,storageKey=storageKey||? WHERE id=?').run(i % 5 ? lat() : null, time(), 'x', id)
    db.prepare("UPDATE photos SET manualLat=?,manualLng=2,placeOverride='手填' WHERE id=?").run(lat(), String(random(3 * i + 3)))
    db.exec(`INSERT INTO saved SELECT id,storageKey,latitude,longitude,dateTaken,placeGroupId,manualLat,manualLng,placeOverride FROM photos WHERE id='${id}';
      DELETE FROM photos WHERE id='${id}'`)
    if (i % 3 === 2) db.exec(`INSERT INTO photos(id,storageKey,latitude,longitude,dateTaken,placeGroupId,manualLat,manualLng,placeOverride) SELECT * FROM saved;
      DELETE FROM saved`)
    if (i % 4 === 1) db.exec(`UPDATE place_groups SET overrideName='组名',city='城市',country='国家' WHERE id=(SELECT MIN(id) FROM place_groups)`)
    if (i % 7 === 5) db.exec('DELETE FROM place_groups WHERE id=(SELECT MAX(id) FROM place_groups)')
    compare()
  }
})

it('中心移走后下一轮才重新分配，失败回滚并在重开后补算', () => {
  const db = getDB()
  db.exec(`DELETE FROM photos;
    INSERT INTO photos(id,storageKey,latitude,longitude) VALUES('a','a',1,2),('b','b',1,2),('c','c',1,2)`)
  compare()
  db.exec("UPDATE photos SET latitude=CASE WHEN id='a' THEN 0.997 ELSE 1.003 END")
  compare()
  assert.equal(db.prepare('SELECT COUNT(*) FROM place_groups').pluck().get(), 1)
  db.exec("UPDATE photos SET locationName='旧地名' WHERE id='a'")
  db.exec("CREATE TEMP TRIGGER reject BEFORE UPDATE OF locationName ON photos BEGIN SELECT RAISE(ABORT,'failed'); END")
  assert.throws(() => settlePlaces(), /failed/)
  closeDB()
  prepareDB()
  compare()
  assert.equal(getDB().prepare('SELECT COUNT(*) FROM place_groups').pluck().get(), 2)
})

it('只改时间不重写相同地名，组名改变才写回同组成员', () => {
  const db = getDB()
  db.exec(`DELETE FROM photos;
    INSERT INTO photos(id,storageKey,latitude,longitude) VALUES('a','a',1,2),('b','b',1,2),('c','c',3,4)`)
  settlePlaces()
  db.exec(`CREATE TEMP TABLE writes(id TEXT);
    CREATE TEMP TRIGGER written AFTER UPDATE OF locationName ON photos BEGIN INSERT INTO writes VALUES(NEW.id); END;
    UPDATE photos SET dateTaken='2025-01-01T00:00:00' WHERE id='a'`)
  compare()
  const ids = () => db.prepare('SELECT id FROM writes ORDER BY id').pluck().all()
  assert.deepEqual(ids(), [])
  db.exec("DELETE FROM writes; UPDATE place_groups SET city='城市' WHERE id=(SELECT placeGroupId FROM photos WHERE id='a')")
  compare()
  assert.deepEqual(ids(), ['a', 'b'])
  db.exec('DELETE FROM writes')
  settlePlaces()
  assert.deepEqual(ids(), [])
})

it('旧库没有匹配待办时也修正组号有效但已过期的地名和城市，只登记一次', () => {
  const db = getDB()
  db.exec(`DELETE FROM photos; DELETE FROM place_groups; DELETE FROM settings; DELETE FROM favorite_places;
    INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng,autoName,city) VALUES(71,1,2,1,2,'湖边','新城');
    INSERT INTO photos(id,storageKey,latitude,longitude,placeGroupId,locationName,city)
      VALUES('old','old',1,2,71,'旧名','旧城');
    DROP TABLE place_pending; DROP TABLE place_pending_groups`)
  prepareDB()
  assert.deepEqual(db.prepare('SELECT id FROM place_pending_groups').pluck().all(), [71])
  assert.deepEqual([...settlePlaces().changed], ['old'])
  assert.deepEqual(db.prepare('SELECT locationName,city FROM photos').get(), { locationName: '湖边', city: '新城' })
  prepareDB()
  assert.equal(db.prepare('SELECT count(*) FROM place_pending').pluck().get(), 0)
  db.exec("UPDATE photos SET storageKey='new'")
  assert.equal(db.prepare('SELECT count(*) FROM place_pending').pluck().get(), 0)
})

it('旧触发器少监听一列时换新并补登记一次，定义相同不写库', async () => {
  const { preparePlacePending } = await import('../src/services/placePending')
  const db = getDB()
  db.exec(`DELETE FROM photos; DELETE FROM place_groups;
    INSERT INTO photos(id,storageKey,latitude,longitude) VALUES ('a','a',1,2),('b','b',NULL,NULL)`)
  settlePlaces()
  const definition = db.prepare("SELECT sql FROM sqlite_master WHERE name='place_changed'").pluck().get() as string
  db.exec('DROP TRIGGER place_changed')
  db.exec(definition.replace(', manualCity', ''))
  db.exec("UPDATE photos SET manualCity='旧城' WHERE id='a'")
  assert.equal(db.prepare('SELECT count(*) FROM place_pending').pluck().get(), 0)
  closeDB()
  prepareDB()
  const upgraded = getDB()
  assert.deepEqual(upgraded.prepare('SELECT id FROM place_pending ORDER BY id').pluck().all(), ['a', 'b'])
  assert.equal(upgraded.prepare('SELECT count(*) FROM place_pending_groups').pluck().get(), 1)
  settlePlaces()
  upgraded.exec("UPDATE photos SET manualCity='新城' WHERE id='a'")
  assert.deepEqual(upgraded.prepare('SELECT id FROM place_pending').pluck().all(), ['a'])
  settlePlaces()
  closeDB()
  const reopened = getDB()
  // query_only 连删建触发器这种 total_changes() 不计数的写入也会拒绝。
  reopened.pragma('query_only=ON')
  try {
    preparePlacePending(reopened)
    assert.equal(reopened.prepare('SELECT count(*) FROM place_pending').pluck().get(), 0)
    assert.equal(reopened.prepare('SELECT count(*) FROM place_pending_groups').pluck().get(), 0)
  } finally { reopened.pragma('query_only=OFF') }
})

it('移除后分批核对升级待办，保留过期地名、失效组号和越界照片', async () => {
  const db = getDB()
  db.exec(`DELETE FROM photos; DELETE FROM place_groups;
    INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng,autoName,city) VALUES(72,1,2,1,2,'湖边','新城');
    INSERT INTO photos(id,storageKey,latitude,longitude,placeGroupId,locationName) VALUES
      ('old','old',1,2,72,'旧地名'), ('missing','missing',1,2,73,NULL), ('far','far',3,4,72,NULL);
    INSERT INTO photos(id,storageKey) WITH RECURSIVE seq(n) AS (
      SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<1200
    ) SELECT 'photo-'||n,'file-'||n FROM seq;
    INSERT OR IGNORE INTO place_pending SELECT id FROM photos`)
  await checkUnchangedPlaces()
  assert.ok((db.prepare('SELECT count(*) FROM place_pending').pluck().get() as number) < 1024)
  compare()
})
