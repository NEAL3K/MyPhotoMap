import assert from 'node:assert/strict'
import test from 'node:test'
import { distanceMeters as serverDistance } from '../src/utils/gcj02'
import { distanceMeters, hasOwnGps, isFilled, isUnplaced, photoPoint } from '../../web/src/utils/photoPoint'
import {
  type PlaceChoice, choiceRows, foldChoices, pickerGroups, visibleFar, favoriteSummary, coveredNames, favoriteChoice, nameChoice, placeLabel, matchAlbumPlaces, matchFavorites, nearbyFavorites, offsetText, suggestionChoice, webChoice,
  type FavoritePlace, type PlaceSuggestion,
} from '../../web/src/utils/placesApi'

const fav = (id: number, name: string, lat: number, lng: number, originalNames: string[] = []): FavoritePlace => ({ id, name, lat, lng, radius: 200, photoCount: 1, coverThumbnailUrl: null, excludedNames: [], originalNames })
const group = (id: number, name: string | null, city: string | null, extra = {}) => ({ id, name, city, country: '中国', lat: 30, lng: 120, favoriteName: null, ...extra }) as any

test('直接输入的地名和手写过的名字共用标题，保留各自的保存方式', () => {
  const groups = pickerGroups([[{ ...nameChoice('小桥'), kind: 'hand' }], [nameChoice('小')]], true, [], new Map())
  assert.deepEqual(groups.map(g => [g.title, g.items.map(r => r.c.kind)]), [['手动命名', ['hand', 'name']]])
})

test('各组独立展开，收起后保留末尾选中项，输入时不折叠', () => {
  const groups = pickerGroups((['favorite', 'hand', 'candidate'] as const).map(kind =>
    [1, 2, 3].map(i => ({ ...nameChoice(kind + i), kind }))), true, [], new Map())
  const limits = { favorite: 1, hand: 1, candidate: 1 }
  const selected = (c: PlaceChoice) => c.name === 'hand3'
  const open = new Set<PlaceChoice['kind']>(['hand', 'candidate'])
  const rows = () => foldChoices(groups, limits, open, selected)
  assert.deepEqual(rows().map(g => g.items.length), [1, 3, 3])
  open.delete('hand')
  assert.deepEqual(rows().map(g => g.items.length), [1, 2, 3])
  assert.equal(rows()[1].items[1].c.name, 'hand3')
  assert.ok(foldChoices(groups, {}, open, selected).every(g => !g.more && g.items.length === 3))
  open.clear()
  assert.deepEqual(foldChoices(groups, { hand: 2 }, open, selected).map(g => g.more), [false, false, false])
})

test('远处景点独立展开，筛选时只列匹配项和已选景点', () => {
  const far = ['湖畔', 'North Garden', '山顶'].map(name => ({ ...nameChoice(name), kind: 'far' as const }))
  assert.deepEqual(visibleFar(far, '', false, null), [])
  assert.deepEqual(visibleFar(far, '', false, '湖畔'), [far[0]])
  assert.deepEqual(visibleFar(far, '', true, null), far)
  for (const open of [false, true]) {
    assert.deepEqual(visibleFar(far, 'garden', open, '山顶'), [far[1], far[2]])
    assert.deepEqual(visibleFar(far, 'Garden', open, 'North Garden'), [far[1]])
  }
})

test('地名按来源显示标题，合并原名和去重后不留空标题，直接输入单列', () => {
  const home = fav(1, '家', 30, 120)
  const groups = pickerGroups([
    [favoriteChoice(home)], [{ ...nameChoice('小院'), kind: 'hand' }], [],
    [{ ...nameChoice('湖城'), kind: 'candidate' }], [{ ...nameChoice('古桥'), kind: 'far' }],
    [{ ...nameChoice('湖城'), kind: 'web' }], [nameChoice('新名字')],
  ], true, [home], new Map([['家', ['小院']]]))
  assert.deepEqual(groups.map(g => [g.title, g.items.map(r => r.label)]), [
    ['常用地点', ['家（小院）']], ['附近地点', ['湖城']], ['远处景点', ['古桥']], ['手动命名', ['新名字']],
  ])
  const one = pickerGroups([[{ ...nameChoice('花园'), kind: 'suggestion' }]], false, [], new Map())
  assert.deepEqual(one.map(g => g.title), ['推荐'])
})

