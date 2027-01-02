import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB, setSetting } = await import('../src/db')
const { listAlbumPhotos } = await import('../src/services/albums')
const { querySuggestions } = await import('../src/services/suggestions')
before(() => {
  prepareDB()
  setSetting('residenceCities', '["云城"]')
  const db = getDB()
  db.exec(`INSERT INTO place_groups (id,lat,lng,anchorLat,anchorLng) VALUES (1,20,100,20,100),(2,20,100,20,100);
    INSERT INTO albums (id,name,createdAt,updatedAt,filter) VALUES (1,'山间','','','{"cities":["山城"]}'),(2,'手动','','',NULL);
    INSERT INTO album_photos VALUES (1,'p1',-1,''),(1,'p0',1,''),(2,'p10',1,''),(2,'p11',1,'')`)
  const add = db.prepare('INSERT INTO photos(id,dateTaken,city,placeGroupId,isEdited,locationName,tzOffset) VALUES (?,?,?,?,?,?,?)')
  for (let i = 119; i >= 0; i--) {
    const day = 1 + Math.floor(i / 40)
    add.run('p' + i, i ? `2026-03-0${day}T10:00:00.000` : null, i ? '山城' : null, 1 + i % 2, i % 3 ? 1 : 0, '山谷', '+11:00')
  }
})
after(() => home.cleanup())

it('逐字段对照原建议，包括同刻顺序、手动覆盖、两个地点和缺失日期', () => {
  const results = [{}, { presetId: 'event', overrides: { editedOnly: true, minPhotos: 5, denseMinPhotos: 5, awayOnly: true } }].map(querySuggestions)
  assert.ok(results[0].groups.some(g => g.hidden.coveredByAlbums))
  // 旧版结果的完整 JSON 指纹，数组和字段顺序也参与比较。
  assert.equal(createHash('sha256').update(JSON.stringify(results)).digest('hex'), '250adefd878297daf9908510e4fd1eb617d7f087707c8584549813e5013be505')
})

it('纯编号与旧接口逐张一致，成员翻倍不增加查询次数', async t => {
  const { albumMemberIds } = await import('../src/services/albumMembers')
  const db = getDB()
  const spy = t.mock.method(db, 'prepare')
  function compare(id: number) {
    const expected = listAlbumPhotos(id).photos.map(p => p.id)
    spy.mock.resetCalls()
    assert.deepEqual(albumMemberIds(id), expected)
    return spy.mock.callCount()
  }
  const { listLoosePhotos } = await import('../src/services/albums')
  assert.deepEqual(albumMemberIds('loose'), listLoosePhotos().photos.map(p => p.id))
  compare(1)
  const calls = compare(2)
  db.exec("INSERT INTO album_photos VALUES (2,'p12',1,''),(2,'p13',1,'')")
  assert.equal(compare(2), calls)
})

it('照片数和日期分段翻倍时，建议查询次数不随之增加', t => {
  const db = getDB()
  const spy = t.mock.method(db, 'prepare')
  const count = () => {
    spy.mock.resetCalls()
    querySuggestions({})
    return spy.mock.callCount()
  }
  const before = count()
  db.exec('SAVEPOINT more_days')
  try {
    db.exec(`INSERT INTO photos(id,dateTaken,city,placeGroupId,isEdited,locationName,tzOffset)
      SELECT 'b'||id, replace(dateTaken,'2026-03','2026-05'),city,placeGroupId,isEdited,locationName,tzOffset FROM photos`)
    assert.equal(count(), before)
  } finally {
    db.exec('ROLLBACK TO more_days; RELEASE more_days')
  }
})

it('视口只取附近的照片，全景超过节点上限时仍保留每张的位置和顺序', async () => {
  const { visibleCells } = await import('../../web/src/utils/albumViewport')
  const cells = Array.from({ length: 300 }, (_, i) => ({ id: String(i), x: i * 71, y: 0 }))
  const near = visibleCells(cells, { x: -710, y: 0, k: 1 }, 200, 100, 66, 32)
  assert.deepEqual(near.cards, cells.filter(c => c.x + 66 >= 710 - 132 && c.x <= 910 + 132))
  const fit = visibleCells(cells, { x: 0, y: 0, k: 0.01 }, 300, 100, 66, 32)
  assert.ok(fit.cards.length <= 32)
  assert.deepEqual(fit.overview, cells)
})
it('全景拖动和点选保留已画好的缩略图，不重新请求', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  let requests = 0
  const noop = () => {}
  const context = new Proxy({ drawImage: noop }, { get: (obj, key) => Reflect.get(obj, key) ?? noop })
  const canvas = () => ({ getContext: () => context, width: 0, height: 0 }) as unknown as HTMLCanvasElement
  const view = createOverview(canvas, () => ({
    naturalWidth: 96, naturalHeight: 96,
    set src(_value: string) { requests++ },
    decode: async () => {},
  }) as HTMLImageElement)
  const cells = Array.from({ length: 400 }, (_, i) => ({
    x: i % 20 * 72, y: Math.floor(i / 20) * 72, id: String(i), p: { thumbnailUrl: String(i) },
  }))
  const screen = canvas()
  const paint = (x: number, picked = false) => view.paint(screen, cells, { x, y: 0, k: 0.5 }, 800, 800, 66,
    picked ? new Set(['0']) : null, () => false)
  paint(0)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, cells.length)
  for (const c of cells) Object.assign(c.p, { miniThumbnailUrl: 'mini/' + c.id })
  paint(10)
  paint(10, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, cells.length)
  view.cancel()
})

it('后台快照与同一库直接查询逐字段一致，可以取消', async () => {
  const { readAlbum } = await import('../src/services/albumRead')
  const controller = new AbortController()
  const result = await readAlbum({ kind: 'suggestions', body: {} }, controller.signal)
  assert.deepEqual(result, querySuggestions({}))
  const pending = readAlbum({ kind: 'ids', id: 1 }, controller.signal)
  controller.abort()
  assert.equal(await pending, undefined)
})

it('墙面、散页、相纸顺序逐项对照，替换同数量成员也要更新', async () => {
  const { listAlbums, getLoose, backdropSample, getAlbum } = await import('../src/services/albums')
  const db = getDB()
  db.exec(`INSERT OR IGNORE INTO album_photos VALUES (2,'p12',1,''),(2,'p13',1,'');
    UPDATE photos SET thumbnailUrl='/thumb/'||id;
    INSERT INTO albums (id,name,createdAt,updatedAt,filter) VALUES (3,'空册','','',NULL);
    UPDATE photos SET city='外城' WHERE id IN ('p10','p11','p12','p13','p14','p15','p16')`)
  const snapshot = () => {
    const list = listAlbums()
    for (const item of list) assert.deepEqual(getAlbum(item.id), item)
    return [list, getLoose(), backdropSample([{ id: 1, count: 5 }, { id: 2, count: 4 }, { id: 'loose', count: 3 }], 15)]
  }
  const before = snapshot()
  assert.deepEqual(snapshot(), before)
  db.exec("UPDATE album_photos SET photoId='p15' WHERE photoId='p10' AND albumId=2")
  const after = snapshot()
  assert.notDeepEqual(after, before)
  db.exec('UPDATE photos SET portfolioPick=-1')
  const short = snapshot()
  assert.equal(createHash('sha256').update(JSON.stringify([before, after, short])).digest('hex'), '8f6655732122fad271f9e08f9fc8d2dccdb94ba933f2606f1883bbcb9bf3d106')
})
