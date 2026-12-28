import assert from 'node:assert/strict'
import test from 'node:test'
import { createBubblePreview, type Bubble } from '../../web/src/utils/mapBubblePreview'
import { mapPhotoList, reconcileSelection } from '../../web/src/utils/mapPhotoList'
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

test('跨过间隙、擦过相邻气泡再进框时保留原组，回收后旧计时器不能弹框', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { marker, control, count } = fixture()
  const a = marker(128), b = marker(5)
  a.send('pointerenter')
  t.mock.timers.tick(300)
  assert.equal(count(), 128)
  a.send('pointerleave')
  t.mock.timers.tick(180)
  b.send('pointerenter')
  t.mock.timers.tick(135)
  b.send('pointerleave')
  control.hold()
  t.mock.timers.tick(500)
  assert.equal(count(), 128)
  control.leave()
  t.mock.timers.tick(350)
  assert.equal(count(), undefined)
  b.send('pointerenter')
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