test('范围和移出名单变动时，封面、张数和重叠的其他圈一起更新', () => {
  const favorites = [fav(1, '湖边', 30, 120), fav(2, '公园', 30, 120)]
  const photos = ['a', 'b'].map(id => ({ id, thumbnailUrl: id, original: id, lat: 30, lng: 120, otherId: 2 }))
  const rows = (...ids: string[]) => [...favoriteSummary(favorites, photos, 1, new Set(ids)).values()]
    .map(r => [r.photoCount, r.coverThumbnailUrl])
  assert.deepEqual(rows('a', 'b'), [[2, 'a'], [0, null]])
  assert.deepEqual(rows('b'), [[1, 'b'], [1, 'a']])
  assert.deepEqual(rows(), [[0, null], [2, 'a']])
  assert.deepEqual(rows('a'), [[1, 'a'], [1, 'b']])
})

test('合并常用地点只显示本组原名，保留星标、保存值和附近其他候选', () => {
  const home = fav(1, '家', 30, 120, ['小院', '湖边', '东门'])
  const local = coveredNames(['小院', '湖边', '小院', '家', null].map(placeOriginalName => ({ locationName: '家', placeOriginalName })))
  assert.equal(placeLabel('家', ['家']), '家')
  const scoped = { ...home, originalNames: local.get('家')! }
  for (const text of ['家', '小院', '家（小院、湖边）']) assert.deepEqual(matchFavorites([scoped], text), [scoped])
  const rows = choiceRows([
    [favoriteChoice(home)],
    [{ ...nameChoice('小院'), kind: 'hand' }, nameChoice('家（小院、湖边）')],
    ['湖边', '东门'].map(name => ({ ...nameChoice(name), kind: 'candidate' as const })),
  ], [home], local)
  assert.deepEqual(rows.map(s => s.map(r => r.label)), [['家（小院、湖边）'], ['东门']])
  assert.equal(rows[0][0].fav, home)
  assert.equal(rows[0][0].c.name, '家')
  assert.equal(rows[0][0].c.kind, 'favorite')
  assert.deepEqual(choiceRows([[nameChoice('小院')]], [], local)[0].map(r => r.label), ['小院'])
})

test('推荐与照片的间隔：秒、分钟、小时', () => {
  assert.equal(offsetText(0), '1 分钟内')
  assert.equal(offsetText(59999), '后 59 秒')
  assert.equal(offsetText(25000), '后 25 秒')
  assert.equal(offsetText(-25000, true), '25 sec earlier')
  assert.equal(offsetText(0, true), 'Within 1 min')
  assert.equal(offsetText(-2000), '前 2 秒')
  assert.equal(offsetText(4 * 60_000), '后 4 分钟')
  assert.equal(offsetText(-60 * 60_000), '前 1 小时')
  assert.equal(offsetText(-(3 * 60 + 5) * 60_000), '前 3 小时 5 分钟')
  // 59 分 40 秒四舍五入到 60 分钟时进位成小时
  assert.equal(offsetText(59 * 60_000 + 40_000), '后 1 小时')
})

test('照片的位置：自带 GPS、手动填的坐标、只写名字、没有地点', () => {
  const own = { latitude: 30, longitude: 120, geoLat: 30, geoLng: 120, locationName: '湖边' }
  assert.deepEqual(photoPoint({ ...own, manualLat: 31, geoLat: 31, geoLng: 121 }), { lat: 31, lng: 121 })
  const filled = { latitude: null, longitude: null, manualLat: 31, geoLat: 31, geoLng: 121 }
  const nameOnly = { latitude: null, longitude: null, geoLat: null, geoLng: null, locationName: '湖边' }
  const none = { latitude: null, longitude: null, geoLat: null, geoLng: null, locationName: null }
  assert.deepEqual([own, filled, nameOnly, none].map(photoPoint), [{ lat: 30, lng: 120 }, { lat: 31, lng: 121 }, null, null])
  assert.deepEqual([own, filled, nameOnly, none].map(hasOwnGps), [true, false, false, false])
  assert.deepEqual([own, filled, nameOnly, none].map(isFilled), [false, true, true, false])
  assert.deepEqual([own, filled, nameOnly, none].map(isUnplaced), [false, false, false, true])
})

