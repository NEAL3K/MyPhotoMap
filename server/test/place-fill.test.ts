import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { gcj2wgs } from '../src/utils/gcj02'
import { useTempHome } from './helpers'
import { fillRestore, groupRestore, restoreButton, restoreFailure, restoreResult } from '../../web/src/components/gallery/place/restoreText'

/** 没有 GPS 的照片：推荐、填地点、撤销；常用地点：范围、名字优先级、增删改后的筛选与相册。坐标都是编的 */
const home = useTempHome()
const { getDB, prepareDB, setSetting } = await import('../src/db')
const { assignPlaceGroups, resolvePhotos, setPlaceName, restorePlaceName, listPlaceGroups, nameOnlyGroups, getPlaceGroup } = await import('../src/services/places')
const { suggestPlaces, listUnplaced } = await import('../src/services/placeSuggest')
const { fillPlaces, restoreFills, validateFill } = await import('../src/services/placeFill')
const { handNames, readHandNameScope } = await import('../src/services/handNames')
const { createFavorite, updateFavorite, deleteFavorite, favoritePhotos, listFavorites } = await import('../src/services/favoritePlaces')
const { queryPhotos, photoStats } = await import('../src/services/photoQuery')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { createAlbum, getAlbum } = await import('../src/services/albums')
const { querySuggestions } = await import('../src/services/suggestions')

const LAKE = { lat: 30.25, lng: 120.15 }
const HILL = { lat: 30.27, lng: 120.1 } // 离湖 5 公里左右
const north = (p: { lat: number; lng: number }, meters: number) => ({ lat: p.lat + meters / 111195, lng: p.lng })

type P = { at?: string | null; gps?: { lat: number; lng: number }; tz?: string | null; inferred?: number; make?: string; model?: string; serial?: string; fromFile?: number; root?: string }
function add(id: string, p: P = {}) {
  getDB()
    .prepare(
      `INSERT INTO photos (id, title, storageKey, scanRoot, dateTaken, tzOffset, tzInferred, latitude, longitude, exif, bodySerial, timeFromFile)
       VALUES (@id, @id, @key, @root, @at, @tz, @inferred, @lat, @lng, @exif, @serial, @fromFile)`,
    )
    .run({
      id, key: `/lib/${id}.jpg`, root: p.root ?? '/lib', at: p.at === undefined ? '2026-05-01T10:00:00.000' : p.at, tz: p.tz ?? null, inferred: p.inferred ?? 0,
      lat: p.gps?.lat ?? null, lng: p.gps?.lng ?? null, exif: JSON.stringify({ Make: p.make, Model: p.model }), serial: p.serial ?? null, fromFile: p.fromFile ?? 0,
    })
}
const at = (time: string, day = '2026-05-01') => `${day}T${time}.000`
/** 分组并给每个组写上查到的地名，按坐标区分湖、山 */
function settle() {
  assignPlaceGroups()
  getDB().exec(`UPDATE place_groups SET geocodedAt = '2026-01-01', provider = 'amap', country = '中国', city = '杭州市', candidates = '[]',
    autoName = CASE WHEN lat < 30.26 THEN '湖边' ELSE '山顶' END WHERE geocodedAt IS NULL`)
  resolvePhotos()
}
const row = (id: string) => getDB().prepare('SELECT * FROM photos WHERE id = ?').get(id) as any
const name = (id: string) => row(id).locationName
const ids = (filter: object) => queryPhotos(filter as any, {}).photos.map((p) => p.id).sort()
const place = (p: Partial<{ name: string | null; lat: number; lng: number; groupId: number | null; city: string; country: string }>) => ({ name: null, lat: null, lng: null, city: null, country: null, groupId: null, ...p })
const confirm = (id: string) => {
  const s = suggestPlaces(id)[0]
  return fillPlaces([{ photoIds: [id], place: place({ name: s.name, lat: s.lat, lng: s.lng, groupId: s.groupId }) }])
}
const status = (code: number) => (e: any) => e.status === code

before(() => prepareDB())
beforeEach(() => getDB().exec('DELETE FROM photos; DELETE FROM place_groups; DELETE FROM favorite_places; DELETE FROM albums; DELETE FROM settings'))
after(() => home.cleanup())

describe('推荐', () => {
  it('同日 5000 张参考与 3000 张未标，混合机身和时区，分段、交集、每一项排序与逐张遍历结果相同', async () => {
    const { createHash } = await import('node:crypto')
    const db = getDB()
    const insert = db.prepare(`INSERT INTO photos (id, title, storageKey, latitude, longitude, dateTaken, locationName, bodySerial, tzOffset)
      VALUES (@id, @id, @id, @coord, @coord, @date, @label, @serial, @tz)`)
    db.transaction(() => {
      for (let i = 0; i < 8000; i++) {
        const ref = i < 5000
        insert.run({
          id: 'p' + i, coord: ref ? 10 : null, label: ref ? 'group' + (i % 25) : null,
          date: new Date(Date.UTC(2026, 1, 3, 0, 0, 0, (i * 79823) % 86400000)).toISOString().slice(0, -1),
          serial: 's' + (i % 3), tz: [null, '+03:00', '+01:00', '-02:00'][i % 4],
        })
      }
    })()
    const groups = listUnplaced()
    assert.equal(groups.length, 2382)
    assert.equal(groups.reduce((n, g) => n + g.photoCount, 0), 3000)
    // 用优化前逐张遍历的全部输出做基准，避免在 CI 再跑一遍 1500 万次日期解析。
    assert.equal(createHash('sha256').update(JSON.stringify(groups)).digest('hex'), '2f9eae9d0140850bd7b01b54dea30e1058f2dfe773ca825b1afd1407d70f61dc')
  })

  it('同一时刻按编号、前后等距取较早一张，整段交集在截前三之前求', () => {
    for (const [id, time, name] of [
      ['z', '12:00:00', '甲'], ['a', '12:00:00', '甲'], ['b', '12:20:00', '甲'],
      ['c', '10:16:00', '乙'], ['d', '10:17:00', '丙'], ['e', '14:09:00', '丁'],
    ]) {
      add(id, { at: at(time), gps: LAKE })
      getDB().prepare('UPDATE photos SET locationName = ? WHERE id = ?').run(name, id)
    }
    add('x', { at: at('12:10:00') })
    add('y', { at: at('12:20:00') })
    assert.deepEqual(suggestPlaces('x').map(s => s.photoId), ['a', 'd', 'c'])
    assert.deepEqual(listUnplaced()[0].suggestions.map(s => s.photoId), ['b', 'e'])
  })

  it('同一天带 GPS 的照片按时间远近，最多 3 个不同地点，写明前后', () => {
    add('x', { at: at('12:00:00') })
    add('lake1', { at: at('11:56:00'), gps: LAKE })
    add('lake2', { at: at('11:30:00'), gps: LAKE })
    add('hill', { at: at('12:20:00'), gps: HILL })
    for (let i = 0; i < 3; i++) add(`far${i}`, { at: at(`13:${30 + i}:00`), gps: north(HILL, 5000 * (i + 1)) })
    add('other-day', { at: at('12:00:00', '2026-05-02'), gps: north(LAKE, 9000) })
    settle()
    getDB().exec("UPDATE place_groups SET autoName = 'G' || id WHERE lat > 30.28")
    resolvePhotos()
    const s = suggestPlaces('x')
    assert.deepEqual(s.map((v) => [v.photoId, v.offsetMs / 60000]), [['lake1', -4], ['hill', 20], ['far0', 90]])
    assert.deepEqual([s[0].name, s[0].city, s[0].lat], ['湖边', '杭州市', LAKE.lat])
    assert.deepEqual(suggestPlaces('lake1'), [], '自带 GPS 的没有推荐')
  })

  it('同一台相机比钟点，不受推断时区影响；不同相机按真实时刻', () => {
    add('x', { at: at('12:00:00'), make: 'Sony', model: 'A7', serial: '1' })
    add('same', { at: at('12:01:00'), tz: '+02:00', inferred: 1, make: 'Sony', model: 'A7', serial: '1', gps: LAKE })
    settle()
    assert.equal(suggestPlaces('x')[0].offsetMs, 60000)
    getDB().exec("UPDATE photos SET tzOffset = '+03:00' WHERE id = 'x'")
    assert.equal(suggestPlaces('x')[0].offsetMs, 60000, '两张时区不同也只比钟点')
    getDB().exec("UPDATE photos SET bodySerial = '2' WHERE id = 'same'")
    assert.equal(suggestPlaces('x')[0].offsetMs, 60000 + 3600000, '换了机身就按真实时刻')
    getDB().exec("UPDATE photos SET tzOffset = '+08:00' WHERE id = 'x'")
    assert.deepEqual(suggestPlaces('x'), [], '真实时刻差 6 小时，不推荐')
  })

  it('相差超过 2 小时不推荐，正好 2 小时仍推荐，前后一样；查看器和未标地点一致', () => {
    add('ref', { at: at('12:00:00'), gps: LAKE })
    const times: [string, string, boolean][] = [
      ['a', '09:59:59', false], ['b', '10:00:00', true], ['c', '14:00:00', true], ['d', '14:00:01', false],
    ]
    for (const [id, time] of times) add(id, { at: at(time) })
    settle()
    assert.deepEqual(times.map(([id]) => suggestPlaces(id).length > 0), times.map((t) => t[2]))
    assert.deepEqual(listUnplaced().map((g) => [g.photos.map((p) => p.id), g.suggestions.map((s) => s.name)]), [
      [['a'], []], [['b', 'c'], ['湖边']], [['d'], []],
    ])
  })

  it('一段只列每张照片都有的推荐', () => {
    add('lake', { at: at('10:00:00'), gps: LAKE })
    add('hill', { at: at('12:30:00'), gps: HILL })
    add('x', { at: at('10:10:00') }) // 离山顶 2 小时 20 分
    add('y', { at: at('11:00:00') })
    settle()
    assert.deepEqual(suggestPlaces('y').map((s) => s.name), ['湖边', '山顶'])
    assert.deepEqual(listUnplaced().map((g) => [g.photos.map((p) => p.id), g.suggestions.map((s) => s.name)]), [[['x', 'y'], ['湖边']]])
  })

  it('拍摄时间来自文件修改时间的，两边都不参与', () => {
    add('x')
    add('ref', { gps: LAKE, fromFile: 1 })
    settle()
    assert.deepEqual(suggestPlaces('x'), [])
    getDB().exec("UPDATE photos SET timeFromFile = 1 - timeFromFile")
    assert.deepEqual(suggestPlaces('x'), [])
  })

  it('不参考手动填的坐标', () => {
    add('x')
    add('y', { at: at('10:01:00') })
    fillPlaces([{ photoIds: ['y'], place: place({ name: '湖边', ...LAKE }) }])
    assert.equal(row('y').geoLat, LAKE.lat)
    assert.deepEqual(suggestPlaces('x'), [])
  })

  it('确认前哪里都不出现，只在未标地点里', () => {
    add('x', { at: at('10:00:02') })
    add('ref', { at: at('10:00:00'), gps: LAKE })
    settle()
    const album = createAlbum({ name: '湖', filter: { placeNames: ['湖边'] } } as any)
    const seen = () => ({
      geo: row('x').geoLat, name: name('x'), city: row('x').city, group: row('x').placeGroupId,
      filter: ids({ placeNames: ['湖边'] }), byCity: ids({ cities: ['杭州市'] }), album: getAlbum(album.id)!.photoCount,
      stats: photoStats('city', {}).find((g) => g.key === '杭州市')!.count,
      facet: computeAlbumFacets({}).countries[0].count, groups: listPlaceGroups()[0].photoCount,
    })
    assert.equal(suggestPlaces('x').length, 1)
    assert.deepEqual(listUnplaced().map((g) => [g.photos.map((p) => p.id), g.suggestions[0].name]), [[['x'], '湖边']])
    assert.deepEqual(seen(), { geo: null, name: null, city: null, group: null, filter: ['ref'], byCity: ['ref'], album: 1, stats: 1, facet: 1, groups: 1 })
    confirm('x')
    const both = ['ref', 'x']
    assert.deepEqual(seen(), { geo: LAKE.lat, name: '湖边', city: '杭州市', group: row('ref').placeGroupId, filter: both, byCity: both, album: 2, stats: 2, facet: 2, groups: 2 })
    assert.deepEqual(listUnplaced(), [])
  })

  it('旅行识别在确认后才算上', () => {
    setSetting('residenceCities', JSON.stringify(['北京市']))
    const trip = () => (querySuggestions({ presetId: 'trip', overrides: { minPhotos: 1, minDays: 1 } }) as any).groups?.[0]?.drafts ?? []
    for (let i = 0; i < 6; i++) add(`x${i}`, { at: at(`1${i}:00:00`) })
    settle()
    assert.equal(trip().length, 0)
    fillPlaces([{ photoIds: ['x0', 'x1', 'x2', 'x3', 'x4', 'x5'], place: place({ name: '湖边', city: '杭州市', country: '中国', ...LAKE }) }])
    assert.equal(trip().length, 1)
  })

  it('未标地点按天、推荐和间隔分段', () => {
    add('a1', { at: at('08:00:00') })
    add('a2', { at: at('08:30:00') })
    add('a3', { at: at('13:00:00') })
    add('b1', { at: at('09:00:00', '2026-05-02') })
    add('b2', { at: at('18:00:00', '2026-05-02') })
    add('lake', { at: at('09:01:00', '2026-05-02'), gps: LAKE })
    add('hill', { at: at('18:01:00', '2026-05-02'), gps: HILL })
    add('none', { at: null })
    settle()
    assert.deepEqual(listUnplaced().map((g) => [g.day, g.photos.map((p) => p.id), g.suggestions.map((s) => s.name)]), [
      ['2026-05-02', ['b1'], ['湖边']], ['2026-05-02', ['b2'], ['山顶']],
      ['2026-05-01', ['a1', 'a2'], []], ['2026-05-01', ['a3'], []], [null, ['none'], []],
    ])
  })
})

