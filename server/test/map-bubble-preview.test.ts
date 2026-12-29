import assert from 'node:assert/strict'
import test from 'node:test'
import { bubbleGroup, createBubblePreview, sharedPlace, startPhoto, type Bubble } from '../../web/src/utils/mapBubblePreview'
import { mapPhotoList, reconcileSelection } from '../../web/src/utils/mapPhotoList'
import { chronological } from '../../web/src/utils/nightRing'
import { patchPhotos } from '../../web/src/utils/photoSync'
import type { PhotoMarker } from '../../web/src/utils/clustering'
import type { MarkerItem } from '../../web/src/utils/mapMarkerPool'

// 只替换 Mapbox 的按钮边界，不需要 WebGL、密钥、定位或照片库。
function fixture() {
  let visible: Bubble | null = null
  let focused = 0
  const zoomed: number[] = []
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  // 浮框在 A 的正上方，中间空 12 像素。A 占 -28 到 28，右上角的徽章再伸出 8 像素。
  const thumb = {}
  const card = { contains: (t: unknown) => t === card || t === thumb, getBoundingClientRect: () => box(-146, -258, 146, -40) }
  const page: { enabled: boolean; top: unknown } = { enabled: true, top: null } // top：停下时鼠标位置最上层的元素
  const control = createBubblePreview({
    enabled: () => page.enabled,
    elementAt: () => page.top as Element | null,
    display: value => { visible = value },
    focusCard: () => { focused++ },
    card: () => visible ? card as unknown as HTMLElement : undefined,
    zoom: item => {
      if (!item.isCluster || item.photos.every(p => p.longitude === item.marker.longitude)) return false
      zoomed.push(item.count)
      return true
    },
  })
  function marker(count: number, same = false, x = 0, y = 0) {
    const photos = Array.from({ length: count }, (_, i) => ({
      id: 'sample-' + i, latitude: 0, longitude: same ? 0 : i % 2,
    }))
    const item: MarkerItem = {
      key: String(count), lngLat: [0, 0], marker: photos[0], photos,
      count, isCluster: count > 1, level: 0,
    }
    const button = Object.assign(new EventTarget(), {
      setAttribute() {}, matches: () => true,
      contains: (t: unknown) => t === button,
      closest: () => button,
      getBoundingClientRect: () => box(x - 28, y - 28, x + 28, y + 28),
      children: [{ getBoundingClientRect: () => box(x + 6, y - 36, x + 36, y - 12) }],
    })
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
    return { item, send, release, tap, button }
  }
  // 按浏览器的顺序派发：离开旧元素，整页 pointerover，进入新元素，整页 pointermove
  let under: unknown
  function mouse(to: ReturnType<typeof marker> | object | null, x = 0, y = 0, buttons = 0) {
    const at = to && 'button' in to ? to : undefined
    const e = { type: 'pointermove', pointerType: 'mouse', clientX: x, clientY: y, buttons, target: at?.button ?? to, relatedTarget: to } as unknown as PointerEvent
    const old = under as ReturnType<typeof marker> | undefined
    if (to !== under) {
      control.exit(e)
      old?.send?.('pointerleave')
      under = to
      if (!to) return // 离开窗口
      control.track({ ...e, type: 'pointerover' })
      at?.send('pointerenter', { clientX: x, clientY: y, buttons })
    }
    control.track(e)
    at?.send('pointermove', { clientX: x, clientY: y, buttons })
  }
  return { page, mouse, card, thumb, marker, control, zoomed, count: () => visible?.item.count, focused: () => focused }
}

const blank = {}

test('预览与鼠标同步：移入即显示，移到空白、另一个气泡或窗口外立即收起或换组', () => {
  const { marker, mouse, count } = fixture()
  const a = marker(128), b = marker(5, false, 60), single = marker(1, true, 200)
  mouse(a)
  assert.equal(count(), 128)
  mouse(b, 40, 0)
  assert.equal(count(), 5)
  mouse(blank, 100, 0)
  assert.equal(count(), undefined)
  mouse(single, 200, 0)
  assert.equal(count(), 1)
  mouse(null)
  assert.equal(count(), undefined)
})

test('气泡、空隙、浮框之间来回都保留，也能直接跳到浮框里的小图；空隙两侧不算', () => {
  const { marker, mouse, card, thumb, count } = fixture()
  const a = marker(128)
  mouse(a)
  mouse(blank, 0, -34)
  mouse(blank, 10, -38)
  mouse(card, 10, -41)
  mouse(thumb, 20, -100)
  mouse(blank, 0, -34)
  mouse(a, 0, -20)
  mouse(thumb, 90, -200)
  assert.equal(count(), 128)
  mouse(a, 34, -34) // 徽章
  mouse(blank, 34, -38)
  assert.equal(count(), 128)
  mouse(blank, 60, -34) // 浮框下方，但不在气泡与浮框之间
  assert.equal(count(), undefined)
  mouse(a)
  mouse(card, 0, -100)
  mouse(blank, 0, -300)
  assert.equal(count(), undefined)
})

