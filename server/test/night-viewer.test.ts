import assert from 'node:assert/strict'
import test from 'node:test'
import { computed, createRenderer, nextTick, ref, shallowRef } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { viewerHistory } from '../../web/src/components/gallery/viewerHistory'
import { loadConfirms } from '../../web/src/composables/confirmSkip'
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
  const modes: unknown[] = []
  let hold: Promise<void> | undefined
  t.mock.method(trash, 'add', async ({ ids, files }: { ids: string[]; files: 'both' | 'jpg' | 'raw' }) => {
    added.push(...ids)
    modes.push(files)
    trash.items = ids.map(id => ({ id, kinds: [], files, remove: [], error: null }))
    if (hold) await hold
    return { added: ids, skipped: [], addedAt: { [ids[0]]: 'now' } }
  })
  t.mock.method(trash, 'putBack', async (ids: string[]) => {
    restored.push(...ids)
    trash.items = []
    return { ids }
  })
  const notes: { text: string; run?: () => void }[] = []
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const photos = shallowRef(['a', 'b', 'c'].map(id => ({ id, thumbnailUrl: '/' + id + '.jpg' } as Photo)))
  const current = ref('b')
  const readOnly = ref(false)
  const index = computed(() => photos.value.findIndex(p => p.id === current.value))
  const photo = computed(() => photos.value[index.value] ?? null)
  const history = viewerHistory()
  let viewer!: ReturnType<typeof useViewerTrash>
  const renderer = createRenderer({
    createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp({
    setup() {
      viewer = useViewerTrash({
        photo, index, record: history.record, photos: () => photos.value, select: id => { current.value = id },
        readOnly: () => readOnly.value, review: () => false, isLow: ref(true), isZoomed: ref(false), frameRef: ref(null),
        notify: (text, _error, action) => { notes.push({ text, run: action?.run }) },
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
  const failed = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))
  await viewer.ask()
  assert.match(notes.at(-1)!.text, /放进垃圾桶失败/)
  assert.equal(viewer.asking.value, false)
  assert.deepEqual(added, [])
  failed.mock.restore()
  let deliver!: (response: Response) => void
  const delayed = t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => { deliver = resolve }))
  const waiting = viewer.ask()
  assert.equal(viewer.asking.value, false)
  deliver(Response.json({ items: [], defaultFiles: 'raw', rev: '1' }))
  await waiting
  delayed.mock.restore()
  assert.equal(viewer.asking.value, false)
  assert.match(notes.at(-1)!.text, /没有 RAW 可删/)
  assert.deepEqual(added, [])
  trash.defaultFiles = 'both'
  viewer.ask()
  assert.equal(viewer.asking.value, true)
  // 重查期间撤下待确认的写操作，旧的确认回调或快捷键也不能提交。
  readOnly.value = true
  await nextTick()
  assert.equal(viewer.asking.value, false)
  viewer.ask()
  await viewer.put(false)
  assert.deepEqual(added, [])
  assert.equal(viewer.asking.value, false)
  readOnly.value = false
  await nextTick()
  viewer.ask()
  assert.equal(viewer.asking.value, true)
  photos.value = remainingPhotos(photos.value, [{ id: 'c' }, { id: 'b' }])
  await nextTick()
  assert.equal(photo.value?.thumbnailUrl, '/b.jpg')
  await viewer.put(false)
  assert.deepEqual(added, ['b'])
  assert.equal(current.value, 'c')
  assert.equal(photos.value.length, 2)
  // 第一张已经换成下一张，紧跟着到达的第二次点击仍然不能放进去。
  await viewer.put(false)
  assert.deepEqual(added, ['b'])
  await history.undo(() => readOnly.value, ({ key }) => { current.value = key }, () => {})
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

  // 选项是只删 RAW、这张只有 JPG：不放进去，点「整张放进去」才整张放。换了照片后旧提示上的按钮不起作用
  photos.value = ['d', 'e', 'f'].map(id => ({ id, storageKey: id + '.jpg', fileKind: id === 'f' ? 'jpg+raw' : null } as Photo))
  current.value = 'd'
  trash.defaultFiles = 'raw'
  await nextTick()
  viewer.ask()
  assert.equal(viewer.asking.value, false)
  assert.equal(notes.at(-1)!.text, '这张没有 RAW 可删，没有放进垃圾桶')
  const stale = notes.at(-1)!.run!
  current.value = 'e'
  await nextTick()
  stale()
  assert.equal(viewer.asking.value, false)
  viewer.ask()
  notes.at(-1)!.run!()
  assert.equal(viewer.asking.value, true)
  assert.equal(viewer.askedFiles.value, 'both')
  await viewer.put(false)
  assert.deepEqual([added.at(-1), modes.at(-1)], ['e', 'both'])

  // 两种文件都有：按确认框里写的放，框开着时别处改了选项也不变
  current.value = 'f'
  await nextTick()
  viewer.ask()
  trash.defaultFiles = 'both'
  await viewer.put(false)
  assert.deepEqual([added.at(-1), modes.at(-1)], ['f', 'raw'])

  // 最后一张没有翻页，按钮立刻变成恢复；恢复后同一位置又变回放进垃圾桶。
  t.mock.method(globalThis, 'fetch', async () => Response.json(['trash.put']))
  await loadConfirms()
  viewer.toggle()
  assert.deepEqual(restored, ['b'])
  t.mock.timers.tick(500)
  viewer.toggle()
  await nextTick()
  viewer.toggle()
  assert.deepEqual(restored, ['b', 'f'])
  assert.deepEqual(added, ['b', 'e', 'f'])

  // 略过确认框时，第一次点击已经翻到下一张，连点不会再放一张。
  t.mock.timers.tick(500)
  trash.defaultFiles = 'both'
  current.value = 'd'
  await nextTick()
  viewer.toggle()
  await nextTick()
  await nextTick()
  assert.equal(current.value, 'e')
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(250)
    viewer.toggle()
  }
  assert.deepEqual(added, ['b', 'e', 'f', 'd'])

  // 上一张写入未返回也能继续按 Delete，每次使用按下时的照片和文件选项。
  let release!: () => void
  hold = new Promise(resolve => { release = resolve })
  const ids = ['g', 'h', 'i', 'j', 'k']
  photos.value = ids.map(id => ({ id, fileKind: 'jpg+raw' } as Photo))
  current.value = ids[0]
  for (const files of ['both', 'raw', 'jpg', 'both', 'raw'] as const) {
    await nextTick()
    t.mock.timers.tick(350)
    trash.defaultFiles = files
    viewer.askFromKey()
  }
  release()
  assert.deepEqual(added.slice(-5), ids)
  assert.deepEqual(modes.slice(-5), ['both', 'raw', 'jpg', 'both', 'raw'])
})
