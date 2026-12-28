import assert from 'node:assert/strict'
import test from 'node:test'
import { bubbleGroup, createBubblePreview, sharedPlace, type Bubble } from '../../web/src/utils/mapBubblePreview'
import { mapPhotoList, reconcileSelection } from '../../web/src/utils/mapPhotoList'
import { patchPhotos } from '../../web/src/utils/photoSync'
import type { PhotoMarker } from '../../web/src/utils/clustering'
import type { MarkerItem } from '../../web/src/utils/mapMarkerPool'

// 只替换 Mapbox 的按钮边界，不需要 WebGL、密钥、定位或照片库。
function fixture() {
  let visible: Bubble | null = null
  let focused = 0
  const zoomed: number[] = []
  const control = createBubblePreview({
    enabled: () => true,
    display: value => { visible = value },
    focusCard: () => { focused++ },
    cardBox: () => ({ left: -146, right: 146, top: -258, bottom: -40 }),
    zoom: item => {
      if (!item.isCluster || item.photos.every(p => p.longitude === item.marker.longitude)) return false
      zoomed.push(item.count)
      return true
    },
  })
  function marker(count: number, same = false) {
    const photos = Array.from({ length: count }, (_, i) => ({
      id: 'sample-' + i, latitude: 0, longitude: same ? 0 : i % 2,
    }))
    const item: MarkerItem = {
      key: String(count), lngLat: [0, 0], marker: photos[0], photos,
      count, isCluster: count > 1, level: 0,
    }
    const button = Object.assign(new EventTarget(), { setAttribute() {}, matches: () => true })
    const release = control.bind(button as unknown as HTMLButtonElement, () => item)
    function send(type: string, props = {}) {
      button.dispatchEvent(Object.assign(new Event(type), {
        pointerType: 'mouse', isPrimary: true, detail: 1, clientX: 0, clientY: 0, ...props,
      }))
    }
    function tap() {
      send('pointerdown', { pointerType: 'touch' })
      send('pointerup', { pointerType: 'touch' })
      send('click')
    }
    return { item, send, release, tap }
  }
  return { marker, control, zoomed, count: () => visible?.item.count, focused: () => focused }
}

test('鼠标进入立即显示，横移到相邻气泡立即换组，离开后收起', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { marker, count } = fixture()
  const a = marker(128), b = marker(5), single = marker(1)
  a.send('pointerenter')
  assert.equal(count(), 128)
  a.send('pointermove', { clientX: 20 })
  a.send('pointerleave', { clientX: 30 })
  b.send('pointerenter', { clientX: 30 })
  assert.equal(count(), 5)
  b.send('pointerleave', { clientX: 60 })
  single.send('pointerenter', { clientX: 60 })
  assert.equal(count(), 1)
  single.send('pointerleave', { clientX: 90 })
  t.mock.timers.tick(319)
  assert.equal(count(), 1)
  t.mock.timers.tick(1)
  assert.equal(count(), undefined)
})

test('朝浮框走时擦过相邻气泡保留原组，停下或转向才换，进过浮框后不再按旧方向判断', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { marker, control, count } = fixture()
  const a = marker(128), b = marker(5)
  function graze() {
    control.close()
    a.send('pointerenter')
    a.send('pointermove', { clientX: 10, clientY: -10 })
    a.send('pointerleave', { clientX: 20, clientY: -20 })
    b.send('pointerenter', { clientX: 20, clientY: -20 })
    assert.equal(count(), 128)
  }
  graze()
  for (let i = 1; i <= 3; i++) {
    t.mock.timers.tick(60)
    b.send('pointermove', { clientX: 20 + i * 4, clientY: -20 - i * 4 })
  }
  b.send('pointerleave', { clientX: 34, clientY: -36 })
  t.mock.timers.tick(200) // 停在空隙里
  control.enterCard()
  t.mock.timers.tick(500)
  assert.equal(count(), 128)
  control.leave()
  b.send('pointerenter', { clientX: 34, clientY: -36 })
  assert.equal(count(), 5)

  graze()
  t.mock.timers.tick(80)
  assert.equal(count(), 5)

  graze()
  b.send('pointermove', { clientX: 21, clientY: -20 }) // 手抖
  assert.equal(count(), 128)
  b.send('pointermove', { clientX: 26, clientY: -18, buttons: 1 }) // 按住拖动
  assert.equal(count(), 128)
  b.send('pointermove', { clientX: 26, clientY: -18 })
  assert.equal(count(), 5)

  graze()
  b.release()
  t.mock.timers.tick(500)
  assert.equal(count(), undefined)
})