describe('填地点', () => {
  it('无 GPS 照片填入整组改过名的地点，组名优先，仍保留填入的名字', () => {
    add('ref', { gps: LAKE })
    add('x')
    settle()
    setPlaceName('ref', 'group', '展馆')
    const groupId = row('ref').placeGroupId
    const r = fillPlaces([{ photoIds: ['x'], place: place({ name: '入口', ...LAKE, groupId }) }])
    assert.deepEqual([row('x').placeGroupId, name('x'), row('x').manualName], [groupId, '展馆', '入口'])
    restoreFills(r.previous)
    assert.equal(name('ref'), '展馆')
    assert.equal(name('x'), null)
  })

  it('只有手动坐标的图库有地点组，自带 GPS 张数独立统计', async () => {
    const { listLibraries } = await import('../src/services/libraries')
    add('a')
    add('b')
    fillPlaces([{ photoIds: ['a', 'b'], place: place({ ...LAKE, name: '展馆' }) }])
    settle()
    const lib = (await listLibraries()).find(l => l.root === '/lib')!
    assert.deepEqual([lib.gpsCount, lib.placeGroups, lib.namedGroups], [0, 1, 1])
  })

  it('撤销后和填之前一模一样', () => {
    add('x')
    add('ref', { gps: LAKE })
    settle()
    const old = row('x')
    const r = confirm('x')
    assert.equal(r.updated[0].locationName, '湖边')
    restoreFills(r.previous)
    assert.deepEqual(row('x'), old)
  })

  it('自带 GPS 也能纠偏；参数不对不写', () => {
    add('x')
    add('own', { gps: LAKE })
    const { previous } = fillPlaces([{ photoIds: ['x', 'own'], place: place({ name: 'a', ...HILL }) }])
    assert.deepEqual([row('own').geoLat, row('own').latitude], [HILL.lat, LAKE.lat])
    restoreFills(previous)
    assert.equal(row('x').manualLat, null)
    for (const items of [[], [{ photoIds: [] }], [{ photoIds: ['x'], place: {} }], [{ photoIds: ['x'], place: { name: 'a', lat: 95, lng: 0 } }], [{ photoIds: ['x'], place: { name: 'a', lat: 1 } }],
      [{ photoIds: ['x'], place: null }, { photoIds: ['x'], place: null }]]) assert.throws(() => validateFill(items), status(400), JSON.stringify(items))
  })

  it('重新扫描覆盖照片信息、重新分组、清空自动地名后还在', () => {
    add('x')
    fillPlaces([{ photoIds: ['x'], place: place({ name: '小店', city: '杭州市', country: '中国', ...LAKE }) }])
    getDB().exec("UPDATE photos SET latitude = NULL, longitude = NULL, dateTaken = '2026-05-01T11:00:00.000' WHERE id = 'x'")
    assignPlaceGroups()
    resolvePhotos()
    assert.deepEqual([name('x'), row('x').city, row('x').geoLat], ['小店', '杭州市', LAKE.lat])
    getDB().exec("UPDATE place_groups SET autoName = '自动名', city = '某市', geocodedAt = '2026-01-01'")
    resolvePhotos()
    assert.deepEqual([name('x'), row('x').city], ['小店', '某市'], '地名是主人选的，区域名听地图服务的')
  })

  it('拆分保存只改地名保留手动坐标，采用新坐标时只写入勾选照片', async () => {
    const { planGroupSave } = await import('../../web/src/components/gallery/placeScope')
    add('a', { gps: LAKE })
    add('b', { gps: LAKE })
    settle()
    function save(name: string, point: typeof LAKE, nameOnly: boolean) {
      const photos = getPlaceGroup(row('a').placeGroupId)!.photos
      const picked = new Set(['a'])
      const plan = planGroupSave(photos, picked, name, point, nameOnly)
      if ('point' in plan) fillPlaces([{ photoIds: [...picked], place: place({ name, ...plan.point }) }])
      else if ('ids' in plan) setPlaceName('a', 'selection', name, plan.ids)
      else assert.fail(plan.blocked)
    }
    save('亭子', HILL, true)
    assert.deepEqual([name('a'), row('a').manualLat, row('a').manualLng], ['亭子', null, null])
    save('山庄', HILL, false)
    assert.deepEqual([name('a'), row('a').manualLat, row('a').manualLng], ['山庄', HILL.lat, HILL.lng])
    save('庭院', LAKE, true)
    assert.deepEqual([name('a'), row('a').geoLat, row('a').geoLng], ['庭院', HILL.lat, HILL.lng])
    assert.deepEqual([name('b'), row('b').manualLat], ['湖边', null])
  })

  it('只纠偏勾选的照片，按新位置匹配常用地点，撤销和恢复自动都能重算', () => {
    add('x', { gps: LAKE })
    add('y', { gps: LAKE })
    settle()
    const f = createFavorite({ ...HILL, radius: 100, name: '山庄' }).favorite!
    const first = fillPlaces([{ photoIds: ['x'], place: place(HILL) }])
    assert.deepEqual([row('x').geoLat, row('x').longitude, row('x').favoritePlaceId, name('x')], [HILL.lat, LAKE.lng, f.id, '山庄'])
    assert.deepEqual([row('y').manualLat, name('y')], [null, '湖边'])
    assert.deepEqual(listPlaceGroups().flatMap(g => g.namedRows.map(r => [r.moved, r.name, r.photoCount])), [[true, '', 1]])
    const reset = fillPlaces([{ photoIds: ['x'], place: null }])
    assert.deepEqual([row('x').geoLng, row('x').favoritePlaceId, name('x')], [LAKE.lng, null, '湖边'])
    restoreFills(reset.previous)
    assert.equal(name('x'), '山庄')
    restoreFills(first.previous)
    assert.deepEqual([row('x').manualLng, name('x')], [null, '湖边'])
  })

  it('整组移走后撤销接回组名、组名例外和自动名', () => {
    add('x', { gps: LAKE })
    settle()
    createFavorite({ ...LAKE, radius: 100, name: '庭院' })
    setPlaceName('x', 'selection', '湖畔', ['x'])
    const move = () => fillPlaces([{ photoIds: ['x'], place: place({ ...HILL, name: '山庄' }) }])
    const { previous } = move()
    assert.equal(name('x'), '山庄')
    assert.equal(listPlaceGroups()[0].name, '山庄')
    restoreFills(previous)
    assert.deepEqual([row('x').manualLat, row('x').placeNameMode, name('x')], [null, 'group', '湖畔'])
    move()
    fillPlaces([{ photoIds: ['x'], place: null }])
    assert.equal(row('x').geoLat, LAKE.lat)
    assert.equal(getPlaceGroup(row('x').placeGroupId)?.autoName, '湖边')
  })

  it('照片后来有了 GPS：坐标用手动的，填的名字保留', () => {
    add('x')
    add('n')
    fillPlaces([{ photoIds: ['x'], place: place({ name: '小店', ...LAKE }) }, { photoIds: ['n'], place: place({ name: '只有名字' }) }])
    getDB().prepare('UPDATE photos SET latitude = ?, longitude = ?').run(HILL.lat, HILL.lng)
    settle()
    assert.deepEqual([row('x').geoLat, name('x')], [LAKE.lat, '小店'])
    assert.deepEqual([row('n').geoLat, name('n')], [HILL.lat, '只有名字'])
  })

  it('只写名字：能搜到、能筛选，没有坐标也不进地点组', () => {
    add('x')
    fillPlaces([{ photoIds: ['x'], place: place({ name: '外婆家' }) }])
    assert.deepEqual([row('x').geoLat, row('x').placeGroupId, name('x')], [null, null, '外婆家'])
    assert.deepEqual(ids({ placeNames: ['外婆家'] }), ['x'])
    assert.deepEqual(nameOnlyGroups().map(g => [g.name, g.nameOnly.map(p => p.id)]), [['外婆家', ['x']]])
    assert.deepEqual(computeAlbumFacets({}).countries, [{ name: '未知国家', count: 1, cities: [{ name: '未知城市', count: 1, places: [{ name: '外婆家', count: 1 }] }] }])
    assert.equal(queryPhotos({}, {}).photos[0].placeSource, 'photo')
    resolvePhotos()
    assert.equal(name('x'), '外婆家')
    fillPlaces([{ photoIds: ['x'], place: null }])
    assert.equal(name('x'), null)
  })

  it('选相册里别的日子去过的地点：新建一组，沿用查过的地名，不拉长原来那组', () => {
    add('old', { at: at('10:00:00', '2025-01-01'), gps: LAKE })
    add('x')
    settle()
    const g = listPlaceGroups()[0]
    fillPlaces([{ photoIds: ['x'], place: place({ name: g.name, lat: g.lat, lng: g.lng, groupId: g.id }) }])
    const mine = getPlaceGroup(row('x').placeGroupId)!
    assert.notEqual(mine.id, g.id)
    assert.deepEqual([mine.autoName, mine.city, mine.incomplete], ['湖边', '杭州市', false])
    assert.equal(getPlaceGroup(g.id)!.endTime, getPlaceGroup(g.id)!.startTime)
  })

  it('图钉拖远了就不算原来那个地点组', () => {
    add('ref', { gps: LAKE })
    add('x')
    settle()
    fillPlaces([{ photoIds: ['x'], place: place({ name: '湖边', groupId: row('ref').placeGroupId, ...north(LAKE, 900) }) }])
    assert.notEqual(row('x').placeGroupId, row('ref').placeGroupId)
    assert.equal(name('x'), '湖边')
  })
})

