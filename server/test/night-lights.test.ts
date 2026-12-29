import { createRingReveal, createSpotFocus, spotLit, indexSpots, ringGroup, ringCardPosition, ringMotion, ringPresentation, chronological, RING_RADIUS, type Hit } from '../../web/src/utils/nightRing'
import { mapPhotoList, reconcileSelection } from '../../web/src/utils/mapPhotoList'
import { distanceMeters } from '../../web/src/utils/photoPoint'
import test from 'node:test'
import assert from 'node:assert/strict'
import { FADE_END, FADE_MID, FADE_START, LANDING_MIN_ZOOM, buildLights, buildSpots, lightDestination, lightCity, lightLabel, lightStrength, lightsShare } from '../../web/src/utils/nightLights'
import { basemapConfig, sanitizeLayers } from '../../web/src/utils/globeLayers'
import { bubbleMarker, photosToMarkers, type PhotoMarker } from '../../web/src/utils/clustering'

let seq = 0
const photo = (longitude: number, latitude: number, city: string | null = '甲市', extra: Partial<PhotoMarker> = {}): PhotoMarker =>
  ({ id: `p${++seq}`, longitude, latitude, city, locationName: city, country: '某国', ...extra })
const times = (n: number, make: () => PhotoMarker) => Array.from({ length: n }, make)

test('同城近处合成一盏，灯落在照片最密处，张数一张不少', () => {
  const lights = buildLights([...times(8, () => photo(10, 20)), photo(10.2, 20)])
  assert.equal(lights.length, 1)
  assert.equal(lights[0].count, 9)
  assert.deepEqual(lights[0].lngLat.map((v) => Number(v.toFixed(6))), [10, 20])
})

test('夜景按公里分灯，与地点纠偏的米数一致，对跖点也有有限距离', () => {
  for (const lng of [0.35, 0.37, 180]) {
    const meters = distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng })
    assert.ok(Number.isFinite(meters))
    assert.equal(buildLights([photo(0, 0), photo(lng, 0)]).length, meters <= 40000 ? 1 : 2)
  }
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

const hit = (x: number, y: number, ...photos: PhotoMarker[]): Hit => ({
  x, y, spot: true, light: { name: '', lngLat: [0, 0], photos, count: photos.length },
})

test('光圈按屏幕上的圆形选取，跨格包含边缘，排除方框角落和圈外光点', () => {
  const r = RING_RADIUS
  const center = hit(1, 1)
  const edge = hit(1 + r, 1)
  const select = indexSpots([center, edge, hit(1 + r, 1 + r), hit(1 - r - 0.1, 1)])
  assert.deepEqual(select({ x: 1, y: 1 }), [center, edge])
  assert.equal(ringGroup(select({ x: 500, y: 500 })).count, 0)
})

test('圈内按编号去重，以照片最多的地名为准，查看器按时间跨光点排序', () => {
  const a = photo(0, 0, '乙市', { dateTaken: '2020-02-02' })
  const b = photo(0, 0, '甲市', { dateTaken: '2020-02-01' })
  const c = photo(0, 0, '乙市')
  const g = ringGroup([hit(1, 1, b), hit(2, 2, a, c, { ...b })])
  assert.equal(g.name, '乙市')
  assert.equal(g.count, 3)
  assert.equal(g.thumbs.length, 3)
  assert.deepEqual(chronological(g.photos), [b, a, c])
})

test('四张以上保留仍在圈内的缩略图和格位，退到三张时填满三格', () => {
  const ps = times(5, () => photo(0, 0, null))
  const first = ringGroup([hit(1, 1, ...ps.slice(0, 4))])
  const next = ringGroup([hit(2, 2, ...ps.slice(1).reverse())], first.thumbs)
  assert.deepEqual(next.thumbs, [ps[4], ps[1], ps[2], ps[3]])
  const last = ringGroup([hit(2, 2, ...ps.slice(1, 4))], next.thumbs)
  assert.deepEqual(last.thumbs, [ps[3], ps[1], ps[2]])
  assert.equal(last.name, '')
})

test('成片进入时占大图并替换普通照片，查看器照片和顺序不变', () => {
  const ps = times(4, () => photo(0, 0, null, { isFinal: 0 }))
  const finals = times(5, () => photo(0, 0, null, { isFinal: 1 }))
  const a = ringGroup([hit(0, 0, ...ps)])
  const b = ringGroup([hit(0, 0, ...ps, finals[0])], a.thumbs)
  assert.deepEqual(b.thumbs, [finals[0], ...ps.slice(1)])
  assert.deepEqual(b.photos, [...ps, finals[0]])
  const c = ringGroup([hit(0, 0, ...ps, ...finals)], b.thumbs)
  assert.deepEqual(c.thumbs, finals.slice(0, 4))
  assert.equal(c.count, 9)
  assert.deepEqual(chronological(c.photos), chronological([...ps, ...finals]))
  const d = ringGroup([hit(0, 0, ps[0], finals[0])], c.thumbs)
  assert.deepEqual(d.thumbs, [finals[0], ps[0]])
})