test('触屏先预览，换组重新计次，同组第二次才放大；单张与同点多张留在框内', () => {
  const { marker, count, zoomed, control } = fixture()
  const a = marker(128), b = marker(5)
  a.tap()
  a.send('click') // 兼容鼠标事件，期间没有第二次按下
  assert.equal(count(), 128)
  b.tap()
  assert.equal(count(), 5)
  assert.deepEqual(zoomed, [])
  b.tap()
  assert.deepEqual(zoomed, [5])
  assert.equal(count(), undefined)
  for (const n of [1, 5]) {
    const fixed = marker(n, true)
    fixed.tap()
    fixed.tap()
    assert.equal(count(), n)
    control.close()
    assert.equal(count(), undefined)
  }
  assert.deepEqual(zoomed, [5])
})

test('拖动、取消、快速双击不多放大；键盘聚焦预览，Tab 进框、Esc 退出', () => {
  const { marker, count, zoomed, focused } = fixture()
  const a = marker(128)
  for (const type of ['pointermove', 'pointercancel']) {
    a.send('pointerdown')
    a.send(type, { clientX: 25 })
    a.send('pointerup')
    a.send('click')
  }
  assert.deepEqual(zoomed, [])
  a.send('pointerdown')
  a.send('pointerup')
  a.send('click')
  a.send('click', { detail: 2 })
  assert.deepEqual(zoomed, [128])
  a.send('focus')
  assert.equal(count(), 128)
  a.send('keydown', { key: 'Tab' })
  assert.equal(focused(), 1)
  a.send('keydown', { key: 'Escape' })
  assert.equal(count(), undefined)
})

test('预览与查看器按同一组编号逐张对应，响应乱序仍能定位，成员失效不打开残组', async () => {
  const { marker } = fixture()
  for (const n of [1, 5, 128]) {
    const { photos } = marker(n).item
    const list = await mapPhotoList(photos.map(p => p.id), async () => photos.slice().reverse())
    const result = reconcileSelection(list, photos, [])
    assert.deepEqual(result, photos)
    assert.throws(() => reconcileSelection(list, photos.slice(1), []))
  }
})

test('群组卡片：成片占大图，其次取自不同光点，最多四张，总数为整组', () => {
  const at = (id: string, longitude: number, isFinal = 0): PhotoMarker => ({ id, latitude: 0, longitude, isFinal })
  const near = Array.from({ length: 6 }, (_, i) => at('a' + i, 0))
  const photos = [...near, at('b', 1), at('c', 2, 1)]
  const group = bubbleGroup(photos)
  assert.equal(group.count, 8)
  assert.deepEqual(group.thumbs.map(p => p.id), ['c', 'a0', 'b', 'a1'])
  // 预览开着时多了照片，已显示的四格不换图
  assert.deepEqual(bubbleGroup([...photos, at('d', 3)], group.thumbs).thumbs, group.thumbs)
  assert.equal(bubbleGroup(near.slice(0, 2)).thumbs.length, 2)
})

test('群组地点取全组相同的最小一级，跨地时不写成其中一处', () => {
  const place = (...rows: [string | null, string | null, string | null][]) => bubbleGroup(rows.map(
    ([country, city, locationName], i) => ({ id: String(i), latitude: 0, longitude: i, country, city, locationName }),
  )).name
  assert.equal(place(['某国', '甲市', '甲地'], ['某国', '甲市', '甲地']), '甲地')
  assert.equal(place(['某国', '甲市', '甲地'], ['某国', '甲市', '乙地'], ['某国', '甲市', null]), '甲市')
  assert.equal(place(['某国', '甲市', '同名'], ['某国', '乙市', '同名']), '某国')
  assert.equal(place(['日本', '新宿区', '甲地'], ['日本', '涩谷区', '乙地']), '东京')
  assert.equal(place(['某国', '甲市', '甲地'], ['别国', '乙市', '乙地'], ['别国', '乙市', '乙地']), '别国 · 某国')
  // 有一张查不到地点，不能把另一张的地点当成整组的
  assert.equal(place(['某国', '甲市', '甲地'], [null, null, null]), '')
  assert.equal(place([null, null, null], [null, null, null]), '')
})

test('单张只取一个地名：地点名、城市、国家依次往上，改名后取新值，都没有时为空', () => {
  const photo: PhotoMarker = {
    id: 'a', latitude: 0, longitude: 0, title: 'SAMPLE_1', localDay: '2020-01-01',
    country: '某国', city: null, locationName: '甲地',
  }
  assert.equal(sharedPlace([photo]), '甲地')
  assert.equal(patchPhotos([photo], [{ id: 'a', locationName: '新名' }]), true)
  assert.equal(sharedPlace([photo]), '新名')
  assert.equal(sharedPlace([{ ...photo, city: '甲市', locationName: ' ' }]), '甲市')
  assert.equal(sharedPlace([{ ...photo, locationName: null }]), '某国')
  assert.equal(sharedPlace([{ ...photo, country: null, locationName: null }]), '')
})
