import assert from 'node:assert/strict'
import test from 'node:test'
import { computed, createRenderer, nextTick, ref, shallowRef } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useViewerTrash } from '../../web/src/components/trash/useViewerTrash'
import { useTrashStore } from '../../web/src/stores/trash'
import type { Photo } from '../../web/src/stores/photos'
import { remainingPhotos } from '../../web/src/utils/mapPhotoList'

// 在无浏览器的 Vue 组件中挂载共享查看器的垃圾桶逻辑。拦截写操作，只核对目标编号。
test('夜景看图时前一张移出图库，确认放进垃圾桶的仍是当前看到的照片，当前照片消失则取消确认', async t => {
  setActivePinia(createPinia())
  const trash = useTrashStore()
  const added: string[] = []
  const restored: string[] = []
  t.mock.method(trash, 'add', async ({ ids }: { ids: string[] }) => {
    added.push(...ids)
    trash.items = ids.map(id => ({ id, kinds: [], error: null }))
  })
  t.mock.method(trash, 'putBack', async (ids: string[]) => {
    restored.push(...ids)
    trash.items = []
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const photos = shallowRef(['a', 'b', 'c'].map(id => ({ id, thumbnailUrl: '/' + id + '.jpg' } as Photo)))
  const readOnly = ref(false)
  const current = ref('b')
  const index = computed(() => photos.value.findIndex(p => p.id === current.value))
  const photo = computed(() => photos.value[index.value] ?? null)
  let viewer!: ReturnType<typeof useViewerTrash>
  const renderer = createRenderer({
    createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp({
    setup() {
      viewer = useViewerTrash({
        photo, index, photos: () => photos.value, select: id => { current.value = id },
        readOnly: () => readOnly.value, review: () => false, isLow: ref(true), isZoomed: ref(false), frameRef: ref(null), notify() {},
      })
      return () => null
    },
  })
  app.mount({})
  t.after(() => {
    // 卸载时共享组件会清理 window 上的拖动事件。
    Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
    try { app.unmount() } finally { Reflect.deleteProperty(globalThis, 'window') }
  })
  viewer.ask()
  assert.equal(viewer.asking.value, true)
  readOnly.value = true
  await nextTick()
  assert.equal(viewer.asking.value, false)
  viewer.toggle()
  viewer.ask()
  await viewer.put(false)
  assert.equal(viewer.asking.value, false)
  assert.deepEqual(added, [])
  readOnly.value = false
  await nextTick()
  viewer.ask()
  photos.value = remainingPhotos(photos.value, [{ id: 'c' }, { id: 'b' }])
  await nextTick()
  assert.equal(photo.value?.thumbnailUrl, '/b.jpg')
  await viewer.put(false)
  assert.deepEqual(added, ['b'])
  assert.equal(current.value, 'c')
  assert.equal(photos.value.length, 2)
  readOnly.value = true
  await viewer.undo()
  assert.deepEqual(restored, [])
  readOnly.value = false
  await viewer.undo()
  assert.deepEqual(restored, ['b'])
  assert.equal(current.value, 'b')
  await nextTick()
  viewer.ask()
  assert.equal(viewer.asking.value, true)
  photos.value = remainingPhotos(photos.value, [{ id: 'c' }])
  await nextTick()
  assert.equal(photo.value, null)
  assert.equal(viewer.asking.value, false)
  await viewer.put(false)
  assert.deepEqual(added, ['b'])
})