test('空隙里压着另一个气泡：去浮框不换组，出了空隙立即换，回收后不弹出', () => {
  const { marker, mouse, card, count, control } = fixture()
  const a = marker(128), b = marker(5, false, 40, -50)
  mouse(a)
  mouse(b, 20, -34)
  assert.equal(count(), 128)
  mouse(card, 20, -41)
  assert.equal(count(), 128)
  mouse(b, 20, -34)
  mouse(b, 50, -34, 1) // 按住拖动时只收起
  assert.equal(count(), undefined)
  control.close()
  mouse(a)
  mouse(b, 20, -34)
  mouse(b, 50, -34)
  assert.equal(count(), 5)
  mouse(a)
  mouse(b, 20, -34)
  b.release()
  mouse(blank, 60, -34)
  assert.equal(count(), undefined)
})

test('触屏和键盘打开的预览不随鼠标移动收起，鼠标点过的单张仍与悬停同步', () => {
  const { marker, mouse, count } = fixture()
  const a = marker(128), single = marker(1, true)
  a.tap()
  mouse(blank, 300, 300)
  mouse(null)
  assert.equal(count(), 128)
  single.send('focus')
  mouse(blank, 300, 300)
  mouse(null)
  assert.equal(count(), 1)
  mouse(single)
  single.send('pointerdown')
  single.send('pointerup')
  single.send('click')
  assert.equal(count(), 1)
  mouse(blank, 300, 300)
  assert.equal(count(), undefined)
})

test('镜头停下后按静止的鼠标补判一次：移动中不显示，停在哪个气泡上就显示哪个', () => {
  const { page, marker, mouse, control, count } = fixture()
  const a = marker(128), b = marker(5)
  page.enabled = false // 镜头移动中
  mouse(a)
  page.top = b.button
  control.settle()
  assert.equal(count(), undefined)
  page.enabled = true
  control.settle()
  assert.equal(count(), 5)
  control.settle()
  assert.equal(count(), 5)
  control.close()
  page.top = { closest: () => null } // 空白或被界面挡住
  control.settle()
  page.top = { closest: () => ({}) } // 其他按钮
  control.settle()
  page.top = null
  control.settle()
  assert.equal(count(), undefined)
})

test('拖动未松手、离开窗口、改用键盘或触屏后不补判；滚轮和松手重新给出位置', () => {
  const { page, marker, mouse, control, count } = fixture()
  const a = marker(128)
  page.top = a.button
  const settled = () => { control.settle(); const n = count(); control.close(); return n }
  const event = (props: object) => ({ clientX: 0, clientY: 0, buttons: 0, ...props }) as PointerEvent
  assert.equal(settled(), undefined) // 还没有鼠标位置
  mouse(blank, 0, 0, 1)
  assert.equal(settled(), undefined)
  control.remember(event({ type: 'pointerup', pointerType: 'mouse' }))
  assert.equal(settled(), 128)
  mouse(null)
  assert.equal(settled(), undefined)
  mouse(blank)
  control.forget() // 键盘
  control.track(event({ type: 'pointerover', pointerType: 'mouse' })) // 页面变化补发的，不算鼠标动过
  assert.equal(settled(), undefined)
  control.remember(event({ type: 'wheel' }))
  assert.equal(settled(), 128)
  control.remember(event({ type: 'pointerdown', pointerType: 'touch' }))
  assert.equal(settled(), undefined)
  // 触屏或键盘打开的预览不被补判换掉
  const b = marker(5)
  mouse(blank)
  b.tap()
  control.settle()
  assert.equal(count(), 5)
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

test('翻看按拍摄时间排列，预览序号与查看器一致；点图、续看和首张都落在排序后的位置，气泡成员不变', async () => {
  const at = (id: string, dateTaken?: string, tzOffset?: string): PhotoMarker => ({ id, latitude: 0, longitude: 0, dateTaken, tzOffset })
  const members = Object.freeze([
    at('none'),
    at('late', '2024-05-01T12:00:00.000', '+00:00'),
    at('same-b', '2024-05-01T10:00:00.000', '+00:00'),
    at('same-a', '2024-05-01T19:00:00.000', '+09:00'), // 与 same-b 是同一时刻
    at('early', '2024-05-01T13:00:00.000', '+09:00'), // 钟点更晚，换算后最早
  ]) as PhotoMarker[]
  const photos = chronological(members)
  assert.deepEqual(photos.map(p => p.id), ['early', 'same-a', 'same-b', 'late', 'none'])
  assert.deepEqual(members.map(p => p.id), ['none', 'late', 'same-b', 'same-a', 'early'])

  // 查看器收到的列表与预览编号用的是同一个顺序
  const loaded = await mapPhotoList(photos.map(p => p.id), async () => [...members])
  const viewer = reconcileSelection(loaded, members, [])
  for (const p of bubbleGroup(members).thumbs) {
    const start = startPhoto(photos, p.id, 'late')
    assert.equal(start, p.id)
    assert.equal(viewer.findIndex(x => x.id === start), photos.findIndex(x => x.id === p.id))
  }
  assert.equal(startPhoto(photos, undefined, 'late'), 'late')
  assert.equal(startPhoto(photos, undefined, 'gone'), 'early')
  assert.equal(startPhoto(photos), 'early')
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