test('光圈卡片避开顶栏、窗口四边和光圈，可在矮窗中侧放或缩小', () => {
  for (const [w, h] of [[1280, 760], [900, 460], [390, 700], [320, 360]]) {
    for (const x of [0, w / 2, w]) for (const y of [76, (76 + h) / 2, h]) {
      const box = ringCardPosition({ x, y }, w, h, 76)
      const right = box.x + box.width * box.scale, bottom = box.y + box.height * box.scale
      assert.ok(box.x >= 0 && box.y >= 76 && right <= w && bottom <= h)
      assert.ok(right <= x - RING_RADIUS || box.x >= x + RING_RADIUS ||
        bottom <= y - RING_RADIUS || box.y >= y + RING_RADIUS)
    }
  }
})

test('按下不收卡片，平移、旋转和惯性滑动保留光圈，到 moveend 后恢复卡片', () => {
  assert.deepEqual(ringPresentation('idle', true), { showRing: true, showCard: true, canClick: true })
  const drag = ringMotion('idle', 'mousemove', false, false)
  assert.equal(drag, 'drag')
  assert.deepEqual(ringPresentation(drag, true), { showRing: true, showCard: false, canClick: false })
  assert.deepEqual(ringPresentation(drag, false), { showRing: false, showCard: false, canClick: false })
  assert.equal(ringMotion(drag, 'mouseup', false, false), 'drag')
  assert.deepEqual(ringPresentation('idle', true, true), { showRing: true, showCard: true, canClick: false })
  const wheel = ringMotion('idle', 'wheel', false, true)
  assert.equal(wheel, 'idle')
  assert.equal(ringMotion(wheel, 'mousemove', false, true), 'drag')
})

test('自动飞行和触屏拖动仍隐藏光圈，地图平移后按新位置选点', () => {
  for (const mode of [ringMotion('idle', undefined, false, false), ringMotion('idle', 'touchmove', true, false)]) {
    assert.deepEqual(ringPresentation(mode, true), { showRing: false, showCard: false, canClick: false })
  }
  const p = photo(0, 0)
  const at = { x: 90, y: 90 }
  assert.equal(indexSpots([hit(90, 90, p)])(at).length, 1)
  assert.equal(indexSpots([hit(150, 90, p)])(at).length, 0)
})

test('点灯取景失败、缺中心或范围过大时回到灯心，正常取景保留中心和缩放', () => {
  const center: [number, number] = [2, 3]
  const fallback: [number, number] = [4, 5]
  for (const fit of [undefined, null, { zoom: 12 }, { center }, { center, zoom: NaN }, { center, zoom: 6 }]) {
    assert.deepEqual(lightDestination(fit, fallback), { center: fallback, zoom: LANDING_MIN_ZOOM })
  }
  const fit = { center, zoom: 12 }
  assert.deepEqual(lightDestination(fit, fallback), fit)
})

test('标准和卫星的气泡不展示夜景新增的城市，夜景仍按城市分灯', () => {
  const [marker] = photosToMarkers([photo(10, 20, '甲市', { locationName: '甲地', thumbnailUrl: '/demo.jpg' })])
  const bubble = bubbleMarker(marker)
  assert.equal(bubble.city, undefined)
  assert.equal(bubbleMarker({ ...marker, isFinal: 1, locationName: '新地点' }, bubble), bubble)
  assert.notEqual(bubbleMarker({ ...marker, thumbnailUrl: '/changed.jpg' }, bubble), bubble)
  assert.equal(bubble.thumbnailUrl, marker.thumbnailUrl)
  assert.equal(buildLights([marker])[0].name, '甲市')
})

test('城市为空时改地点名，光圈和灯名一起更新，已有城市时保留城市灯名', async () => {
  const { patchPhotos } = await import('../../web/src/utils/photoSync')
  const markers = [photo(10, 20, null, { locationName: '原名' })]
  const patch = [{ id: markers[0].id, locationName: '新名' }]
  assert.equal(patchPhotos(markers, patch), true)
  assert.equal(buildLights(markers)[0].name, '新名')
  assert.equal(ringGroup([hit(0, 0, ...markers)]).name, '新名')
  assert.equal(patchPhotos(markers, patch), false)
  markers[0].city = '甲市'
  assert.equal(buildLights(markers)[0].name, '甲市')
})

test('位置光点和光圈只认最终地名，城市灯仍按城市分组', () => {
  const p = photo(1, 2, '甲市', { locationName: null })
  assert.equal(buildSpots([p])[0].name, '')
  assert.equal(ringGroup([hit(0, 0, p)]).name, '')
  assert.equal(buildLights([p])[0].name, '甲市')
})

test('看图读取中按编号合并圈内最新改动，忽略圈外通知，不改原顺序和输入', () => {
  const list = ['b', 'a'].map(id => ({ id, isFinal: 0, locationName: '旧名' }))
  const result = reconcileSelection(list, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], [
    { id: 'c', isFinal: 1 }, { id: 'a', isFinal: 1 }, { id: 'b', locationName: '新名' },
    { id: 'a', isFinal: 0 }, { id: 'b', isFinal: 1 },
  ])
  assert.deepEqual(result, [{ id: 'b', isFinal: 1, locationName: '新名' }, list[1]])
  assert.equal(list[0].locationName, '旧名')
})