describe('常用地点', () => {
  const HOME = { name: '家', ...LAKE, radius: 200 }

  it('封面按实际拍摄时刻取最新一张，移出、改范围和撤销后按当前归属重选', () => {
    add('late', { gps: north(LAKE, 120), at: at('10:00:00'), tz: '+08:00' })
    add('early', { gps: LAKE, at: at('11:00:00'), tz: '+10:00' })
    settle()
    getDB().exec("UPDATE photos SET thumbnailUrl = id, placeOverride = id")
    const home = createFavorite(HOME).favorite!
    assert.equal(home.coverThumbnailUrl, 'late')
    assert.deepEqual((favoritePhotos(home.id) as { id: string }[]).map(p => p.id), ['late', 'early'])
    assert.equal(updateFavorite(home.id, { radius: 50 }).favorite!.coverThumbnailUrl, 'early')
    assert.equal(updateFavorite(home.id, { excludedNames: ['early'] }).favorite!.coverThumbnailUrl, null)
    assert.equal(updateFavorite(home.id, home).favorite!.coverThumbnailUrl, 'late')
    assert.equal(updateFavorite(home.id, { excludedNames: ['late'] }).favorite!.coverThumbnailUrl, 'early')
    assert.equal(updateFavorite(home.id, { excludedNames: [] }).favorite!.coverThumbnailUrl, 'late')
  })

  it('移出按名字保留，重叠时顺延到另一圈，撤销修改和移除能恢复名单', () => {
    add('a', { gps: LAKE })
    settle()
    const original = createFavorite(HOME).favorite!
    const next = createFavorite({ ...HOME, name: '公园', ...north(LAKE, 50) }).favorite!
    const excluded = updateFavorite(original.id, { excludedNames: ['湖边'] }).favorite!
    assert.equal(name('a'), '公园')
    assert.equal(excluded.photoCount, 0)
    assert.deepEqual(ids({ placeNames: ['家'] }), [])
    assert.deepEqual(ids({ placeNames: ['湖边'] }), ['a'])
    assert.equal((favoritePhotos(original.id)[0] as any).otherId, next.id)
    updateFavorite(original.id, original)
    assert.equal(name('a'), '家')
    updateFavorite(original.id, excluded)
    deleteFavorite(original.id)
    createFavorite(excluded)
    deleteFavorite(next.id)
    assert.equal(name('a'), '湖边')
    updateFavorite(original.id, HILL)
    assert.deepEqual(updateFavorite(original.id, LAKE).favorite!.excludedNames, ['湖边'])
    add('b', { gps: LAKE, at: at('11:00:00', '2026-06-28') })
    settle()
    assert.deepEqual(['a', 'b'].map(name), ['湖边', '湖边'])
    setPlaceName('a', 'photo', '家')
    assert.equal(name('a'), '家')
    assert.equal(name('b'), '湖边')
    assert.throws(() => updateFavorite(original.id, { excludedNames: [42] }), status(400))
  })

  it('移出后整组重新命名和填地点仍尊重手动选择', () => {
    add('a', { gps: LAKE })
    add('b')
    settle()
    createFavorite({ ...HOME, excludedNames: ['湖边', ''] })
    setPlaceName('a', 'selection', '新名字', ['a'])
    assert.equal(name('a'), '新名字')
    const { previous } = fillPlaces([{ photoIds: ['b'], place: place({ name: '家', ...LAKE }) }])
    assert.equal(name('b'), '家')
    restoreFills(previous)
    assert.equal(name('b'), null)
  })

  it('无地名也能移出，重新打开数据库后继续生效', async () => {
    add('a', { gps: LAKE })
    assignPlaceGroups()
    const f = createFavorite({ ...HOME, excludedNames: [''] }).favorite!
    assert.equal(f.photoCount, 0)
    const { closeDB } = await import('../src/db')
    closeDB()
    prepareDB()
    resolvePhotos()
    assert.equal(name('a'), null)
    assert.deepEqual(listFavorites()[0].excludedNames, [''])
    assert.equal(updateFavorite(f.id, { excludedNames: [] }).favorite!.photoCount, 1)
  })

  it('范围内新旧照片都显示它的名字，原地名保留，两个名字都能筛；移除后恢复', () => {
    add('in', { gps: north(LAKE, 150) })
    add('out', { gps: north(LAKE, 260) })
    settle()
    const r = createFavorite(HOME)
    assert.deepEqual(r.updated.map((p) => [p.id, p.locationName, p.placeOriginalName]), [['in', '家', '湖边']])
    assert.deepEqual([r.favorite!.photoCount, r.favorite!.originalNames], [1, ['湖边']])
    add('new', { gps: LAKE, at: at('10:00:00', '2026-06-01') })
    settle()
    assert.equal(name('new'), '家')
    assert.deepEqual(ids({ placeNames: ['家'] }), ['in', 'new'])
    assert.deepEqual(ids({ placeNames: ['湖边'] }), ['in', 'new', 'out'])
    const facets = computeAlbumFacets({})
    assert.deepEqual(facets.countries[0].cities![0].places, [{ name: '湖边', count: 3 }, { name: '家', count: 2 }])
    deleteFavorite(r.favorite!.id)
    assert.deepEqual(['in', 'new', 'out'].map((id) => [name(id), row(id).placeOriginalName]), [['湖边', null], ['湖边', null], ['湖边', null]])
  })

  it('优先级：单张手动名 > 常用地点 > 整组改名 > 自动地名', () => {
    add('a', { gps: LAKE })
    add('b', { gps: LAKE })
    settle()
    setPlaceName('a', 'group', '整组名')
    assert.equal(name('a'), '整组名')
    createFavorite(HOME)
    assert.deepEqual([name('a'), row('a').placeOriginalName, listPlaceGroups()[0].name, listPlaceGroups()[0].baseName], ['家', '整组名', '家', '整组名'])
    setPlaceName('a', 'photo', '厨房')
    const summary = listPlaceGroups()[0]
    const detail = getPlaceGroup(summary.id)!
    assert.deepEqual(summary.namedRows, detail.namedRows)
    assert.deepEqual(summary.namedRows.map(r => [r.name, r.photoCount]), [['厨房', 1], ['整组名', 1]])
    assert.deepEqual(detail.photos.map(p => p.handName), ['厨房', '整组名'])
    assert.deepEqual(summary.namedRows.map(r => r.favoriteNames), [[], ['家']])
    assert.deepEqual([name('a'), row('a').placeOriginalName, name('b')], ['厨房', null, '家'])
    assert.deepEqual(queryPhotos({}, {}).photos.map((p) => p.placeSource).sort(), ['favorite', 'photo'])
  })

  it('手写名和自动名只有在常用地点实际覆盖时才保留对应关系，移除后恢复', () => {
    add('a', { gps: LAKE })
    settle()
    const home = createFavorite(HOME).favorite!
    const detail = () => getPlaceGroup(row('a').placeGroupId)!
    assert.equal(detail().photos[0].placeOriginalName, '湖边')
    setPlaceName('a', 'group', '小院')
    assert.deepEqual(listPlaceGroups()[0].namedRows[0].favoriteNames, ['家'])
    setPlaceName('a', 'group', '家')
    assert.deepEqual(detail().namedRows[0].favoriteNames, [])
    setPlaceName('a', 'group', '小院')
    deleteFavorite(home.id)
    assert.deepEqual(listPlaceGroups()[0].namedRows[0].favoriteNames, [])
    assert.equal(detail().photos[0].locationName, '小院')
    assert.equal(detail().photos[0].placeOriginalName, null)
  })

  it('重叠时取圆心最近的', () => {
    add('x', { gps: north(LAKE, 120) })
    settle()
    createFavorite({ ...HOME, radius: 500 })
    createFavorite({ name: '公司', ...north(LAKE, 150), radius: 100 })
    assert.equal(name('x'), '公司')
  })

  it('常用地点同步改写两册条件，保留匹配未变的移动与移出，真实变化和既有失效均不复活', async () => {
    const { splitPhotos, undoSplit, listMoveBatches } = await import('../src/services/albumMoves')
    const { removePhotos, addPhotos, updateAlbum } = await import('../src/services/albums')
    const { closeDB } = await import('../src/db')
    for (const id of ['a', 'b', 'c', 'd']) add(id, { gps: id === 'c' ? north(LAKE, 150) : LAKE })
    settle()
    const favorite = createFavorite({ ...HOME, radius: 200 }).favorite!
    const filter = { placeNames: ['家'] }
    const a = createAlbum({ name: 'A', filter }).id
    const b = createAlbum({ name: 'B', filter }).id
    const receipt = splitPhotos(a, { ids: ['a', 'b', 'c'], action: 'move', to: b }).undo!
    removePhotos(a, { ids: ['d'] })
    addPhotos(b, { ids: ['b'] })
    const list = () => listMoveBatches(a).moves
    updateFavorite(favorite.id, { name: '新家' })
    assert.deepEqual(list().map(m => m.safeIds), [['d'], ['a', 'c']])
    updateFavorite(favorite.id, { name: '小院', radius: 50 })
    updateFavorite(favorite.id, { name: '家', radius: 200 })
    assert.deepEqual(list()[1].keptIds, ['a'])
    assert.equal(undoSplit(a, receipt).restored, 1)
    closeDB()
    prepareDB()
    assert.deepEqual(list().map(m => m.safeIds), [['d'], []])
    updateAlbum(a, { filter: { placeNames: ['小院'] } })
    updateAlbum(a, { filter })
    updateFavorite(favorite.id, { name: '大院' })
    assert.equal(list()[0].undo, null)
  })

  it('同步条件写入中断全部回滚，额外的未核实改写不能使旧凭据生效', async () => {
    const { splitPhotos, undoSplit, listMoveBatches } = await import('../src/services/albumMoves')
    add('a', { gps: LAKE })
    settle()
    const favorite = createFavorite(HOME).favorite!
    const a = createAlbum({ name: 'A', filter: { placeNames: ['家'] } }).id
    const b = createAlbum({ name: 'B' }).id
    const { undo } = splitPhotos(a, { ids: ['a'], action: 'move', to: b })
    const db = getDB()
    db.exec(`CREATE TEMP TRIGGER fail_renew BEFORE UPDATE OF digest ON album_move_items
      BEGIN SELECT RAISE(ABORT,'fail_renew'); END`)
    assert.throws(() => updateFavorite(favorite.id, { name: '新家' }), /fail_renew/)
    db.exec('DROP TRIGGER fail_renew')
    assert.deepEqual(listMoveBatches(a).moves[0].undo, undo)
    assert.equal(name('a'), '家')
    db.exec(`CREATE TEMP TRIGGER unrelated AFTER UPDATE OF filter ON albums WHEN NEW.id=${a}
      BEGIN UPDATE albums SET filter='{"cities":["A"]}' WHERE id=${b}; END`)
    updateFavorite(favorite.id, { name: '新家' })
    db.exec('DROP TRIGGER unrelated')
    assert.equal(listMoveBatches(a).moves[0].undo, null)
    assert.throws(() => undoSplit(a, undo), status(409))
  })

  it('常用地点改名命中同名照片，照片本身未更新也只跳过新增命中的那张', async () => {
    const { splitPhotos, listMoveBatches } = await import('../src/services/albumMoves')
    const { addPhotos } = await import('../src/services/albums')
    add('a', { gps: LAKE })
    add('b', { gps: HILL })
    settle()
    const favorite = createFavorite(HOME).favorite!
    const a = createAlbum({ name: 'A' }).id
    const b = createAlbum({ name: 'B', filter: { placeNames: ['家'] } }).id
    addPhotos(a, { ids: ['a', 'b'] })
    splitPhotos(a, { ids: ['a', 'b'], action: 'move', to: b })
    const other = name('b')!
    updateFavorite(favorite.id, { name: other })
    const [batch] = listMoveBatches(a).moves
    assert.deepEqual(batch.safeIds, ['a'])
    assert.deepEqual(batch.skips.map(s => [s.id, s.code]), [['b', 'match']])
  })

  it('调范围、改名后相册收录跟着变，不因为设名字或改名少照片', () => {
    add('in', { gps: LAKE })
    add('edge', { gps: north(LAKE, 300) })
    settle()
    const byOld = createAlbum({ name: '旧名', filter: { placeNames: ['湖边'] } } as any).id
    const id = createFavorite(HOME).favorite!.id
    const byNew = createAlbum({ name: '新名', filter: { placeNames: ['家'] } } as any).id
    const n = () => [getAlbum(byOld)!.photoCount, getAlbum(byNew)!.photoCount]
    assert.deepEqual(n(), [2, 1])
    updateFavorite(id, { radius: 400 })
    assert.deepEqual(n(), [2, 2])
    assert.equal(updateFavorite(id, { name: '老家' }).albumsRenamed, 1)
    assert.deepEqual(n(), [2, 2])
    assert.deepEqual(getAlbum(byNew)!.filter!.placeNames, ['老家'])
    const gone = deleteFavorite(id)
    assert.deepEqual(gone.albumsAffected, ['新名'])
    assert.deepEqual(n(), [2, 0])
    createFavorite({ id, name: '老家', ...LAKE, radius: 400 })
    assert.deepEqual([n(), listFavorites()[0].id], [[2, 2], id], '撤销移除')
  })

  it('选常用地点填的照片，以后改名、移除都跟着变', () => {
    add('x')
    const id = createFavorite(HOME).favorite!.id
    fillPlaces([{ photoIds: ['x'], place: place({ name: '家', ...LAKE }) }])
    assert.deepEqual([name('x'), row('x').manualName], ['家', null])
    updateFavorite(id, { name: '老家' })
    assert.equal(name('x'), '老家')
    deleteFavorite(id)
    settle()
    assert.equal(name('x'), '湖边')
  })

  it('同名、空名、范围超出都拒绝', () => {
    const id = createFavorite(HOME).favorite!.id
    assert.throws(() => createFavorite({ ...HOME, name: ' 家 ' }), status(409))
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(31) }, { radius: 49 }, { radius: 501 }, { lat: 91 }]) assert.throws(() => updateFavorite(id, bad), status(400), JSON.stringify(bad))
    assert.equal(updateFavorite(id, { name: '家' }).favorite!.name, '家')
    assert.throws(() => updateFavorite(999, {}), status(404))
  })
})

