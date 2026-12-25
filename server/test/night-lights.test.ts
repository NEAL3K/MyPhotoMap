import { mapPhotoList } from '../../web/src/utils/mapPhotoList'
import test from 'node:test'
import assert from 'node:assert/strict'
import { FADE_END, FADE_MID, FADE_START, LANDING_MIN_ZOOM, buildLights, buildSpots, lightCity, lightLabel, lightStrength, lightsShare } from '../../web/src/utils/nightLights'
import { basemapConfig, sanitizeLayers } from '../../web/src/utils/globeLayers'
import type { PhotoMarker } from '../../web/src/utils/clustering'

let seq = 0
const photo = (longitude: number, latitude: number, city: string | null = '甲市', extra: Partial<PhotoMarker> = {}): PhotoMarker =>
  ({ id: `p${++seq}`, longitude, latitude, city, country: '某国', ...extra })
const times = (n: number, make: () => PhotoMarker) => Array.from({ length: n }, make)

test('同城近处合成一盏，灯落在照片最密处，张数一张不少', () => {
  const lights = buildLights([...times(8, () => photo(10, 20)), photo(10.2, 20)])
  assert.equal(lights.length, 1)
  assert.equal(lights[0].count, 9)
  assert.deepEqual(lights[0].lngLat.map((v) => Number(v.toFixed(6))), [10, 20])
})

test('同城相距很远的照片拆成几盏，沿路连成一串', () => {
  const list = [0, 1, 2, 3].map((i) => photo(10 + i, 20))
  const lights = buildLights(list)
  assert.equal(lights.length, 4)
  assert.ok(lights.every((l) => l.name === '甲市'))
})

test('不同城市、同名但不同国家的城市各一盏', () => {
  const lights = buildLights([photo(10, 20), photo(10.1, 20, '乙市'), photo(10, 20, '甲市', { country: '别国' })])
  assert.equal(lights.length, 3)
})

test('日本的区归到所在的市，东京 23 区归到东京，其他国家的区不动', () => {
  assert.equal(lightCity({ city: '大阪市中央区', country: '日本' }), '大阪市')
  assert.equal(lightCity({ city: '新宿区', country: '日本' }), '东京')
  assert.equal(lightCity({ city: '日光市', country: '日本' }), '日光市')
  assert.equal(lightCity({ city: '某区', country: '某国' }), '某区')
  assert.equal(lightCity({ city: null, country: null }), '')
})

test('悬停文字：有地名显示地名和张数；没有城市名时用共同的地点名，否则只显示张数', () => {
  const label = (list: PhotoMarker[]) => lightLabel(buildLights(list)[0])
  assert.equal(label([photo(1, 1)]), '甲市 · 1 张')
  assert.equal(label(times(2, () => photo(1, 1, null, { locationName: '某山' }))), '某山 · 2 张')
  assert.equal(label([photo(1, 1, null, { locationName: '某山' }), photo(1, 1, null)]), '2 张')
})

test('强度随张数增加并压住差距，1 张为 0，不超过 1', () => {
  assert.equal(lightStrength(1), 0)
  assert.ok(lightStrength(10) > 0.25 && lightStrength(10) < lightStrength(100))
  assert.equal(lightStrength(100000), 1)
})

test('城市灯与位置光点按缩放交接，低动效直接切换，点灯落点已全是位置光点', () => {
  assert.equal(lightsShare(FADE_START, false), 1)
  assert.equal(lightsShare(FADE_MID, false), 0.5)
  assert.equal(lightsShare(FADE_END, false), 0)
  assert.equal(lightsShare(FADE_MID - 0.01, true), 1)
  assert.equal(lightsShare(FADE_MID, true), 0)
  assert.equal(lightsShare(LANDING_MIN_ZOOM, false), 0)
})

test('夜景不随日夜外观变亮；选择能存取，不认识的底图退回标准', () => {
  assert.equal(basemapConfig('night', 'day').lightPreset, 'night')
  assert.deepEqual(basemapConfig('standard', 'day'), { lightPreset: 'day' })
  assert.deepEqual(basemapConfig('satellite', 'night'), { lightPreset: 'night' })
  assert.equal(sanitizeLayers({ basemap: 'night' }).basemap, 'night')
  assert.equal(sanitizeLayers({ basemap: 'other' }).basemap, 'standard')
})

test('位置光点跨格合并 5 米内的照片，顺序固定，封面按真实拍摄时间选取', () => {
  const a = photo(0, 0, null, { dateTaken: '2020-01-01T10:00:00', tzOffset: '+00:00' })
  const b = photo(-0.00002, 0, null, { dateTaken: '2020-01-01T11:00:00', tzOffset: '+02:00', locationName: '甲地' })
  const c = photo(0.001, 0, null)
  const spots = buildSpots([a, b, c])
  assert.deepEqual(spots, buildSpots([c, b, a]))
  assert.equal(spots.length, 2)
  const pair = spots.find(p => p.count === 2)!
  assert.deepEqual(pair.photos, [b, a])
  assert.equal(lightLabel(pair), '甲地 · 2 张')
  assert.equal(lightLabel(spots.find(p => p.count === 1)!), '1 张')
})

test('几百张照片分批取回，恢复指定顺序，缺图时拒绝打开', async () => {
  const ids = Array.from({ length: 600 }, (_, i) => String(i).padStart(36, '0'))
  let requests = 0
  const photos = await mapPhotoList(ids, async query => {
    requests++
    assert.ok(query.length <= 3501)
    return query.split(',').reverse().map(id => ({ id }))
  })
  assert.ok(requests > 1)
  assert.deepEqual(photos.map(p => p.id), ids)
  await assert.rejects(mapPhotoList(['a', 'b'], async () => [{ id: 'a' }]))
})