test('读取中圈内照片移出，即使有同样数量的新照片也不打开错位列表', () => {
  const list = [{ id: 'a' }, { id: 'b' }]
  assert.throws(() => reconcileSelection(list, [{ id: 'b' }, { id: 'c' }], []))
  assert.throws(() => reconcileSelection(list, [], []))
})

function ringAnimation() {
  const queue = new Map<number, FrameRequestCallback>()
  let id = 0, scale = 1
  const reveal = createRingReveal(value => { scale = value }, {
    performance: { now: () => 0 } as Performance,
    requestAnimationFrame(fn) { queue.set(++id, fn); return id },
    cancelAnimationFrame(key) { queue.delete(key) },
  })
  function step(ms: number) {
    const callbacks = [...queue.values()]
    queue.clear()
    for (const fn of callbacks) fn(ms)
    return scale
  }
  return { reveal, step, queue }
}

test('普通移动停下不展开，鼠标点灯自然落地只展开一次，280 毫秒后不再请求帧', () => {
  const { reveal, step, queue } = ringAnimation()
  reveal.land()
  assert.equal(queue.size, 0)
  reveal.arm()
  assert.equal(queue.size, 0)
  reveal.land()
  assert.equal(step(0), 0)
  assert.equal(step(140), 0.875)
  reveal.land()
  assert.ok(step(200) > 0.875)
  assert.equal(step(280), 1)
  assert.equal(queue.size, 0)
  reveal.land()
  assert.equal(queue.size, 0)
})

test('打断飞行不展开，展开中取消立即恢复完整光圈且不残留动画帧', () => {
  const { reveal, step, queue } = ringAnimation()
  reveal.arm()
  reveal.cancel()
  reveal.land()
  assert.equal(step(50), 1)
  reveal.arm()
  reveal.land()
  assert.ok(step(50) < 1)
  reveal.cancel()
  assert.equal(queue.size, 0)
  assert.equal(step(60), 1)
  reveal.land()
  assert.equal(queue.size, 0)
})

test('展开只改变亮点可见性，触及边缘才点亮，圆心移动和点击始终按完整半径选片', () => {
  const center = { x: 0, y: 0 }
  const a = hit(24, 0, photo(0, 0))
  const b = hit(0, 48, photo(0, 0))
  const selected = indexSpots([a, b])(center)
  assert.equal(spotLit(center, a, 0.49), false)
  assert.equal(spotLit(center, a, 0.5), true)
  assert.equal(spotLit(center, b, 0.5), false)
  assert.equal(spotLit({ x: 0, y: 24 }, b, 0.5), true)
  assert.deepEqual(ringGroup(selected).photos, [...a.light.photos, ...b.light.photos])
})

test('浏览器暂停帧回调时仍按时显示完整光圈，取消旧动画不会提前结束下一次', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { reveal, step, queue } = ringAnimation()
  reveal.arm()
  reveal.land()
  t.mock.timers.tick(100)
  reveal.cancel()
  reveal.arm()
  reveal.land()
  t.mock.timers.tick(180)
  assert.ok(step(180) < 1)
  t.mock.timers.tick(100)
  assert.equal(queue.size, 0)
  assert.equal(step(200), 1)
})

test('键盘从位置光点打开大图，退出后回到原光点，光点已移除时回到地图，鼠标打开时不动焦点', () => {
  const focused: string[] = []
  const element = (name: string) => ({ isConnected: true, focus: () => { focused.push(name) } })
  const a = element('a'), b = element('b')
  let free = true
  let canvas: ReturnType<typeof element> | undefined = element('map')
  const control = createSpotFocus(() => free, () => canvas as unknown as HTMLElement | undefined)
  const view = (spot?: typeof a, during = () => {}) => {
    focused.length = 0
    control.opened(spot as unknown as HTMLElement)
    during()
    control.closed()
    control.closed() // 只还原一次
    return [...focused]
  }
  assert.deepEqual(view(a), ['a'])
  assert.deepEqual(view(), [])
  // 大图没有正常退出又从别处打开时，不回到上一次的光点
  control.opened(a as unknown as HTMLElement)
  assert.deepEqual(view(), [])
  control.opened(a as unknown as HTMLElement)
  assert.deepEqual(view(b), ['b'])
  // 焦点已在别的控件或对话框里
  free = false
  assert.deepEqual(view(a), [])
  a.isConnected = false
  assert.deepEqual(view(a), [])
  free = true
  // 看图时光点被移除，回到地图。鼠标打开的不回地图，看图时已离开夜景或地图不可用也不动
  assert.deepEqual(view(a), ['map'])
  assert.deepEqual(view(), [])
  assert.deepEqual(view(a, () => { canvas = undefined }), [])
})