describe('手写过的地名', () => {
  const near = (p: { lat: number; lng: number }) => handNames({ groupId: null, at: [p] }).map((n) => n.name)

  it('单张、整组、填地点时的名字都算；300 米外的不算，自动地名不算', () => {
    add('single', { gps: LAKE })
    add('auto', { gps: LAKE })
    add('whole', { gps: north(LAKE, 250), at: at('10:00:00', '2026-05-03') })
    add('filled', { at: at('10:00:00', '2026-05-05') })
    add('far', { gps: north(LAKE, 320), at: at('10:00:00', '2026-05-07') })
    settle()
    setPlaceName('single', 'photo', '台阶')
    setPlaceName('whole', 'group', '小店')
    setPlaceName('far', 'group', '对岸')
    fillPlaces([{ photoIds: ['filled'], place: place({ name: '长椅', ...north(LAKE, 100) }) }])
    assert.deepEqual(near(LAKE), ['台阶', '长椅', '小店'])
    assert.deepEqual(listPlaceGroups().flatMap(g => g.namedRows.map(r => r.name)).sort(), ['台阶', '长椅', '小店', '对岸'].sort())
    assert.deepEqual(near(HILL), [])
    assert.deepEqual(handNames(readHandNameScope({ group: String(row('far').placeGroupId) })).map((n) => n.name), ['对岸', '小店', '长椅'])
  })

  it('同名只列一次，用得多的在前；没有照片再用的不出现', () => {
    for (const id of ['a', 'b', 'c']) add(id, { gps: LAKE })
    settle()
    setPlaceName('a', 'photo', '台阶')
    setPlaceName('a', 'photos', '小店', ['b', 'c'])
    assert.deepEqual(near(LAKE), ['小店', '台阶'])
    setPlaceName('a', 'photo', null)
    assert.deepEqual(near(LAKE), ['小店'])
    setPlaceName('a', 'group', '湖心')
    setPlaceName('a', 'photo', '台阶')
    assert.deepEqual(near(LAKE), ['小店', '台阶'], '组里照片都单独命名后，组名没有照片在用')
    assert.deepEqual(listPlaceGroups()[0].namedRows.map(r => [r.name, r.photoCount]), [['台阶', 1], ['小店', 2]])
  })

  it('跨 180 度经线也能找到；参数不对时拒绝', () => {
    add('w', { gps: { lat: 0, lng: 179.9995 } })
    settle()
    setPlaceName('w', 'photo', '海上')
    assert.deepEqual(near({ lat: 0, lng: -179.9995 }), ['海上'])
    for (const q of [{}, { at: '' }, { at: '30' }, { at: '91,0' }, { at: '30,' }]) assert.throws(() => readHandNameScope(q), status(400), JSON.stringify(q))
    assert.throws(() => readHandNameScope({ group: '999' }), status(404))
  })
})

