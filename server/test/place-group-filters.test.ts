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
const { validateFilter } = await import('../src/services/photoFilter')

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

test('并组、纠偏和还原时同步改写两册，移动与单纯移出仍能按原记录撤销', async () => {
  const { splitPhotos, undoSplit, listMoveBatches } = await import('../src/services/albumMoves')
  const a = pair(), c = pair([group('c')])
  const receipt = splitPhotos(a.id, { ids: ['a'], to: c.id, action: 'move' }).undo!
  removePhotos(a.id, { ids: ['b'] })
  for (const lat of [11, 10.003]) {
    const result = fillPlaces([move(lat)])
    assert.deepEqual(listMoveBatches(a.id).moves.map(m => m.safeIds), [['b'], ['a']])
    restoreFills(result.previous)
    assert.deepEqual(listMoveBatches(a.id).moves.map(m => m.safeIds), [['b'], ['a']])
  }
  undoSplit(a.id, receipt)
  undoSplit(a.id, listMoveBatches(a.id).moves[0].undo)
  a.check(['a', 'b'])
  c.check(['c'])
})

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
  assert.deepEqual(cleanFilter({ ...merged, placeGroupIds: [group('d')] }, { pruneRemovedGroups: true }).placeGroupScopes, undefined)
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
  source.check(['a', 'b'])
  target.check(['c'])
  both.check(['a', 'b', 'c'])
  scanNew('x', 11)
  const merged = () => {
    source.check(['a', 'b'])
    target.check(['c', 'x'])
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

test('目标组排除迁入照片，名单仍按原定义；网址、计数、另存相册及手动调整互不影响', () => {
  const gid = group('c')
  const target = pair([gid]), fixed = pair([gid], { placeGroupScopes: { [gid]: ['c'] } })
  const manual = createAlbum({ name: '手动' }).id
  addPhotos(manual, { ids: ['c'] })
  const { previous } = fillPlaces([move(11)])
  const filter = target.current()
  assert.deepEqual(filter.placeGroupScopes, { [gid]: { exclude: ['a', 'b'] } })
  const url = encodeFilterQuery(filter)
  const saved = createAlbum({ name: '另存', filter: cleanFilter(decodeFilterQuery(url)) }).id
  const ids = (id: number) => listAlbumPhotos(id).photos.map(p => p.id).sort()
  assert.deepEqual(ids(saved), ['c'])
  scanNew('x', 11)
  target.check(['c', 'x'])
  fixed.check(['c'])
  assert.deepEqual(ids(saved), ['c', 'x'])
  assert.equal(computeAlbumFacets(filter).placeGroups.find(g => g.id === gid)?.count, 4)
  assert.equal(queryPhotoIds(decodeFilterQuery({ pg: String(gid) })).total, 4)
  assert.throws(() => decodeFilterQuery({ ...url, pgs: String(url.pgs).slice(0, -1) }), /地点组/)
  assert.deepEqual(decodeFilterQuery(mergeFilterIntoQuery(url, {})), {})
  assert.deepEqual(decodeFilterQuery(mergeFilterIntoQuery({}, filter)), filter)
  addPhotos(saved, { ids: ['a'] })
  removePhotos(saved, { ids: ['c'] })
  restoreFills(previous)
  scanNew('z', 11)
  target.check(['c', 'x', 'z'])
  fixed.check(['c'])
  assert.deepEqual(ids(saved), ['a', 'x', 'z'])
  assert.deepEqual(ids(manual), ['c'])
  assert.equal(getAlbum(manual)!.filter, null)
})

test('连续两批并入，目标组始终收同次补导；逐次撤销只移除自己的排除项', () => {
  const first = pair(), dest = pair([group('c')]), second = pair([group('d')])
  const one = fillPlaces([move(11)])
  scanNew('x', 11)
  const two = fillPlaces([move(11, ['d'])])
  scanNew('y', 11)
  dest.check(['c', 'x', 'y'])
  first.check(['a', 'b'])
  second.check(['d'])
  restoreFills(two.previous)
  assert.deepEqual(dest.current().placeGroupScopes, { [group('c')]: { exclude: ['a', 'b'] } })
  dest.check(['c', 'x', 'y'])
  restoreFills(one.previous)
  scanNew('z', 11)
  dest.check(['c', 'x', 'y', 'z'])
  first.check(['a', 'b'])
  second.check(['d'])
  assert.equal(dest.current().placeGroupScopes, undefined)
})

test('并组后连同目标组再次移入另一组，重建组号后逐次撤销仍恢复各组自动收录', () => {
  const a = pair(), b = pair([group('c')]), c = pair([group('d')])
  const one = fillPlaces([move(11)])
  scanNew('x', 11)
  const two = fillPlaces([move(12, ['a', 'b', 'c', 'x'])])
  scanNew('y', 12)
  a.check(['a', 'b'])
  b.check(['c', 'x'])
  c.check(['d', 'y'])
  restoreFills(two.previous)
  scanNew('z', 11)
  a.check(['a', 'b'])
  b.check(['c', 'x', 'z'])
  c.check(['d', 'y'])
  restoreFills(one.previous)
  scanNew('w', 10)
  a.check(['a', 'b', 'w'])
  b.check(['c', 'x', 'z'])
  c.check(['d', 'y'])
})

test('排除的照片再次部分移动到另一个已选组，不能因此被收进；清除和撤销均不串组', () => {
  const target = pair([group('c'), group('d')])
  const one = fillPlaces([move(11)])
  const two = fillPlaces([move(12, ['a'])])
  scanNew('x', 11)
  scanNew('y', 12)
  target.check(['c', 'd', 'x', 'y'])
  restoreFills(two.previous)
  target.check(['c', 'd', 'x', 'y'])
  const clear = fillPlaces([{ photoIds: ['a', 'b'], place: null }])
  target.check(['c', 'd', 'x', 'y'])
  restoreFills(clear.previous)
  target.check(['c', 'd', 'x', 'y'])
  restoreFills(one.previous)
  target.check(['c', 'd', 'x', 'y'])
})

test('同次补导跟随地点组，次日再访另起一组；同名、同城条件跨组仍生效', () => {
  const p = pair([group('c')], { dateTo: '2026-01-02' })
  fillPlaces([move(11)])
  scanNew('x', 11)
  getDB().exec("INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken) VALUES ('t','t','t',11,10,'2026-01-02T12:04:00.000')")
  assignPlaceGroups()
  assert.equal(group('x'), group('c'))
  assert.notEqual(group('t'), group('c'))
  getDB().exec("UPDATE photos SET city = '样例城', locationName = '老城区' WHERE geoLat = 11")
  p.check(['c', 'x'])
  for (const other of [{ cities: ['样例城'] }, { placeNames: ['老城区'] }]) {
    assert.deepEqual(queryPhotoIds({ ...p.current(), ...other }).ids.sort(), ['a', 'b', 'c', 't', 'x'])
  }
})

test('同一条件可混合整组、指定成员和排除项；空匹配不放宽，损坏条件不能保存', () => {
  const a = group('a'), c = group('c'), d = group('d')
  const mixed = { placeGroupIds: [a, c, d], placeGroupScopes: { [a]: { exclude: ['a'] }, [c]: ['c'] } }
  assert.deepEqual(validateFilter(mixed), decodeFilterQuery(encodeFilterQuery(mixed)))
  assert.deepEqual(queryPhotoIds(mixed).ids.sort(), ['b', 'c', 'd'])
  const empty = pair([a], { placeGroupScopes: { [a]: { exclude: ['a', 'b'] } } })
  empty.check([])
  scanNew('x', 10)
  empty.check(['x'])
  for (const bad of [null, {}, [], { [a]: [] }, { [a]: { exclude: [] } }, { [a]: { exclude: [' '] } }, { 999: { exclude: ['a'] } },
    { [a]: { exclude: ['b'], include: ['a'] } }, { [a]: ['a'], [c]: { exclude: ['x', 1] } }, { [a]: { exclude: 'a' } }]) {
    const filter = { ...mixed, placeGroupScopes: bad }
    assert.throws(() => validateFilter(filter), /地点组/)
    assert.throws(() => createAlbum({ name: '损坏', filter }), /地点组/)
    assert.throws(() => updateAlbum(empty.id, { filter }), /地点组/)
    assert.throws(() => cleanFilter(filter as PhotoFilter), /地点组/)
    assert.throws(() => encodeFilterQuery(filter as PhotoFilter), /地点组/)
    assert.throws(() => decodeFilterQuery({ pg: [String(a), String(c), String(d)], pgs: JSON.stringify(bad) }), /地点组/)
  }
  empty.check(['x'])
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

test('两个来源同去一个全新的组，单选来源仍只认原照片；撤销后各自继续收录', () => {
  const a = pair(), d = pair([group('d')]), both = pair([group('a'), group('d')])
  const { previous } = fillPlaces([move(13), move(13, ['d'])])
  scanNew('x', 13)
  a.check(['a', 'b'])
  d.check(['d'])
  both.check(['a', 'b', 'd', 'x'])
  restoreFills(previous)
  scanNew('y', 10)
  scanNew('z', 12)
  a.check(['a', 'b', 'y'])
  d.check(['d', 'z'])
  both.check(['a', 'b', 'd', 'y', 'z'])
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
  const state = () => ['photos', 'place_groups', 'albums', 'dismissed_suggestions', 'settings'].map(t => db.prepare(`SELECT * FROM ${t}`).all())
  const initial = state()
  fail()
  assert.throws(() => fillPlaces([move(11)]), /rollback/)
  assert.deepEqual(state(), initial)
  db.exec('DROP TRIGGER fail')
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'undo rollback'); END")
  assert.throws(() => fillPlaces([move(11)]), /undo rollback/)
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

test('连续部分纠偏再撤销恢复原排除项，不排除回到组里的照片', () => {
  getDB().exec("UPDATE photos SET latitude = 11, placeGroupId = NULL WHERE id = 'b'")
  scanNew('e', 12)
  const p = pair([group('a'), group('d')])
  fillPlaces([move(11, ['a'])])
  fillPlaces([move(12, ['b', 'c'])])
  p.check(['a', 'd', 'e'])
  const original = p.current()
  const { previous } = fillPlaces([move(11, ['b', 'c', 'e'])])
  p.check(['a', 'd'])
  restoreFills(previous)
  assert.deepEqual(p.current(), original)
  p.check(['a', 'd', 'e'])
})

test('两次整组并入后逐次撤销，重建编号时先还原名单再还原整组', () => {
  getDB().exec("DELETE FROM photos WHERE id = 'd'; UPDATE photos SET latitude = 13, placeGroupId = NULL WHERE id = 'b'")
  assignPlaceGroups()
  const p = pair([group('b'), group('c')])
  const first = fillPlaces([move(10, ['c'])])
  const second = fillPlaces([move(13, ['a', 'c'])])
  p.check(['b', 'c'])
  restoreFills(second.previous)
  assert.deepEqual(p.current().placeGroupScopes, { [group('a')]: ['c'] })
  p.check(['b', 'c'])
  restoreFills(first.previous)
  assert.equal(p.current().placeGroupScopes, undefined)
  p.check(['b', 'c'])
})

test('同批部分移出和整组移出到空处，撤销后保留部分移出的照片', () => {
  getDB().exec("DELETE FROM photos WHERE id = 'c'")
  assignPlaceGroups()
  const p = pair([group('a'), group('d')])
  const { previous } = fillPlaces([move(13, ['a', 'd'])])
  p.check(['b', 'd'])
  restoreFills(previous)
  p.check(['a', 'b', 'd'])
  assert.equal(p.current().placeGroupScopes, undefined)
})

for (const action of ['撤销', '恢复自动']) {
  test(`并组期间原地也有同次补导，${action}后再补导`, () => {
    const a = group('a'), c = group('c')
    const source = pair(), target = pair([c]), both = pair([a, c])
    const fixed = pair([a], { placeGroupScopes: { [a]: ['a'] } })
    const except = pair([a], { placeGroupScopes: { [a]: { exclude: ['b'] } } })
    const { previous } = fillPlaces([move(11)])
    scanNew('x', 11)
    scanNew('n', 10)
    source.check(['a', 'b'])
    target.check(['c', 'x'])
    both.check(['a', 'b', 'c', 'x'])
    if (action === '撤销') restoreFills(previous)
    else fillPlaces([{ photoIds: ['a', 'b'], place: null }])
    assert.equal(group('a'), group('n'))
    const undo = action === '撤销'
    source.check(undo ? ['a', 'b', 'n'] : ['a', 'b'])
    scanNew('y', 10)
    source.check(undo ? ['a', 'b', 'n', 'y'] : ['a', 'b'])
    target.check(['c', 'x'])
    both.check(undo ? ['a', 'b', 'c', 'n', 'x', 'y'] : ['c', 'x'])
    fixed.check(['a'])
    except.check(undo ? ['a', 'n', 'y'] : ['a'])
    if (undo) {
      assert.deepEqual(except.current().placeGroupScopes, { [group('n')]: { exclude: ['b'] } })
      assert.deepEqual(fixed.current().placeGroupScopes, { [group('n')]: ['a'] })
    }
  })
}

test('撤销不覆盖同组后来改的成员范围和损坏的旧条件', () => {
  const p = pair(), broken = pair()
  const { previous } = fillPlaces([move(11)])
  const edited = { ...p.current(), placeGroupScopes: { [group('c')]: ['c'] } }
  updateAlbum(p.id, { filter: edited })
  getDB().prepare('UPDATE albums SET filter = ? WHERE id = ?').run('{"placeGroupIds":[', broken.id)
  restoreFills(previous)
  assert.deepEqual(p.current(), edited)
  assert.deepEqual(queryPhotoIds(p.ignored()).ids.sort(), ['a', 'b'])
  assert.equal(getDB().prepare('SELECT filter FROM albums WHERE id = ?').pluck().get(broken.id), '{"placeGroupIds":[')
})

const conflict = (previous: unknown) => assert.throws(() => restoreFills(previous), { status: 409 })

test('凭据绑定整批原值，不能伪造、拼接、删掉或重放，重开原库仍能撤销', async () => {
  const p = pair()
  const { previous } = fillPlaces([move(11)])
  const [first, second] = previous
  assert.equal(first.filterSignatures?.length, 1)
  assert.doesNotMatch(JSON.stringify(previous), /dismissed_suggestions|albums|placeGroupScopes/)
  for (const patch of [{ filterSignatures: [] }, { filterSignatures: undefined }, { filterSignatures: ['fake'] },
    { manualRevision: undefined }, { placeGroupId: group('d') }, { table: 'albums', id: 'a', scope: ['b'] }]) {
    conflict([{ ...first, ...patch }, second])
  }
  conflict([first])
  conflict([first, { ...second, id: 'd' }])
  assert.equal(group('a'), group('c'))
  p.check(['a', 'b'])
  const { closeDB } = await import('../src/db')
  const { PATHS } = await import('../src/config')
  const original = PATHS.DB_PATH
  closeDB()
  try {
    PATHS.DB_PATH = original + '.other'
    prepareDB()
    conflict(previous)
  } finally {
    closeDB()
    PATHS.DB_PATH = original
    prepareDB()
  }
  restoreFills(JSON.parse(JSON.stringify(previous)))
  p.check(['a', 'b'])
  const same = fillPlaces([move(11)])
  conflict(previous)
  restoreFills(same.previous)
  p.check(['a', 'b'])
})

test('过期和超过数量上限的撤销记录不能再用，操作内容相同也各自只能用一次', t => {
  const fill = () => fillPlaces([move(11)]).previous
  const first = fill()
  const oldest = fill()
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now + 3600_001)
  conflict(first)
  clock.mock.restore()
  const recent = Array.from({ length: 64 }, fill)
  conflict(oldest)
  const last = recent.at(-1)!
  restoreFills(last)
  conflict(last)
  restoreFills(recent.at(-2)!)
})

test('固定种子多组连续移动、部分清除与逐次撤销，实际命中和原有成员限制一致', () => {
  let seed = 0x53ab19
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(n * seed / 2 ** 32)
  }
  scanNew('e', 11)
  scanNew('f', 12)
  const photos = [...'abcdef']
  for (let i = 0; i < 32; i++) {
    getDB().exec('DELETE FROM albums; DELETE FROM dismissed_suggestions')
    const picked = ['a', 'c', 'd', 'ac', 'ad', 'cd', 'acd'][random(7)]
    const scopes: NonNullable<PhotoFilter['placeGroupScopes']> = {}
    for (const id of picked) {
      const members = photos.filter(x => group(x) === group(id))
      const scope = [undefined, [id], { exclude: [id] }, members, { exclude: members }][random(5)]
      if (scope) scopes[group(id)] = scope
    }
    const p = pair([...picked].map(group), Object.keys(scopes).length ? { placeGroupScopes: scopes } : {})
    const rules = () => {
      const f = p.current()
      return photos.map(id => f.placeGroupIds!.includes(group(id)) ? f.placeGroupScopes?.[group(id)] ?? true : false)
    }
    const stack = []
    for (let step = 0; step < 5; step++) {
      const ids = photos.filter(() => random(3) === 0)
      if (!ids.length) ids.push(photos[random(photos.length)])
      const items = ids.map(id => random(6) ? move(10 + random(4), [id]) : { photoIds: [id], place: null })
      const expected = queryPhotoIds(p.current()).ids.sort()
      const before = rules()
      stack.push({ expected, before, previous: fillPlaces(items).previous })
    }
    for (const { expected, before, previous } of stack.reverse()) {
      restoreFills(previous)
      p.check(expected)
      assert.deepEqual(rules(), before, `第 ${i + 1} 轮`)
    }
  }
})

// 按拍摄顺序一次分组，b 离两个锚点都不到 200 米，但 c 离 a 已超过 200 米。
function adjacent() {
  getDB().exec(`DELETE FROM place_groups;
    UPDATE photos SET placeGroupId = NULL,
    latitude = CASE id WHEN 'b' THEN 10.0016 WHEN 'c' THEN 10.0028 ELSE latitude END`)
  assignPlaceGroups()
  assert.equal(group('a'), group('b'))
  assert.notEqual(group('a'), group('c'))
}

test('原组重建时一张回到邻组，只接回该张，邻组原有的条件仍独立', () => {
  adjacent()
  const a = group('a'), c = group('c')
  const source = pair(), neighbour = pair([c]), both = pair([a, c]), other = pair([group('d')])
  const fixed = pair([a, c], { placeGroupScopes: { [a]: ['b'], [c]: ['c'] } })
  const limited = pair([a, c], { placeGroupScopes: { [a]: { exclude: ['b'] }, [c]: { exclude: ['c'] } } })
  const { previous } = fillPlaces([move(13)])
  restoreFills(previous)
  assert.equal(group('b'), c)
  assert.notEqual(group('a'), c)
  source.check(['a', 'b'])
  neighbour.check(['c'])
  both.check(['a', 'b', 'c'])
  fixed.check(['b', 'c'])
  limited.check(['a'])
  assert.deepEqual(source.current().placeGroupScopes, { [c]: ['b'] })
  scanNew('f', 10.0028)
  scanNew('g', 10)
  source.check(['a', 'b', 'g'])
  neighbour.check(['c', 'f'])
  both.check(['a', 'b', 'c', 'f', 'g'])
  fixed.check(['b', 'c'])
  limited.check(['a', 'f', 'g'])
  other.check(['d'])
})

test('纠偏期间原处重建的组继续自动收，原有邻组仍只接回原成员', () => {
  adjacent()
  const p = pair()
  const { previous } = fillPlaces([move(13)])
  scanNew('n', 10)
  restoreFills(previous)
  assert.equal(group('a'), group('n'))
  assert.equal(group('b'), group('c'))
  scanNew('f', 10.0028)
  scanNew('g', 10)
  p.check(['a', 'b', 'g', 'n'])
})

test('撤销删空临时组后，新选、加选、改选名单及新忽略建议都接到实际去向', () => {
  const extra = pair([group('c')]), changed = pair()
  const { previous } = fillPlaces([move(13)])
  const temp = group('a')
  const fresh = pair([temp])
  updateAlbum(extra.id, { filter: { ...extra.current(), dateTo: '2026-02-02', placeGroupIds: [group('c'), temp] } })
  updateAlbum(changed.id, { filter: { ...changed.current(), placeGroupScopes: { [temp]: ['a'] } } })
  const manual = pair([temp])
  addPhotos(manual.id, { ids: ['d'] })
  removePhotos(manual.id, { ids: ['a'] })
  assert.equal(restoreFills(previous).albumsChanged, true)
  fresh.check(['a', 'b'])
  const ids = (id: number) => listAlbumPhotos(id).photos.map(p => p.id).sort()
  assert.deepEqual(ids(extra.id), ['a', 'b', 'c'])
  assert.equal(extra.current().dateTo, '2026-02-02')
  assert.deepEqual(ids(changed.id), ['a'])
  assert.deepEqual(ids(manual.id), ['b', 'd'])
  assert.deepEqual(queryPhotoIds(changed.ignored()).ids.sort(), ['a', 'b'])
  for (const p of [fresh, changed, extra, manual]) {
    for (const filter of [p.current(), p.ignored()]) {
      assert.ok(!filter.placeGroupIds!.includes(temp))
      assert.equal(filter.placeGroupScopes?.[temp], undefined)
    }
  }
})

test('保存时没有任何相册或忽略项，撤销仍接回后来新选的组，未删空的组保持原选择', () => {
  const one = fillPlaces([move(13)])
  const fresh = pair()
  restoreFills(one.previous)
  fresh.check(['a', 'b'])
  const two = fillPlaces([move(14)])
  const later = pair()
  scanNew('n', 14)
  restoreFills(two.previous)
  later.check(['n'])
  fresh.check(['a', 'b'])
})

test('坏撤销记录拒绝恢复，下一次正常保存只清理本前缀坏记录，其他操作照常撤销', () => {
  const db = getDB()
  const p = pair()
  const { previous } = fillPlaces([move(13)])
  const key = db.prepare("SELECT key FROM settings WHERE key GLOB 'placeFillUndo:v1:*' ORDER BY rowid DESC LIMIT 1").pluck().get()
  const stored = db.prepare('SELECT value FROM settings WHERE key = ?').pluck()
  const record = JSON.parse(stored.get(key) as string)
  const invalid = [null, '{', 'null', '{}', JSON.stringify({ ...record, created: 'never' }),
    JSON.stringify({ ...record, undo: { ...record.undo, changes: [] } }),
    JSON.stringify({ created: Date.now(), undo: { changes: [{ table: 'photos' }], anchors: [] } })]
  for (const value of invalid) {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(value, key)
    conflict(previous)
    assert.equal(getDB().prepare("SELECT geoLat FROM photos WHERE id = 'a'").pluck().get(), 13)
    p.check(['a', 'b'])
  }
  const insert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
  const foreign = 'placeFillUndo:v2:untouched'
  insert.run(foreign, '{')
  invalid.forEach((v, i) => insert.run('placeFillUndo:v1:bad' + i, v))
  const next = fillPlaces([move(14, ['c'])])
  assert.equal(stored.get(key), undefined)
  assert.equal(stored.get(foreign), '{')
  assert.equal(db.prepare("SELECT count(*) FROM settings WHERE key GLOB 'placeFillUndo:v1:bad*'").pluck().get(), 0)
  restoreFills(next.previous)
  assert.equal(db.prepare("SELECT geoLat FROM photos WHERE id = 'c'").pluck().get(), 11)
})

for (const reverse of [true, false]) {
  test(`排除迁入照片后，原成员全部移走并随行，${reverse ? '逆序' : '乱序'}撤销仍收原照片`, () => {
    const a = pair(), b = pair([group('c')]), both = pair([group('a'), group('c')])
    const first = fillPlaces([move(11)])
    const second = fillPlaces([move(13, ['c'])])
    b.check(['c'])
    a.check(['a', 'b'])
    both.check(['a', 'b'])
    restoreFills((reverse ? second : first).previous)
    b.check(['c'])
    restoreFills((reverse ? first : second).previous)
    scanNew('x', 11)
    scanNew('y', 10)
    b.check(['c', 'x'])
    a.check(['a', 'b', 'y'])
    both.check(['a', 'b', 'c', 'x', 'y'])
  })
}

test('排除之外还有原成员时部分移动不跟随，全部移走后新组收同次补导', () => {
  const b = pair([group('c')])
  fillPlaces([move(11)])
  scanNew('x', 11)
  const partial = fillPlaces([move(13, ['c'])])
  b.check(['x'])
  restoreFills(partial.previous)
  fillPlaces([move(13, ['c', 'x'])])
  scanNew('y', 13)
  scanNew('z', 11)
  b.check(['c', 'x', 'y'])
})

test('乱序撤销无法定位两地都选的原成员时整批回滚，仍可正常逆序撤销', () => {
  const b = pair([group('c')]), both = pair([group('a'), group('c')])
  const first = fillPlaces([move(11)])
  const second = fillPlaces([move(13, ['c'])])
  scanNew('x', 13)
  const original = both.current()
  conflict(first.previous)
  assert.deepEqual(both.current(), original)
  both.check(['a', 'b'])
  b.check(['c', 'x'])
  assert.equal(getDB().prepare("SELECT geoLat FROM photos WHERE id = 'a'").pluck().get(), 11)
  restoreFills(second.previous)
  restoreFills(first.previous)
  both.check(['a', 'b', 'c'])
  b.check(['c'])
})

test('改到相邻组后新建的相册，撤销时没有离开该组的照片仍在', () => {
  adjacent()
  const original = pair([group('c')])
  const { previous } = fillPlaces([move(10.0028)])
  const fresh = pair([group('c')])
  restoreFills(previous)
  original.check(['c'])
  fresh.check(['b', 'c'])
})

test('临时组全部排除的条件仍不匹配原照片，撤销删组后继续收录同次补导', () => {
  const { previous } = fillPlaces([move(13)])
  const temp = group('a')
  const empty = pair([temp], { placeGroupScopes: { [temp]: { exclude: ['a', 'b'] } } })
  restoreFills(previous)
  empty.check([])
  assert.deepEqual(empty.current().placeGroupIds, [group('a')])
  scanNew('x', 10)
  empty.check(['x'])
})

test('同库升级前有效的撤销仍能使用，旧记录里的非法范围拒绝恢复', () => {
  const db = getDB()
  const p = pair([group('a')], { placeGroupScopes: { [group('a')]: ['b'] } })
  const { previous } = fillPlaces([move(13)])
  const { key, value } = db.prepare("SELECT key, value FROM settings WHERE key GLOB 'placeFillUndo:v1:*' ORDER BY rowid DESC LIMIT 1").get() as { key: string; value: string }
  const { created, undo: { changes, anchors } } = JSON.parse(value)
  const save = (v: unknown) => db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(v), key)
  const legacy = { created, undo: { changes, anchors } }
  const invalid = structuredClone(legacy)
  invalid.undo.changes[0].before[0].scope = []
  save(invalid)
  conflict(previous)
  save(legacy)
  fillPlaces([move(14, ['c'])])
  restoreFills(previous)
  p.check(['b'])
  conflict(previous)
})

function staggeredGroups() {
  const db = getDB()
  db.exec(`DELETE FROM photos; DELETE FROM place_groups;
    INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken) VALUES
    ('a','a','a',10,10,'2026-01-01T12:02:00.000'), ('c','c','c',10.0028,10,'2026-01-01T12:03:00.000')`)
  assignPlaceGroups()
  // b 拍得最早，却最后导入，先加入距离更近的 c 组。撤销一次批量改位时由 b 先建组。
  db.exec("INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken) VALUES ('b','b','b',10.0015,10,'2026-01-01T12:01:00.000')")
  assignPlaceGroups()
  assert.notEqual(group('a'), group('b'))
  assert.equal(group('b'), group('c'))
}

test('不同来源重建为同一个组，按实际建组照片的来源继续自动收录，名单和排除分别合并', () => {
  staggeredGroups()
  const a = group('a'), c = group('c')
  const first = pair(), second = pair([c]), both = pair([a, c])
  const fixed = pair([c, a], { placeGroupScopes: { [c]: ['c'] } })
  const limited = pair([a, c], { placeGroupScopes: { [a]: { exclude: ['a'] }, [c]: { exclude: ['b'] } } })
  const { previous } = fillPlaces([move(13, ['c', 'a', 'b'])])
  first.check(['a'])
  second.check(['b', 'c'])
  restoreFills(previous)
  assert.equal(group('b'), group('a'))
  assert.equal(group('c'), group('a'))
  assert.deepEqual(first.current().placeGroupScopes, { [group('b')]: ['a'] })
  assert.deepEqual(second.current().placeGroupScopes, { [group('b')]: { exclude: ['a'] } })
  first.check(['a'])
  second.check(['b', 'c'])
  both.check(['a', 'b', 'c'])
  scanNew('f', 10.0028)
  first.check(['a'])
  second.check(['b', 'c', 'f'])
  both.check(['a', 'b', 'c', 'f'])
  fixed.check(['a', 'c'])
  limited.check(['c', 'f'])
})

test('补导的照片建组后两个来源都回到这里，只有原本都自动收录才开放整组', () => {
  staggeredGroups()
  const a = group('a'), c = group('c')
  const first = pair(), second = pair([c]), both = pair([a, c])
  const fixed = pair([a, c], { placeGroupScopes: { [a]: ['a'] } })
  const { previous } = fillPlaces([move(13, ['a', 'b', 'c'])])
  scanNew('n', 10.0015)
  restoreFills(previous)
  scanNew('f', 10.0028)
  first.check(['a'])
  second.check(['b', 'c'])
  both.check(['a', 'b', 'c', 'f', 'n'])
  fixed.check(['a', 'b', 'c'])
})

function twoWindows() {
  getDB().exec("UPDATE photos SET latitude = 10.0028, placeGroupId = NULL WHERE id = 'c'")
  assignPlaceGroups()
  const first = pair(), second = pair([group('c')]), both = pair([group('a'), group('c')])
  const one = fillPlaces([move(10.0016, ['b'])])
  assert.equal(group('b'), group('c'))
  first.check(['a'])
  return { first, second, both, one }
}

test('第二次撤销提前把 b 分回原组，第一次撤销去掉临时排除，两本仍可自动收录', async () => {
  const { first, second, both, one } = twoWindows()
  const two = fillPlaces([move(10, ['b', 'c'])])
  first.check(['a'])
  second.check(['c'])
  restoreFills(two.previous)
  assert.equal(group('a'), group('b'))
  assert.notEqual(group('a'), group('c'))
  first.check(['a'])
  second.check(['c'])
  both.check(['a', 'b', 'c'])
  const { closeDB } = await import('../src/db')
  closeDB()
  prepareDB()
  restoreFills(one.previous)
  first.check(['a', 'b'])
  second.check(['c'])
  both.check(['a', 'b', 'c'])
  assert.equal(first.current().placeGroupScopes, undefined)
  assert.equal(second.current().placeGroupScopes, undefined)
  scanNew('x', 10)
  scanNew('y', 10.0028)
  first.check(['a', 'b', 'x'])
  second.check(['c', 'y'])
  both.check(['a', 'b', 'c', 'x', 'y'])
})

test('两次撤销之间另一次独立的改位和撤销，不覆盖已经重建的组', () => {
  const other = pair([group('d')])
  const { first, second, both, one } = twoWindows()
  const two = fillPlaces([move(10, ['b', 'c'])])
  restoreFills(two.previous)
  const independent = fillPlaces([move(13, ['d'])])
  restoreFills(independent.previous)
  restoreFills(one.previous)
  first.check(['a', 'b'])
  second.check(['c'])
  both.check(['a', 'b', 'c'])
  other.check(['d'])
})

test('连续操作前后手改的范围均保留，撤销衔接失败时两次凭据都随事务回滚', () => {
  const { first, second, both, one } = twoWindows()
  const restrict = (p: ReturnType<typeof pair>) => updateAlbum(p.id, { filter: {
    placeGroupIds: [group('a')], placeGroupScopes: { [group('a')]: ['a'] },
  } })
  restrict(first)
  const two = fillPlaces([move(10, ['b', 'c'])])
  restrict(second)
  const db = getDB()
  db.exec("CREATE TRIGGER fail_link BEFORE UPDATE ON settings WHEN OLD.key GLOB 'placeFillUndo:v1:*' BEGIN SELECT RAISE(ABORT, 'link failed'); END")
  assert.throws(() => restoreFills(two.previous), /link failed/)
  assert.equal(group('a'), group('c'))
  db.exec('DROP TRIGGER fail_link')
  restoreFills(two.previous)
  restrict(both)
  restoreFills(one.previous)
  for (const p of [first, second, both]) assert.deepEqual(listAlbumPhotos(p.id).photos.map(x => x.id), ['a'])
  assert.deepEqual(queryPhotoIds(first.ignored()).ids.sort(), ['a', 'b'])
  assert.deepEqual(queryPhotoIds(second.ignored()).ids, ['c'])
  assert.deepEqual(queryPhotoIds(both.ignored()).ids.sort(), ['a', 'b', 'c'])
})

test('后一次修改还在使用临时目标，乱序不误用手改保护，按逆序仍可恢复', () => {
  staggeredGroups()
  const p = pair()
  const first = fillPlaces([move(11, ['a'])])
  const second = fillPlaces([move(11, ['c'])])
  const current = p.current()
  conflict(first.previous)
  assert.deepEqual(p.current(), current)
  assert.equal(group('a'), group('c'))
  scanNew('n', 11)
  restoreFills(second.previous)
  restoreFills(first.previous)
  p.check(['a'])
})

test('近 200 米的分批导入，连续两次改位并补导，逆序逐步对照旧照片', () => {
  let seed = 0x53ab88
  const rand = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(n * seed / 2 ** 32)
  }
  const photos = [...'abcd']
  const latitudes = [10, 10.0015, 10.0016, 10.0018, 10.0028, 10.0035, 10.004, 11, 12]
  const imports = [10, 10.0015, 10.0028, 10.0045, 11]
  for (let round = 0; round < 90; round++) {
    getDB().exec('DELETE FROM albums; DELETE FROM dismissed_suggestions')
    staggeredGroups()
    if (!rand(2)) {
      getDB().exec("UPDATE photos SET latitude = 10, placeGroupId = NULL WHERE id = 'b'")
      assignPlaceGroups()
    }
    getDB().prepare(`INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken)
      VALUES ('d','d','d',?,10,'2026-01-01T12:00:00.000')`).run([10.003, 10.0045, 10.005][rand(3)])
    assignPlaceGroups()
    const groups = [...new Set(photos.map(group))]
    const books = [...groups.map(gid => pair([gid])), pair(groups)]
    const snapshot = () => books.map(p => {
      const ids = listAlbumPhotos(p.id).photos.map(x => x.id).sort()
      assert.deepEqual(queryPhotoIds(p.ignored()).ids.sort(), ids)
      return ids.filter(id => photos.includes(id))
    })
    const stack = []
    for (let step = 0; step < 2; step++) {
      const ids = photos.filter(() => rand(3) === 0)
      if (!ids.length) ids.push(photos[rand(photos.length)])
      stack.push({ expected: snapshot(), previous: fillPlaces([move(latitudes[rand(latitudes.length)], ids)]).previous })
    }
    for (const [i, { previous, expected }] of stack.reverse().entries()) {
      scanNew(i ? 'x' : 'n', imports[rand(imports.length)])
      restoreFills(previous)
      assert.deepEqual(snapshot(), expected, `第 ${round + 1} 轮，第 ${i + 1} 次撤销`)
    }
  }
})
