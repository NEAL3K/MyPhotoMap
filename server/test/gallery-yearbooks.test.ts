import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { isReactive, watchEffect } from 'vue'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'
import { groupPhotosByDate, UNKNOWN_YEAR } from '../../web/src/utils/groupPhotosByDate'

const photo = (id: string, dateTaken: string) => ({ id, dateTaken, tzOffset: '+00:00' } as Photo)

test('画廊和年度画册切换共用日期分组，重新读取后张数、日期和封面索引同步刷新', t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const group = t.mock.method(store, 'buildTimeline')
  store.items = [photo('a', '2024-02-29T12:00:00'), photo('b', '')]
  const gallery = () => store.timeline.years
  const books = () => gallery().filter(y => y.year !== UNKNOWN_YEAR)
  for (let i = 0; i < 2; i++) {
    watchEffect(() => { assert.equal(gallery().length, 2) })()
    watchEffect(() => { assert.equal(books()[0].photoCount, 1) })()
  }
  assert.equal(group.mock.callCount(), 1)
  store.items = [...store.items, photo('c', '2024-02-29T13:00:00')]
  assert.equal(books()[0].photoCount, 2)
  assert.deepEqual(gallery(), groupPhotosByDate(store.items))
  store.items = [photo('c', '2025-01-01T00:00:00')]
  assert.equal(gallery()[0].year, '2025')
  assert.equal(books()[0].photoCount, 1)
  assert.equal(store.timeline.byId.has('a'), false)
  assert.equal(group.mock.callCount(), 3)
})

test('局部更新保留响应式照片，只有日期、时区和连拍变化才重新分组', t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  store.items = [photo('a', '2025-01-01T12:00:00'), photo('b', '2025-01-01T13:00:00')]
  const group = t.mock.method(store, 'buildTimeline')
  const cover = store.timeline.byId.get('a')!
  assert.ok(isReactive(cover))
  assert.equal(cover, store.viewerOrder[1])
  store.applyMarks([{ id: 'a', rating: 4 }])
  store.applyPhotoPatches([{ id: 'a', locationName: '湖边' }])
  assert.equal(cover.rating, 4)
  assert.equal(store.viewerOrder[1].locationName, '湖边')
  assert.equal(group.mock.callCount(), 1)
  store.applyPhotoPatches([{ id: 'a', tzOffset: '-03:00' }], new Map([['a', cover]]))
  assert.equal(store.viewerOrder[0], cover)
  store.applyPhotoPatches(store.items.map((p, i) => ({ id: p.id, seqGroupId: 's', seqKind: 'burst', seqIndex: i })))
  const day = () => store.timeline.years[0].months[0].days[0]
  assert.equal(day().cards[0].seq?.members[0], cover)
  store.applyPhotoPatches([{ id: 'a', seqIndex: 2 }])
  assert.equal(day().cards[0].photo.id, 'b')
  store.applyPhotoPatches([{ id: 'a', dateTaken: '2026-01-01T12:00:00' }])
  assert.equal(day().fullDate, '2026-01-01')
  assert.deepEqual(store.timeline.years, groupPhotosByDate(store.items))
  assert.equal(group.mock.callCount(), 5)
})
