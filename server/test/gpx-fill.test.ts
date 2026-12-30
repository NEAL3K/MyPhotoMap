import assert from 'node:assert/strict'
import { after, before, beforeEach, it } from 'node:test'
import { parseGpx } from '../../web/src/utils/gpx'
import { fillExpectation, matchPhoto } from '../../web/src/utils/gpxPhotos'
import { useTempHome } from './helpers'

/** 按 GPX 填位置的保存：预览之后照片变了就整批不写，可撤销。坐标都是编的 */
const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { fillPlaces, restoreFills, validateExpect, validateFill } = await import('../src/services/placeFill')

const TAKEN = '2032-03-15T09:01:00.000'
const add = (id: string, p: Record<string, unknown> = {}) => {
  const r: Record<string, unknown> = { id, title: id, storageKey: `/lib/${id}.jpg`, dateTaken: TAKEN, tzOffset: null, timeFromFile: 0, ...p }
  getDB().prepare(`INSERT INTO photos (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map((k) => `@${k}`).join(', ')})`).run(r)
}
const dump = () => getDB().prepare('SELECT * FROM photos ORDER BY id').all()
const items = (...ids: string[]) => validateFill(ids.map((id, i) => ({ photoIds: [id], place: { name: null, lat: 10 + i / 1000, lng: 20, city: null, country: null, groupId: null } })))
const expected = (...ids: string[]) => ids.map((id) => ({ id, dateTaken: TAKEN, tzOffset: null, tzInferred: null }))
const status = (code: number) => (e: any) => e.status === code
const realFetch = globalThis.fetch
let requests = 0

before(() => {
  prepareDB()
  globalThis.fetch = (async () => { requests++; throw new Error('不应出网') }) as typeof fetch
})
beforeEach(() => getDB().exec('DELETE FROM photos; DELETE FROM place_groups; DELETE FROM settings'))
after(async () => {
  globalThis.fetch = realFetch
  await home.cleanup()
})

it('每张写各自的位置，不动拍摄时间和没选中的照片，不请求地图服务；撤销后完全还原', () => {
  add('a'); add('b'); add('other')
  add('gps', { latitude: 10, longitude: 20 })
  getDB().exec('UPDATE photos SET placeGroupId = NULL')
  const old = dump()
  const r = fillPlaces(items('a', 'b'), expected('a', 'b'))
  const now = dump() as any[]
  assert.deepEqual(now.filter((p) => p.id !== 'gps' && p.id !== 'other').map((p) => [p.id, p.geoLat, p.geoLng, p.latitude, p.dateTaken, p.tzOffset]), [['a', 10, 20, null, TAKEN, null], ['b', 10.001, 20, null, TAKEN, null]])
  assert.deepEqual(now.find((p) => p.id === 'other'), (old as any[]).find((p) => p.id === 'other'))
  assert.throws(() => fillPlaces(items('a', 'b'), expected('a', 'b')), status(409)) // 重复提交
  restoreFills(r.previous)
  assert.deepEqual((dump() as any[]).filter((p) => p.id !== 'gps'), (old as any[]).filter((p) => p.id !== 'gps'))
  assert.throws(() => restoreFills(r.previous), status(409))
  assert.equal(requests, 0)
})

it('推断时区先补选，按 UTC-02:30 匹配，保存只核对原始时区和来源', () => {
  const p = { id: 'a', dateTaken: TAKEN, tzOffset: '+08:00', tzInferred: 1 }
  add('a', p)
  const track = parseGpx('<gpx><trk><trkseg><trkpt lat="10" lon="20"><time>2032-03-15T11:31:00Z</time></trkpt></trkseg></trk></gpx>')
  assert.deepEqual(matchPhoto(p, track, undefined, 120000), { ok: false, why: 'zone' })
  const m = matchPhoto(p, track, '-02:30', 120000)
  assert.ok(m?.ok)
  assert.deepEqual([m.lat, m.lng], [10, 20])
  assert.deepEqual(matchPhoto({ ...p, tzInferred: 0 }, track, '-02:30', 120000), { ok: false, why: 'outside' })
  const list = items('a')
  const check = validateExpect([fillExpectation(p)], list)!
  assert.deepEqual(check, [{ id: 'a', dateTaken: TAKEN, tzOffset: '+08:00', tzInferred: 1 }])
  for (const change of [{ tzInferred: 0 }, { tzOffset: '-02:30' }]) {
    assert.throws(() => fillPlaces(list, [{ ...check[0], ...change }]), status(409))
  }
  const saved = fillPlaces(list, check)
  assert.deepEqual(getDB().prepare('SELECT id, dateTaken, tzOffset, tzInferred FROM photos').all(), check)
  restoreFills(saved.previous)
})

it('预览后有一张已有地点、时间变了、时间变得不可靠或已不在图库，整批都不写', () => {
  for (const [sql, code] of [
    ["UPDATE photos SET manualLat = 1, manualLng = 2 WHERE id = 'b'", 409], ["UPDATE photos SET locationName = '湖边', placeOverride = '湖边' WHERE id = 'b'", 409],
    ["UPDATE photos SET latitude = 1, longitude = 2 WHERE id = 'b'", 409], ["UPDATE photos SET dateTaken = '2032-03-15T09:02:00.000' WHERE id = 'b'", 409],
    ["UPDATE photos SET tzOffset = '+08:00' WHERE id = 'b'", 409], ["UPDATE photos SET timeFromFile = 1 WHERE id = 'b'", 409],
    ["UPDATE photos SET timePending = 1 WHERE id = 'b'", 409], ["DELETE FROM photos WHERE id = 'b'", 404],
  ] as const) {
    getDB().exec('DELETE FROM photos')
    add('a'); add('b')
    getDB().exec(sql)
    const old = dump()
    assert.throws(() => fillPlaces(items('a', 'b'), expected('a', 'b')), status(code), sql)
    assert.deepEqual(dump(), old, sql)
  }
})

it('核对信息必须和照片一一对应；不带时沿用原来的填地点', () => {
  const list = items('a', 'b')
  const missingSource = { id: 'b', dateTaken: TAKEN, tzOffset: null }
  for (const bad of [null, [], [...expected('a'), missingSource], expected('a'), expected('a', 'a'), expected('a', 'c'), [...expected('a'), { id: 'b' }]]) assert.throws(() => validateExpect(bad, list), status(400))
  assert.equal(validateExpect(undefined, list), undefined)
})