describe('按勾选范围改名', () => {
  it('33 张里有 5 张单独改过名：保存和恢复自动均覆盖全组，撤销还原所有名字', () => {
    const all = Array.from({ length: 33 }, (_, i) => String(i + 1))
    for (const id of all) add(id, { gps: LAKE })
    settle()
    const group = () => getPlaceGroup(row('1').placeGroupId)!
    const first = '花园游客中心'
    setPlaceName('1', 'group', '旧组名')
    setPlaceName('1', 'photos', first, ['1', '29'])
    setPlaceName('1', 'photos', '花圃', ['31', '32'])
    setPlaceName('33', 'photo', '树下')
    const before = group()
    for (const value of [first, null]) {
      const result = setPlaceName('1', 'selection', value, all)
      assert.equal(result.updated.length, 33)
      const changed = group()
      assert.equal(changed.overrideName, value)
      assert.equal(changed.name, value ?? '湖边')
      assert.ok(changed.photos.every(p => p.locationName === changed.name && p.placeOverride === null))
      assert.ok(changed.photos.every(p => p.placeSource === (value ? 'group' : 'auto')))
      assert.equal(restorePlaceName(result.previous).updated.length, 33)
      assert.deepEqual(group(), before)
    }
    const subset = before.photos.filter(p => p.handName === '花圃').map(p => p.id)
    const r = setPlaceName('31', 'selection', '小桥', subset)
    assert.deepEqual(r.updated.map(p => p.id).sort(), ['31', '32'])
    assert.deepEqual(all.map(name), all.map(id => subset.includes(id) ? '小桥' : before.photos.find(p => p.id === id)!.locationName))
    restorePlaceName(r.previous)
    assert.deepEqual(group(), before)
    const partial = setPlaceName('1', 'selection', null, ['1', '2'])
    assert.deepEqual(['1', '2', '3', '33'].map(name), ['湖边', '湖边', '旧组名', '树下'])
    assert.deepEqual(group().photos.filter(p => ['1', '2'].includes(p.id)).map(p => p.handName), [null, null])
    restorePlaceName(partial.previous)
    assert.deepEqual(group(), before)
  })

  it('已有常用地点时新组名立即生效，重算和撤销都保留原状态', () => {
    for (const id of ['a', 'b']) add(id, { gps: LAKE })
    settle()
    createFavorite({ name: '家', ...LAKE, radius: 200 })
    setPlaceName('a', 'photo', '小店')
    const group = () => getPlaceGroup(row('a').placeGroupId)!
    const before = group()
    const r = setPlaceName('a', 'selection', '新组名', ['a', 'b'])
    resolvePhotos()
    assert.equal(group().name, '新组名')
    assert.ok(group().photos.every(p => p.placeOverride === null && p.locationName === '新组名' && !p.placeOriginalName))
    const reset = setPlaceName('a', 'selection', null, ['a', 'b'])
    assert.deepEqual(['a', 'b'].map(name), ['家', '家'])
    restorePlaceName(reset.previous)
    assert.deepEqual(['a', 'b'].map(name), ['新组名', '新组名'])
    restorePlaceName(r.previous)
    assert.deepEqual(group(), before)
    assert.throws(() => setPlaceName('a', 'selection', '无效', ['a', 'missing']), status(400))
    assert.deepEqual(group(), before)
  })
})

describe('撤销改名', () => {
  it('整组改名不动单独命名的照片，撤销后都回到原样', () => {
    for (const id of ['a', 'b']) add(id, { gps: LAKE })
    settle()
    setPlaceName('a', 'photo', '台阶')
    const whole = setPlaceName('a', 'group', '湖心')
    assert.deepEqual([name('a'), name('b')], ['台阶', '湖心'])
    const some = setPlaceName('a', 'photos', '小店', ['a', 'b'])
    restorePlaceName(some.previous)
    assert.deepEqual([name('a'), name('b')], ['台阶', '湖心'])
    assert.deepEqual(restorePlaceName(whole.previous).updated.map((p) => [p.id, p.locationName]).sort(), [['a', '台阶'], ['b', '湖边']])
  })

  it('格式不对、组已不存在时拒绝', () => {
    for (const bad of [null, {}, { groupId: 1, photos: [] }, { groupId: 1, photos: [{ id: 1, placeOverride: null }] }]) assert.throws(() => restorePlaceName(bad), status(400))
    assert.throws(() => restorePlaceName({ groupId: 999, overrideName: null, photos: [] }), status(404))
  })
})

describe('相册内页的临时筛选', () => {
  it('显示名和原地名都能匹配，和服务端一致', async () => {
    const { applyFilter, computeFacets, emptyFilter } = await import('../../web/src/utils/albumFilter')
    add('in', { gps: LAKE })
    add('out', { gps: north(LAKE, 300) })
    settle()
    createFavorite({ name: '家', ...LAKE, radius: 100 })
    const photos = getDB().prepare('SELECT * FROM photos').all() as any[]
    const facets = computeFacets(photos).places
    assert.deepEqual(facets.map((f) => [f.key, f.count]), [['湖边', 2], ['家', 1]])
    for (const f of facets) assert.deepEqual(applyFilter(photos, { ...emptyFilter(), places: [f.key] }).map((p) => p.id).sort(), ids({ placeNames: [f.key] }))
  })
})