test('距离：界面与服务端结果相同', () => {
  const a = { lat: 30.25, lng: 120.15 }
  const b = { lat: 30.26, lng: 120.17 }
  assert.ok(Math.abs(distanceMeters(a, b) - serverDistance(a.lat, a.lng, b.lat, b.lng)) < 0.001)
})

test('附近的常用地点：由近到远，远处的不列', () => {
  const list = [fav(1, '公司', 30.004, 120), fav(2, '家', 30, 120), fav(3, '老家', 31, 120)]
  assert.deepEqual(nearbyFavorites(list, { lat: 30, lng: 120 }).map((f) => f.name), ['家', '公司'])
})

test('找常用地点：名字和原地名都能找到', () => {
  const list = [fav(1, '家', 30, 120, ['湖边小区']), fav(2, '公司', 30, 121)]
  assert.deepEqual(matchFavorites(list, '小区').map((f) => f.id), [1])
  assert.deepEqual(matchFavorites(list, ' 公司 ').map((f) => f.id), [2])
  assert.equal(matchFavorites(list, '').length, 2)
})

test('找相册里的地点：同名同城市只列一次，名字匹配的在前，常用地点不重复列', () => {
  const groups = [
    group(1, '断桥', '西湖市'), group(2, '西湖', '杭州市'), group(3, '西湖', '杭州市'), group(4, '西湖', '惠州市'),
    group(5, '西湖家', '杭州市', { favoriteName: '西湖家' }), group(6, null, '西湖市'),
  ]
  assert.deepEqual(matchAlbumPlaces(groups, '西湖').map((c) => c.groupId), [2, 4, 1])
  assert.deepEqual(matchAlbumPlaces(groups, ' '), [])
})

test('选项带坐标；网上搜到的显示城市', () => {
  const s: PlaceSuggestion = { photoId: 'a', groupId: 3, name: '断桥', country: '中国', city: '杭州市', lat: 30, lng: 120, offsetMs: -240_000 }
  assert.deepEqual([suggestionChoice(s).meta, suggestionChoice(s).lat, suggestionChoice(s).groupId], ['前 4 分钟', 30, 3])
  assert.equal(webChoice({ name: '铁塔', lat: 48, lng: 2, city: '巴黎', country: '法国', provider: 'google' }).meta, '巴黎')
})

test('地图点选取已渲染的本地化名称和点坐标', async () => {
  const { renderedPoi } = await import('../../web/src/components/gallery/place/mapPick')
  const geometry = { type: 'Point', coordinates: [120, 30] }
  const features = [{ geometry, properties: { name: 'Cafe', name_zh: '咖啡馆', name_en: 'Coffee' } }]
  assert.deepEqual(renderedPoi(features, 'zh'), { name: '咖啡馆', lat: 30, lng: 120 })
  assert.equal(renderedPoi(features, 'en')?.name, 'Coffee')
  assert.equal(renderedPoi([{ geometry, properties: { name: 'Cafe' } }], 'zh')?.name, 'Cafe')
  assert.equal(renderedPoi([{ ...features[0], geometry: { type: 'LineString' } }], 'zh'), null)
})

test('点右栏只预览，点地图预览点或同时段拍摄光点才移动并默认保存坐标', async () => {
  const { useMapPick } = await import('../../web/src/components/gallery/place/useMapPick')
  const names: (string | null)[] = []
  const state = useMapPick(c => names.push(c.name), () => {})
  for (const kind of ['candidate', 'reference'] as const) {
    state.move(null)
    const point = { lat: 35, lng: 139 }
    const choice = { ...nameChoice('小桥'), kind, ...point }
    if (kind === 'reference') assert.equal(pickerGroups([[choice]], true, [], new Map())[0].title, '同时段拍摄')
    state.previewChoice(choice)
    assert.equal(state.preview.value, choice)
    assert.equal(state.moved.value, null)
    state.nameOnlyMode.value = true
    state.onPoi(point, '小桥')
    assert.deepEqual(state.moved.value, point)
    assert.equal(state.nameOnlyMode.value, false)
    assert.equal(state.preview.value, null)
    assert.equal(names.at(-1), '小桥')
  }
})
