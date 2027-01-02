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
  compare(1)
  const calls = compare(2)
  db.exec("INSERT INTO album_photos VALUES (2,'p12',1,''),(2,'p13',1,'')")
  assert.equal(compare(2), calls)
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
it('后台快照与同一库直接查询逐字段一致，可以取消', async () => {
  const { readAlbum } = await import('../src/services/albumRead')
  const controller = new AbortController()
  const result = await readAlbum({ kind: 'suggestions', body: {} }, controller.signal)
  assert.deepEqual(result, querySuggestions({}))
  const pending = readAlbum({ kind: 'ids', id: 1 }, controller.signal)
  controller.abort()
  assert.equal(await pending, undefined)
})