describe('旧库升级', () => {
  it('列已加但补标中断：与完成标记一起回滚，重启后排除文件时间，手动名只在全部出现', async () => {
    const { wallFromDate } = await import('../src/services/days')
    const { closeDB } = await import('../src/db')
    const t = new Date('2026-03-02T06:00:00Z')
    for (const id of ['file', 'named', 'known']) add(id, { at: wallFromDate(t) })
    add('ref', { at: wallFromDate(t), gps: LAKE })
    const db = getDB()
    db.prepare("UPDATE photos SET lastModified = ?, timeFromFile = NULL WHERE id <> 'known'").run(t.toISOString())
    db.exec(`UPDATE photos SET placeOverride = '入口' WHERE id = 'named';
      CREATE TRIGGER interrupt BEFORE INSERT ON settings WHEN NEW.key = 'fileTimesMarked'
        BEGIN SELECT RAISE(ABORT, 'interrupt'); END`)
    assert.throws(() => prepareDB(), /interrupt/)
    assert.equal(row('file').timeFromFile, null)
    assert.equal(name('named'), null)
    db.exec('DROP TRIGGER interrupt')
    closeDB()
    prepareDB()
    prepareDB()
    assert.deepEqual(['file', 'known', 'ref'].map(id => row(id).timeFromFile), [1, 0, 1])
    assert.deepEqual(suggestPlaces('known'), [])
    getDB().exec("UPDATE photos SET timeFromFile = 0 WHERE id = 'ref'")
    assert.deepEqual(suggestPlaces('file'), [])
    assert.equal(suggestPlaces('known').length, 1)
    assert.equal(name('named'), '入口')
    assert.equal(nameOnlyGroups()[0].firstPhotoId, 'named')
    assert.ok(!listUnplaced().flatMap(g => g.photos).some(p => p.id === 'named'))
  })

  it('查看器与服务端对未标地点、半径上下限与默认值的判断一致', async () => {
    const { isUnplaced } = await import('../../web/src/utils/photoPoint')
    const { FAVORITE_RADIUS: ui } = await import('../../web/src/utils/placesApi')
    const { FAVORITE_RADIUS } = await import('../src/services/favoritePlaces')
    const { UNPLACED_SQL } = await import('../src/services/placeSuggest')
    assert.deepEqual({ min: ui.min, max: ui.max, default: ui.default }, FAVORITE_RADIUS)
    const q = getDB().prepare(`SELECT *, ${UNPLACED_SQL()} AS unplaced FROM photos p`)
    add('x')
    for (const lat of [null, 0]) for (const lng of [null, 0]) {
      for (const manualLat of [null, 1]) for (const manualLng of [null, 1]) {
        for (const label of [null, '', '展馆']) {
          getDB().prepare('UPDATE photos SET latitude = ?, longitude = ?, manualLat = ?, manualLng = ?, locationName = ?')
            .run(lat, lng, manualLat, manualLng, label)
          const r = q.get() as any
          assert.equal(isUnplaced(r), !!r.unplaced)
          assert.equal(isUnplaced(r), !label && (lat == null || lng == null) && (manualLat == null || manualLng == null))
        }
      }
    }
  })

  it('旧版 GPS 优先的计算列升级后立即显示手动坐标', () => {
    add('old', { gps: LAKE })
    const db = getDB()
    db.exec(`ALTER TABLE photos DROP COLUMN geoLat;
      ALTER TABLE photos DROP COLUMN geoLng;
      ALTER TABLE photos ADD COLUMN geoLat REAL GENERATED ALWAYS AS (COALESCE(latitude, manualLat)) VIRTUAL;
      ALTER TABLE photos ADD COLUMN geoLng REAL GENERATED ALWAYS AS (COALESCE(longitude, manualLng)) VIRTUAL`)
    db.prepare('UPDATE photos SET manualLat = ?, manualLng = ?').run(HILL.lat, HILL.lng)
    assert.equal(row('old').geoLat, LAKE.lat)
    prepareDB()
    prepareDB()
    assert.deepEqual([row('old').latitude, row('old').longitude, row('old').geoLat, row('old').geoLng], [LAKE.lat, LAKE.lng, HILL.lat, HILL.lng])
  })

  it('已有常用地点补上空名单，保留原中心', async () => {
    const { closeDB } = await import('../src/db')
    const f = createFavorite({ name: '旧家', ...LAKE, radius: 200 }).favorite!
    getDB().exec('ALTER TABLE favorite_places DROP COLUMN excludedNames')
    closeDB()
    prepareDB()
    assert.deepEqual(listFavorites(), [f])
  })

  it('补上新列；时间取自文件的旧照片认得出来，存储卡复制来的不误判', async () => {
    const { closeDB } = await import('../src/db')
    const { wallFromDate } = await import('../src/services/days')
    const mtime = new Date('2026-05-01T02:00:00.000Z')
    add('copy', { at: wallFromDate(mtime), make: 'Sony', model: 'A7' })
    add('file', { at: wallFromDate(mtime) })
    add('named', { at: at('07:00:00') })
    // 离线模拟旧版库，避免当前应用连接上的临时触发器引用待移除的列。
    const { default: Database } = await import('better-sqlite3')
    const file = getDB().name
    closeDB()
    const d = new Database(file)
    d.prepare('UPDATE photos SET lastModified = ?').run(mtime.toISOString())
    // 旧版没有引用 manualLat 的入库触发器。
    d.exec('DROP TRIGGER place_added; DROP INDEX idx_photos_favorite; DROP INDEX idx_photos_manualLat')
    d.exec('ALTER TABLE photos DROP COLUMN geoLat; ALTER TABLE photos DROP COLUMN geoLng')
    for (const c of ['manualLat', 'manualLng', 'manualName', 'manualCity', 'manualCountry', 'favoritePlaceId', 'placeOriginalName', 'timeFromFile', 'placeNameMode']) d.exec(`ALTER TABLE photos DROP COLUMN ${c}`)
    d.exec('DROP TABLE favorite_places')
    d.close()
    prepareDB()
    prepareDB()
    assert.deepEqual(['copy', 'file', 'named'].map((id) => row(id).timeFromFile), [null, 1, null])
    assert.equal(row('file').geoLat, null)
    assert.equal(row('file').placeNameMode, null)
    assert.deepEqual(listFavorites(), [])
  })
})

describe('地图预览', () => {
  it('离线读取附近与远处的高德、Google 原文，保留候选顺序和无坐标区域', () => {
    add('a', { gps: LAKE })
    settle()
    const id = row('a').placeGroupId
    const db = getDB()
    const raw = (provider: string, kind: string, data: unknown) =>
      db.prepare("INSERT INTO place_raw VALUES (?, ?, ?, '2026', NULL, ?)").run(id, provider, kind, JSON.stringify(data))
    const poi = { name: '桥', location: '120.15,30.25', typecode: '110000' }
    raw('amap', 'near', { regeocode: { aois: [poi], pois: [poi] } })
    raw('amap', 'far', { pois: [poi] })
    for (const kind of ['near', 'far']) raw('google', kind, { places: [
      { displayName: { text: '桥' }, id: 'b', location: { latitude: 35, longitude: 139 } },
    ] })
    const candidates = ['amap-aoi', 'amap-poi', 'amap-far', 'google', 'google-far', 'area']
      .map(source => ({ name: '桥', source, placeId: source.startsWith('google') ? 'b' : undefined }))
    db.prepare('UPDATE place_groups SET candidates = ? WHERE id = ?').run(JSON.stringify(candidates), id)
    const point = gcj2wgs(120.15, 30.25)
    assert.deepEqual(getPlaceGroup(id)!.candidates.map(c => [c.lng, c.lat]),
      [point, point, point, [139, 35], [139, 35], [undefined, undefined]])
  })

  it('交叉拍摄取最近两张照片的实际时差，每组只返回一次', () => {
    add('a', { at: at('17:36:00'), gps: LAKE })
    add('a2', { at: at('17:45:00'), gps: LAKE })
    add('b', { at: at('16:41:00'), gps: HILL })
    add('b2', { at: at('17:50:00'), gps: HILL })
    add('c', { at: at('17:44:35'), gps: north(HILL, 2000) })
    add('d', { at: at('17:36:00'), gps: north(HILL, 4000) })
    settle()
    const refs = getPlaceGroup(row('a').placeGroupId)!.references
    assert.deepEqual(refs.map(r => [r.offsetMs, r.photoCount]), [[0, 1], [-25000, 1], [300000, 2]])
  })

  it('组内空档超过两小时，即使区间重叠也不推荐', () => {
    add('a', { at: at('10:00:00'), gps: LAKE })
    add('a2', { at: at('15:00:00'), gps: LAKE })
    add('b', { at: at('12:30:00'), gps: HILL })
    settle()
    assert.deepEqual(getPlaceGroup(row('a').placeGroupId)!.references, [])
  })

  it('前后两小时含边界，排除本组，取最近三组和有效坐标', () => {
    add('a', { gps: LAKE })
    add('b', { at: at('09:58:00'), gps: HILL })
    add('c', { at: at('10:01:00'), gps: north(HILL, 2000) })
    add('d', { at: at('12:00:00'), gps: north(HILL, 4000) })
    add('e', { at: at('07:59:59'), gps: north(HILL, 6000) })
    getDB().exec("UPDATE photos SET manualLat = 31, manualLng = 121 WHERE id = 'b'")
    settle()
    const refs = () => getPlaceGroup(row('a').placeGroupId)!.references
    assert.deepEqual(refs().map(r => r.offsetMs), [60000, -120000, 7200000])
    assert.deepEqual([refs()[1].lat, refs()[1].lng, refs()[1].photoCount], [31, 121, 1])
    add('f', { at: at('09:56:00'), gps: north(HILL, 8000) })
    settle()
    assert.deepEqual(refs().map(r => r.groupId), ['c', 'b', 'f'].map(id => row(id).placeGroupId))
  })
})

