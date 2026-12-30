import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { createRenderer, ref, shallowRef } from 'vue'
import { useScenes, type Scenes } from '../../web/src/components/scenes/useScenes'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'

test('返回场景要等当前范围的分类，标签失效、重读失败和换库都不沿用旧结果', async t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const scope = shallowRef([{ id: 'a' }] as Photo[])
  const requests: { ids: string[]; resolve: (response: Response) => void }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/session') return Response.json({ token: 'test' })
    assert.equal(url, '/api/scenes/query')
    return new Promise<Response>(resolve => requests.push({ ids: JSON.parse(String(init.body)).ids, resolve }))
  })
  const result = (photoId?: string) => Response.json({
    categories: photoId ? [{ id: 'dog', label: '狗' }] : [], supported: !!photoId,
    indexed: 1, available: Number(!!photoId), failed: 0, pending: [],
    matches: photoId ? [{ photoId, category: 'dog', excluded: false, score: 0.7 }] : [],
  })
  const window = Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost' } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
  const socket = globalThis.WebSocket
  Object.assign(globalThis, { WebSocket: class { close() {} } })
  const renderer = createRenderer<object, object>({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  let scenes!: Scenes
  const app = renderer.createApp({
    setup() {
      scenes = useScenes(scope, ref(false), () => {})
      return () => null
    },
  })
  t.after(() => {
    app.unmount()
    globalThis.WebSocket = socket
    Reflect.deleteProperty(globalThis, 'window')
  })
  app.mount({})

  const closed = scenes.capture()
  scenes.open = true
  scenes.select('dog')
  const frame = scenes.capture()
  await setImmediate()
  assert.deepEqual(requests[0].ids, ['a'])
  scenes.clear()
  scope.value = [{ id: 'b' }] as Photo[]
  const restoring = scenes.restore(frame)
  let finished = false
  void restoring.then(() => { finished = true })
  requests[0].resolve(result('a'))
  await setImmediate()
  assert.equal(finished, false)
  assert.deepEqual(scenes.photos, [])
  assert.deepEqual(requests[1].ids, ['b'])
  requests[1].resolve(result('b'))
  assert.equal(await restoring, true)
  assert.deepEqual(scenes.photos.map(p => p.id), ['b'])

  // 即使面板仍在原处展开，也不能沿用离开前的命中。
  const gone = scenes.restore(frame)
  await setImmediate()
  assert.deepEqual(scenes.photos, [])
  requests[2].resolve(result())
  assert.equal(await gone, false)
  assert.deepEqual(scenes.photos, [])
  const failed = scenes.restore(frame)
  await setImmediate()
  requests[3].resolve(Response.error())
  assert.equal(await failed, false)
  assert.ok(scenes.error)
  assert.deepEqual(scenes.photos, [])
  assert.equal(await scenes.restore(closed), true)
  assert.equal(scenes.open, false)

  const stale = scenes.restore(frame)
  await setImmediate()
  store.libraryRevision++
  assert.equal(await stale, false)
  requests[4].resolve(result('b'))
  await setImmediate()
  assert.equal(await scenes.restore(frame), false)
  assert.equal(scenes.open, false)
  assert.equal(scenes.state, undefined)
  assert.equal(requests.length, 5)
})
