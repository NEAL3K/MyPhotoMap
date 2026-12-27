import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import type { PhotoFilter } from '../src/services/photoFilter'
import { useTempHome } from './helpers'
import { decodeFilterQuery, encodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import { cleanFilter, removeDim } from '../../web/src/utils/filterSummary'

const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { assignPlaceGroups } = await import('../src/services/places')
const { fillPlaces, restoreFills } = await import('../src/services/placeFill')
const { createAlbum, getAlbum, listAlbumPhotos, updateAlbum, addPhotos, removePhotos } = await import('../src/services/albums')
const { queryPhotoIds } = await import('../src/services/photoQuery')
const { listDismissed } = await import('../src/services/suggestions')
const { computeAlbumFacets } = await import('../src/services/albumFacets')

before(() => prepareDB())
after(() => home.cleanup())
beforeEach(() => {
  getDB().exec(`DELETE FROM albums; DELETE FROM dismissed_suggestions; DELETE FROM photos; DELETE FROM place_groups;
    INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken) VALUES
    ('a','a','a',10,10,'2026-01-01T12:00:00.000'), ('b','b','b',10,10,'2026-01-01T12:01:00.000'),
    ('c','c','c',11,10,'2026-01-01T12:02:00.000'), ('d','d','d',12,10,'2026-01-01T12:03:00.000')`)
  assignPlaceGroups()
})
const group = (id: string) => getDB().prepare('SELECT placeGroupId FROM photos WHERE id = ?').pluck().get(id) as number
const move = (lat: number, photoIds = ['a', 'b']) => ({ photoIds, place: { lat, lng: 10, name: null, groupId: null, city: null, country: null } })

// 两类引用用同一份条件。除了编号，还要用各自实际的成员查询检查命中的照片。
function pair(placeGroupIds = [group('a')], extra: PhotoFilter = {}) {
  const filter = { placeGroupIds, dateFrom: '2026-01-01', dateTo: '2026-01-01', ...extra }
  const { id } = createAlbum({ name: '展览', filter })
  const dismissed = getDB().prepare(`INSERT INTO dismissed_suggestions (presetId, title, dateFrom, dateTo, filter, dismissedAt)
    VALUES ('event', '展览', ?, ?, ?, '2026')`).run(filter.dateFrom, filter.dateTo, JSON.stringify(filter)).lastInsertRowid
  const current = () => getAlbum(id)!.filter!
  const ignored = () => listDismissed().find(r => r.id === Number(dismissed))!.filter
  function check(expected: string[]) {
    assert.equal(getAlbum(id)!.photoCount, expected.length)
    assert.deepEqual(listAlbumPhotos(id).photos.map(x => x.id).sort(), expected)
    assert.deepEqual(ignored(), current())
    assert.deepEqual(queryPhotoIds(ignored()).ids.sort(), expected)
    assert.equal(computeAlbumFacets(current()).total, expected.length)
    assert.equal(current().dateFrom, filter.dateFrom)
  }
  return { id, current, check, ignored }
}

test('整组移出 200 米，空组删除、再次分组和撤销后相册及忽略范围仍有原来的照片', () => {
  const p = pair()
  const old = group('a')
  p.check(['a', 'b'])
  const result = fillPlaces([move(10.003)])
  assert.equal(result.albumsChanged, true)
  assert.equal(getDB().prepare('SELECT 1 FROM place_groups WHERE id = ?').get(old), undefined)
  assert.deepEqual(p.current().placeGroupIds, [group('a')])
  p.check(['a', 'b'])
  assignPlaceGroups()
  p.check(['a', 'b'])
  assert.equal(restoreFills(JSON.parse(JSON.stringify(result.previous))).albumsChanged, true)
  assert.deepEqual(p.current().placeGroupIds, [group('a')])
  p.check(['a', 'b'])
})

test('并组前只选原组、只选目标组、两组都选以及额外条件，合并和撤销都不串组', () => {
  const a = pair(), c = pair([group('c')]), both = pair([group('a'), group('c'), group('d')])
  const restricted = pair([group('a'), group('d')], { fileNames: ['a'] })
  const check = () => {
    a.check(['a', 'b'])
    c.check(['c'])
    both.check(['a', 'b', 'c', 'd'])
    restricted.check(['a'])
  }
  check()
  const result = fillPlaces([move(11)])
  assert.equal(group('a'), group('c'))
  assert.deepEqual(a.current().placeGroupIds, [group('c')])
  assert.deepEqual(both.current().placeGroupIds, [group('c'), group('d')])
  check()
  const merged = a.current()
  assert.deepEqual(decodeFilterQuery(encodeFilterQuery(merged)), merged)
  assert.deepEqual(cleanFilter({ ...merged, placeGroupIds: [group('d')] }).placeGroupScopes, undefined)
  assert.deepEqual(removeDim(merged, 'place').placeGroupScopes, undefined)
  getDB().exec("UPDATE photos SET city = '河畔' WHERE id = 'c'")
  assert.deepEqual(queryPhotoIds({ ...merged, cities: ['河畔'] }).ids.sort(), ['a', 'b', 'c'])
  restoreFills(result.previous)
  check()
  assert.equal(a.current().placeGroupScopes, undefined)
  assert.deepEqual(c.current().placeGroupIds, [group('c')])
})

function scanNew(id: string, lat: number) {
  getDB().prepare(`INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken)
    VALUES (?, ?, ?, ?, 10, '2026-01-01T12:04:00.000')`).run(id, id, id, lat)
  assignPlaceGroups()
}

test('并组网址只允许两张，截断范围不能显示或存入整组；清空、恢复网址与原相册撤销各自生效', () => {
  const original = pair()
  const { previous } = fillPlaces([move(11)])
  scanNew('x', 11)
  const gid = group('c')
  const query = encodeFilterQuery(original.current())
  const decoded = decodeFilterQuery(query)
  assert.deepEqual(decoded, original.current())
  const facets = computeAlbumFacets(decoded)
  assert.equal(facets.total, 2)
  // 选项排除自身维度，显示整个地点组的 4 张。查询与相册保留成员限制。
  assert.equal(facets.placeGroups.find(g => g.id === gid)?.count, 4)
  assert.equal(queryPhotoIds(decodeFilterQuery({ pg: String(gid) })).total, 4)
  const broken = { ...query, pgs: String(query.pgs).slice(0, -1) }
  const save = (q: typeof query) => createAlbum({ name: '网址', filter: cleanFilter(decodeFilterQuery(q)) })
  assert.throws(() => queryPhotoIds(decodeFilterQuery(broken)), /地点组/)
  assert.throws(() => save(broken), /地点组/)
  assert.equal(getDB().prepare('SELECT COUNT(*) FROM albums').pluck().get(), 1)
  assert.deepEqual(decodeFilterQuery(mergeFilterIntoQuery(broken, {})), {})
  const restored = mergeFilterIntoQuery(broken, original.current())
  const saved = save(restored)
  assert.deepEqual(listAlbumPhotos(saved.id).photos.map(p => p.id).sort(), ['a', 'b'])
  original.check(['a', 'b'])
  restoreFills(previous)
  original.check(['a', 'b'])
  assert.equal(original.current().placeGroupScopes, undefined)
})

test('并组期间新增照片，修改日期并保存不扩大范围，撤销恢复两侧按组自动收录', () => {
  const source = pair(), target = pair([group('c')]), both = pair([group('a'), group('c')])
  const { previous } = fillPlaces([move(11)])
  scanNew('x', 11)
  const merged = () => {
    source.check(['a', 'b'])
    target.check(['c'])
    both.check(['a', 'b', 'c', 'x'])
  }
  merged()
  for (const p of [source, target, both]) {
    updateAlbum(p.id, { filter: cleanFilter({ ...p.current(), dateTo: '2026-02-01' }) })
    assert.deepEqual(p.current(), { ...p.ignored(), dateTo: '2026-02-01' })
  }
  restoreFills(previous)
  scanNew('y', 10)
  scanNew('z', 11)
  const check = (p: ReturnType<typeof pair>, expected: string[]) => {
    assert.equal(p.current().dateTo, '2026-02-01')
    assert.equal(p.current().placeGroupScopes, undefined)
    assert.deepEqual(listAlbumPhotos(p.id).photos.map(r => r.id).sort(), expected)
    assert.deepEqual(queryPhotoIds(p.ignored()).ids.sort(), expected)
  }
  check(source, ['a', 'b', 'y'])
  check(target, ['c', 'x', 'z'])
  check(both, ['a', 'b', 'c', 'x', 'y', 'z'])
})

test('移动后新建的组又有新照片加入，撤销不保留这个额外的组', () => {
  const p = pair()
  const { previous } = fillPlaces([move(13)])
  scanNew('x', 13)
  p.check(['a', 'b', 'x'])
  restoreFills(previous)
  p.check(['a', 'b'])
  assert.deepEqual(p.current().placeGroupIds, [group('a')])
})

test('并组后再次移走原范围内的全部照片，条件可以继续迁移并逐次撤销', () => {
  const p = pair(), target = pair([group('c')]), last = pair([group('d')])
  const first = fillPlaces([move(11)])
  const check = () => {
    p.check(['a', 'b'])
    target.check(['c'])
    last.check(['d'])
    assert.deepEqual(p.current().placeGroupIds, [group('a')])
  }
  check()
  const second = fillPlaces([move(12)])
  check()
  restoreFills(second.previous)
  check()
  restoreFills(first.previous)
  check()
})

test('两个原组同时并入同一个已有组，各自的相册与忽略条件跟随原照片', () => {
  const a = pair(), d = pair([group('d')]), together = pair([group('a'), group('d')])
  const check = () => {
    a.check(['a', 'b'])
    d.check(['d'])
    together.check(['a', 'b', 'd'])
  }
  const { previous } = fillPlaces([move(11), move(11, ['d'])])
  assert.deepEqual(together.current().placeGroupIds, [group('c')])
  check()
  restoreFills(previous)
  check()
})

test('拆到多个组（含已有组），撤销后去重；只移一部分则原组仍有效', () => {
  const p = pair()
  const original = p.current()
  const target = pair([group('c')])
  const partial = fillPlaces([move(11, ['a'])])
  assert.deepEqual(p.current(), original)
  p.check(['b'])
  target.check(['c'])
  restoreFills(partial.previous)
  target.check(['c'])
  p.check(['a', 'b'])
  const split = fillPlaces([move(11, ['a']), move(13, ['b'])])
  p.check(['a', 'b'])
  assert.deepEqual(new Set(p.current().placeGroupIds), new Set([group('a'), group('b')]))
  restoreFills(split.previous)
  p.check(['a', 'b'])
  assert.deepEqual(p.current().placeGroupIds, [group('a')])
})

test('撤销不覆盖后来改的条件、手动加入和移出，也不动新建的相册', () => {
  const p = pair(), other = pair()
  const result = fillPlaces([move(11)])
  updateAlbum(p.id, { filter: { placeGroupIds: [group('d')] } })
  updateAlbum(other.id, { name: '新标题', filter: { ...other.current(), dateTo: '2026-02-01' } })
  addPhotos(other.id, { ids: ['d'] })
  removePhotos(other.id, { ids: ['b'] })
  const fresh = pair([group('c')])
  restoreFills(result.previous)
  assert.deepEqual(p.current(), { placeGroupIds: [group('d')] })
  assert.deepEqual(queryPhotoIds(p.ignored()).ids.sort(), ['a', 'b'])
  assert.equal(getAlbum(other.id)!.name, '新标题')
  assert.equal(other.current().dateTo, '2026-02-01')
  assert.deepEqual(listAlbumPhotos(other.id).photos.map(x => x.id).sort(), ['a', 'd'])
  fresh.check(['c'])
})

test('并组后加选其他组，撤销只接回原条件，新增的选择保留', () => {
  const p = pair()
  const { previous } = fillPlaces([move(11)])
  updateAlbum(p.id, { filter: { ...p.current(), placeGroupIds: [group('c'), group('d')] } })
  restoreFills(previous)
  assert.deepEqual(listAlbumPhotos(p.id).photos.map(x => x.id).sort(), ['a', 'b', 'd'])
  assert.deepEqual(queryPhotoIds(p.ignored()).ids.sort(), ['a', 'b'])
})

test('保存后又改了照片的地点，旧撤销不能覆盖后来的修改', () => {
  const p = pair()
  const { previous } = fillPlaces([move(11)])
  fillPlaces([move(14, ['a'])])
  assert.throws(() => restoreFills(previous), e => (e as any).status === 409)
  assert.equal(getDB().prepare("SELECT geoLat FROM photos WHERE id = 'a'").pluck().get(), 14)
  p.check(['b'])
})

test('清空无 GPS 照片的手动坐标后撤销，重建的组仍接回原条件', () => {
  getDB().exec("UPDATE photos SET manualLat = latitude, manualLng = longitude, latitude = NULL, longitude = NULL WHERE id IN ('a','b')")
  const p = pair()
  const result = fillPlaces([{ photoIds: ['a', 'b'], place: null }])
  p.check([])
  restoreFills(result.previous)
  p.check(['a', 'b'])
})

test('写第二类引用时出错，保存和撤销都整体回滚', () => {
  const p = pair()
  const db = getDB()
  const fail = () => db.exec("CREATE TRIGGER fail BEFORE UPDATE ON dismissed_suggestions BEGIN SELECT RAISE(ABORT, 'rollback'); END")
  const state = () => ['photos', 'place_groups', 'albums', 'dismissed_suggestions'].map(t => db.prepare(`SELECT * FROM ${t}`).all())
  const initial = state()
  fail()
  assert.throws(() => fillPlaces([move(11)]), /rollback/)
  assert.deepEqual(state(), initial)
  db.exec('DROP TRIGGER fail')
  const { previous } = fillPlaces([move(11)])
  const saved = state()
  fail()
  assert.throws(() => restoreFills(previous), /rollback/)
  assert.deepEqual(state(), saved)
  db.exec('DROP TRIGGER fail')
  restoreFills(previous)
  p.check(['a', 'b'])
})