describe('地点窗口撤掉已保存的修改', () => {
  function plan(anchor: string, ...picked: string[]) {
    const g = getPlaceGroup(row(anchor).placeGroupId)!
    return groupRestore(g.photos, new Set(picked), g.overrideName)
  }

  it('只撤掉勾选照片的手填地名，恢复后同名仍说明自动来源，撤销恢复手填名', () => {
    add('a', { gps: LAKE })
    add('b', { gps: LAKE })
    settle()
    setPlaceName('a', 'group', '纸鸢湾')
    assert.equal(plan('a'), null)
    for (const label of ['纸鸢湾', '湖边']) {
      setPlaceName('a', 'photo', label)
      const { ids, before } = plan('a', 'a')!
      assert.deepEqual(ids, ['a'])
      assert.equal(restoreButton(before, false, false).label, '撤掉手填地名')
      assert.match(restoreButton(before, true, false).warning, /未保存/)
      const result = setPlaceName('a', 'selection', null, ids)
      const group = getPlaceGroup(result.groupId)!
      assert.equal(name('b'), '纸鸢湾')
      assert.equal(plan('a', 'a'), null)
      assert.equal(restoreResult(before, group.photos, false),
        label === '湖边' ? '已改用自动地名，仍是「湖边」' : '已改用自动地名「湖边」')
      assert.match(restoreResult(before, group.photos, true), /automatic name/)
      restorePlaceName(result.previous)
      assert.equal(row('a').placeOverride, label)
    }
  })

  it('无自动名、城市名和常用地点各自显示实际结果，不受上次获取失败影响', () => {
    add('a', { gps: LAKE })
    settle()
    getDB().exec("UPDATE place_groups SET autoName = NULL, city = NULL, geocodeError = 'private-error'")
    function remove() {
      setPlaceName('a', 'selection', '纸鸢湾', ['a'])
      const { ids, before } = plan('a', 'a')!
      const result = setPlaceName('a', 'selection', null, ids)
      const group = getPlaceGroup(result.groupId)!
      assert.equal(group.incomplete, true)
      assert.equal(restoreResult(before, [], false), '未能确认全部恢复结果')
      assert.equal(restoreFailure(before, false), '撤掉手填地名失败')
      return restoreResult(before, group.photos, false)
    }
    assert.equal(remove(), '已撤掉手填地名，现为「未命名」')
    getDB().prepare('UPDATE place_groups SET autoName = ?').run('风'.repeat(80))
    assert.equal(remove(), '已改用自动地名「' + '风'.repeat(19) + '…」')
    getDB().exec('UPDATE place_groups SET autoName = NULL')
    getDB().exec("UPDATE place_groups SET city = '纸鸢城'")
    assert.equal(remove(), '已使用城市名「纸鸢城」')
    createFavorite({ ...LAKE, radius: 100, name: '看云台' })
    assert.equal(remove(), '已使用常用地点名「看云台」')
  })

  it('勾选变化区分仅位置、仅地名、两者及无自带位置，结果按编号核对，撤销保留原勾选范围', () => {
    add('a', { gps: LAKE })
    add('b')
    add('c', { gps: HILL })
    add('d', { gps: HILL })
    settle()
    const groupId = row('c').placeGroupId
    fillPlaces([
      { photoIds: ['a'], place: place({ ...HILL, groupId }) },
      { photoIds: ['b'], place: place({ ...HILL, groupId, name: '月灯桥' }) },
    ])
    setPlaceName('c', 'photo', '看云台')
    assert.equal(plan('c', 'd'), null)
    const single = plan('c', 'a')!
    assert.equal(restoreButton(single.before, false, false).label, '撤掉手填位置')
    assert.equal(restoreButton(single.before, false, false).warning, '')
    const point = fillPlaces([{ photoIds: single.ids, place: null }])
    assert.equal(restoreResult(single.before, point.updated, false), '已恢复原位置，现为「湖边」')
    restoreFills(point.previous)
    const both = plan('c', 'b')!
    assert.equal(restoreButton(both.before, false, false).label, '撤掉手填地名和位置')
    assert.equal(restoreButton(both.before, false, false).warning, '将失去位置')
    assert.match(restoreButton(both.before, true, true).warning, /No location.*Unsaved/)
    const viewer = fillRestore(['b'], { ...HILL, name: name('b') }, !!(row('b').manualName || row('b').placeOverride))
    for (const en of [false, true]) {
      assert.deepEqual(restoreButton(viewer, true, en), restoreButton(both.before, true, en))
    }
    const { ids, before } = plan('c', 'c', 'b', 'a')!
    assert.deepEqual(ids, ['c', 'b', 'a'])
    const action = restoreButton(before, true, false)
    assert.match(action.tip, /手填地名 2 张，手填位置 2 张/)
    assert.match(action.warning, /1 张将失去位置.*未保存/)
    const result = fillPlaces([{ photoIds: ids, place: null }])
    assert.equal(restoreResult(before, [...result.updated].reverse(), false),
      '勾选 3 张，2 张已撤掉手填地名，1 张已恢复原位置，1 张已无位置，地名不全相同')
    assert.equal(restoreResult(before, result.updated.slice(1), false), '未能确认全部恢复结果')
    assert.equal(restoreResult(both.before, result.updated, false), '已无位置和地名')
    assert.equal(restoreResult(viewer, result.updated, true), 'No location or name left')
    assert.equal(restoreResult(before, result.updated, true),
      'Selected: 3 · Manual names removed: 2 · Original locations restored: 1 · No location left: 1 · Names differ')
    assert.equal(name('d'), '山顶')
    restoreFills(result.previous)
    assert.deepEqual([row('a').manualLat, name('b'), name('c')], [HILL.lat, '月灯桥', '看云台'])
  })

  it('查看器只在有手填依据时称为手填地名，操作、警告和失败都跟随语言', () => {
    for (const [current, manual, zh, en] of [
      [place({ name: 'Pier' }), true, '撤掉手填地名', 'Remove manual name'],
      [place({ ...HILL }), false, '撤掉手填位置', 'Remove manual location'],
      [place({ ...HILL, name: 'Pier' }), true, '撤掉手填地名和位置', 'Remove manual name and location'],
      [place({ ...HILL, name: 'Pier' }), false, '清除地名和位置', 'Clear name and location'],
    ] as const) {
      const before = fillRestore(['a'], current, manual)
      assert.equal(restoreButton(before, true, false).label, zh)
      assert.equal(restoreButton(before, true, true).label, en)
      assert.equal(restoreFailure(before, true), 'Could not ' + en.toLowerCase())
      assert.equal(restoreFailure(before, false), zh + '失败')
      assert.doesNotMatch(JSON.stringify(restoreButton(before, true, true)), /\p{Script=Han}/u)
      assert.match(restoreButton(before, true, false).warning, /将放弃未保存的修改/)
    }
  })

  it('同一张无自带位置照片，只有名字时回到未标地点，填过位置时先说明会失去位置', () => {
    add('a')
    for (const current of [place({ name: '月灯桥' }), place({ ...HILL, name: '月灯桥' })]) {
      fillPlaces([{ photoIds: ['a'], place: current }])
      const before = fillRestore(['a'], current)
      const action = restoreButton(before, false, false)
      assert.equal(action.label, current.lat == null ? '撤掉手填地名' : '清除地名和位置')
      assert.equal(action.warning, current.lat == null ? '' : '将失去位置')
      const reset = fillPlaces([{ photoIds: ['a'], place: null }])
      assert.equal(restoreResult(before, reset.updated, false), current.lat == null ? '已撤掉手填地名，照片未标地点' : '已无位置和地名')
      restoreFills(reset.previous)
      assert.equal(name('a'), '月灯桥')
    }
  })
})

it('摘要与逐批读取的未标地点照片能还原原分组', async () => {
  const { unplacedSummary, unplacedPage, unplacedLayout } = await import('../src/services/placeSuggest')
  add('ref', { gps: LAKE })
  for (let i = 0; i < 125; i++) add('p' + i)
  const old = listUnplaced()
  const { groups, version } = unplacedSummary(['p99'])
  assert.equal(groups[0].photos.some(p => p.id === 'p99'), true)
  assert.deepEqual(groups.map(g => {
    const { layout, suggestions } = unplacedLayout(version, g.id)!
    const photos = []
    for (let i = 0; i < g.photoCount; i += 60) photos.push(...unplacedPage(version, g.id, i)!)
    assert.deepEqual(layout.map(p => p.id), photos.map(p => p.id))
    return { ...g, photos, suggestions }
  }), old)
})

it('足迹保留位置顺序，改名和补点只传变化', async () => {
  const { locationData } = await import('../src/services/locationData')
  const { mergeLocations } = await import('../../web/src/utils/locationData')
  const { DAY_SQL } = await import('../src/services/photoFilter')
  for (let i = 0; i < 60; i++) add('p' + i, { gps: LAKE })
  getDB().exec("UPDATE photos SET miniThumbnailUrl='/mini-thumb/p2.webp?v=01' WHERE id='p2'")
  getDB().exec("UPDATE photos SET miniThumbnailUrl='/mini-thumb/old.webp?v=02' WHERE id='p4'")
  const old = () => getDB().prepare(`SELECT rowid AS seq,id,isFinal,geoLat AS latitude,geoLng AS longitude,thumbnailUrl,miniThumbnailUrl,dateTaken,tzOffset,country,city,locationName,${DAY_SQL('photos')} AS localDay FROM photos WHERE geoLat IS NOT NULL AND geoLng IS NOT NULL`).all()
  const first = locationData('')
  const list = mergeLocations([], first)
  assert.deepEqual(list, old())
  assert.equal(locationData(first.version).rows.length, 0)
  getDB().exec("UPDATE photos SET locationName='湖' WHERE id='p3'")
  const patch = locationData(first.version)
  assert.equal(patch.rows.length, 1)
  const renamed = mergeLocations(list, patch)
  assert.deepEqual(renamed, old())
  add('new', { gps: HILL })
  const delta = locationData(patch.version)
  assert.equal(delta.rows.length, 1)
  const added = mergeLocations(renamed, delta)
  assert.deepEqual(added, old())
  getDB().exec("UPDATE photos SET latitude=NULL WHERE id='new'; DELETE FROM photos WHERE id='p1'")
  const removed = locationData(delta.version)
  assert.equal(removed.rows.length, 0)
  assert.deepEqual(mergeLocations(added, removed), old())
  getDB().exec("UPDATE photos SET manualLat=10,manualLng=20 WHERE id='new'")
  const restored = locationData(removed.version)
  assert.equal(restored.rows.length, 1)
  assert.deepEqual(mergeLocations(mergeLocations(added, removed), restored), old())

  assert.equal(list.find(p => p.id === 'p1')?.miniThumbnailUrl, null)
  assert.equal(first.rows.find(row => row[1] === 'p2')?.[12], '01')
  let version = restored.version
  let merged = mergeLocations(mergeLocations(added, removed), restored)
  for (const url of ['/mini-thumb/p2.webp?v=03', null]) {
    getDB().prepare("UPDATE photos SET miniThumbnailUrl=? WHERE id='p2'").run(url)
    const next = locationData(version)
    assert.equal(next.full, false)
    assert.equal(next.rows.length, 1)
    merged = mergeLocations(merged, next)
    assert.deepEqual(merged, old())
    version = next.version
  }
  for (const change of ['portfolioPick=1', 'portfolioPick=-1', 'portfolioPick=NULL,isEdited=0', 'isEdited=1', 'isEdited=0']) {
    getDB().exec(`UPDATE photos SET ${change} WHERE id='p2'`)
    const next = locationData(version)
    assert.equal(next.full, false)
    assert.equal(next.rows.length, change.startsWith('portfolioPick=NULL') ? 0 : 1)
    merged = mergeLocations(merged, next)
    assert.deepEqual(merged, old())
    version = next.version
  }
})

it('另一个连接写入后重新读取未标地点和足迹，分组相同时旧窗口仍能翻页', async () => {
  const { default: Database } = await import('better-sqlite3')
  const { unplacedSummary, unplacedPage, unplacedLayout } = await import('../src/services/placeSuggest')
  const { locationData } = await import('../src/services/locationData')
  add('a')
  add('b')
  const first = unplacedSummary([])
  const before = locationData('')
  const other = new Database(getDB().name)
  try {
    other.exec("UPDATE photos SET title='new' WHERE id='b'")
    assert.equal(unplacedSummary([]).version, first.version)
    assert.equal(unplacedPage(first.version, 'a', 0)?.length, 2)
    other.exec("UPDATE photos SET latitude=10,longitude=20 WHERE id='a'")
    assert.equal(unplacedPage(first.version, 'a', 0)?.length, 2)
    assert.equal(unplacedLayout(first.version, 'a')?.layout.length, 2)
    const next = unplacedSummary([])
    assert.notEqual(next.version, first.version)
    assert.equal(next.groups[0].id, 'b')
    assert.equal(unplacedPage(first.version, 'a', 0), undefined)
    assert.equal(unplacedLayout(first.version, 'a'), undefined)
    const delta = locationData(before.version)
    assert.equal(delta.full, true)
    assert.notEqual(delta.version, before.version)
    assert.deepEqual(delta.rows.map(r => r[1]), ['a'])
    assert.equal(locationData(delta.version).full, false)
  } finally { other.close() }
})

it('新增照片后选组和翻页复用原快照，重读列表才重新分组', async () => {
  const { unplacedSummary, unplacedPage, unplacedLayout } = await import('../src/services/placeSuggest')
  add('a')
  const { version } = unplacedSummary([])
  const first = unplacedPage(version, 'a', 0)![0]
  add('b')
  assert.equal(unplacedLayout(version, 'a')?.layout.length, 1)
  assert.strictEqual(unplacedPage(version, 'a', 0)?.[0], first)
  const next = unplacedSummary([])
  assert.notEqual(next.version, version)
  assert.equal(unplacedPage(next.version, 'a', 0)?.length, 2)
  getDB().exec("DELETE FROM photos WHERE id='a'")
  assert.equal(unplacedLayout(next.version, 'a'), undefined)
  const refreshed = unplacedSummary([])
  assert.notEqual(refreshed.version, next.version)
  assert.deepEqual(refreshed.groups.map(g => g.id), ['b'])
  assert.deepEqual(unplacedLayout(refreshed.version, 'b')?.layout.map(p => p.id), ['b'])
})

it('填地点、撤销和常用地点增删改与完整整理一致，手填名遮住的照片只改归属', () => {
  const db = getDB()
  add('lake', { gps: LAKE })
  add('hill', { gps: HILL })
  add('manual', { gps: HILL })
  add('empty')
  settle()
  const read = () => ({
    photos: db.prepare('SELECT * FROM photos ORDER BY rowid').all() as ReturnType<typeof row>[],
    groups: db.prepare('SELECT * FROM place_groups ORDER BY id').all(),
  })
  const verify = () => {
    const actual = read()
    db.exec('SAVEPOINT full')
    assignPlaceGroups()
    resolvePhotos()
    assert.deepEqual(actual, read())
    db.exec('ROLLBACK TO full; RELEASE full')
  }
  const fill = fillPlaces([{ photoIds: ['manual', 'empty'], place: place({ ...LAKE, name: '手填' }) }])
  verify()
  db.exec(`CREATE TEMP TABLE name_writes(id TEXT);
    CREATE TEMP TRIGGER changed_name AFTER UPDATE OF locationName ON photos BEGIN INSERT INTO name_writes VALUES(NEW.id); END`)
  const check = (run: () => ReturnType<typeof createFavorite>) => {
    const before = read().photos
    db.exec('DELETE FROM name_writes')
    const result = run()
    const changed = read().photos.filter((p, i) => p.locationName !== before[i].locationName || p.placeOriginalName !== before[i].placeOriginalName)
    assert.deepEqual(result.updated.map(p => p.id), changed.map(p => p.id))
    assert.deepEqual(db.prepare('SELECT id FROM name_writes ORDER BY id').pluck().all(), changed.map(p => p.id).sort())
    verify()
    return result.favorite?.id
  }
  try {
    const first = check(() => createFavorite({ ...LAKE, name: '公园' }))!
    assert.equal(row('manual').favoritePlaceId, first)
    assert.equal(name('manual'), '手填')
    const second = check(() => createFavorite({ ...north(LAKE, 20), name: '桥' }))!
    check(() => updateFavorite(first, { excludedNames: ['湖边'], name: '湖畔' }))
    check(() => updateFavorite(first, { ...HILL }))
    check(() => deleteFavorite(second))
    check(() => deleteFavorite(first))
  } finally {
    db.exec('DROP TRIGGER changed_name; DROP TABLE name_writes')
  }
  restoreFills(fill.previous)
  verify()
})

it('单张照片的地点建议通过拍摄日期索引定位当天', t => {
  add('day-index', { at: at('12:00:00') })
  const db = getDB()
  const prepare = t.mock.method(db, 'prepare')
  suggestPlaces('day-index')
  const sql = prepare.mock.calls.map(c => String(c.arguments[0])).find(q => q.includes('p.latitude IS NOT NULL'))
  prepare.mock.restore()
  assert.ok(sql)
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...Array(sql.split('?').length - 1).fill('2026-05-01'))
  assert.match(JSON.stringify(plan), /SEARCH p USING INDEX idx_photos_dateTaken/)
})
