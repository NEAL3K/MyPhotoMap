import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { createRenderer, ref } from 'vue'
import { usePhotosStore } from '../../web/src/stores/photos'
import { refreshGallery, useAllSearch } from '../../web/src/components/gallery/find/useAllSearch'
import { useGalleryText } from '../../web/src/components/ocr/useGalleryText'
import { subscribeAiEvents } from '../../web/src/composables/appEvents'

test('识别进度和完成只更新任务，手动刷新和内容修改重查当前搜索', async t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const calls: string[] = []
  let signal: AbortSignal | null | undefined
  let fail = false
  let hold: Promise<void> | undefined
  let refreshed = false
  t.mock.method(globalThis, 'fetch', async (url: string, options?: RequestInit) => {
    if (url === '/api/session') return Response.json({ token: 'test' })
    calls.push(url)
    if (url === '/api/photos') return fail ? new Response(null, { status: 503 }) : Response.json([{ id: 'a' }])
    signal = options?.signal
    if (JSON.parse(String(options?.body)).view === 'unsearched') {
      return Response.json({ items: [{ photoId: 'b', reason: 'pending' }, { photoId: 'c', reason: 'unavailable' }] })
    }
    if (hold) await hold
    if (refreshed) return Response.json({ items: [{ photoId: 'new' }], coverage: { total: 4, searchable: 2, unavailable: 1 } })
    return Response.json({ names: [], texts: [], items: [], coverage: { total: 3, searchable: 1, unavailable: 1 } })
  })
  let socket!: FakeSocket
  class FakeSocket {
    constructor() { socket = this }
    onmessage!: (event: { data: string }) => void
    sendEvent(fields: object) { this.onmessage({ data: JSON.stringify({ type: 'ai-changed', ...fields }) }) }
    close() {}
  }
  const previous = globalThis.WebSocket
  const window = Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost' } })
  Object.assign(globalThis, { window, WebSocket: FakeSocket })
  const renderer = createRenderer<object, object>({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  let all!: ReturnType<typeof useAllSearch>, text!: ReturnType<typeof useGalleryText>
  let updates = 0
  const off = subscribeAiEvents(() => { updates++ })
  const app = renderer.createApp({
    setup() {
      all = useAllSearch()
      text = useGalleryText()
      return () => null
    },
  })
  t.after(() => {
    app.unmount()
    off()
    globalThis.WebSocket = previous
    Reflect.deleteProperty(globalThis, 'window')
  })
  app.mount({})
  for (const [search, path] of [[all, '/api/photos/search'], [text, '/api/ocr/gallery']] as const) {
    calls.length = 0
    search.search('公园')
    await setImmediate()
    socket.sendEvent({ progressOnly: true })
    socket.sendEvent({ progressOnly: true, clipFinished: true })
    await setImmediate()
    assert.deepEqual(calls, [path])
    await refreshGallery(store, ref(false), all, text)
    assert.deepEqual(calls, [path, '/api/photos', path])
    socket.sendEvent({})
    await setImmediate()
    assert.deepEqual(calls, [path, '/api/photos', path, path])
    await t.test(path + ' 读取照片失败时不搜索，重试成功后恢复原搜索且不留错误', async () => {
      calls.length = 0
      fail = true
      await refreshGallery(store, ref(false), all, text)
      assert.equal(store.loadFailed, true)
      assert.deepEqual(calls, ['/api/photos'])
      fail = false
      await refreshGallery(store, ref(false), all, text)
      assert.equal(store.loadFailed, false)
      assert.deepEqual(calls, ['/api/photos', '/api/photos', path])
      assert.equal(search.query.value, '公园')
      assert.equal(search.error.value, '')
      assert.ok(search.found.value)
    })
    if (search === text) {
      calls.length = 0
      text.showUnsearched.value = true
      await setImmediate()
      assert.deepEqual(calls, [path])
      assert.deepEqual([...text.ids.value], ['b'])
      text.showUnsearched.value = false
      await text.retry()
      const gate = Promise.withResolvers<void>()
      hold = gate.promise
      calls.length = 0
      const pending = text.retry()
      await setImmediate()
      hold = undefined
      refreshed = true
      text.showUnsearched.value = true
      await setImmediate()
      gate.resolve()
      await pending
      assert.deepEqual(calls, [path, path, path])
      assert.equal(text.found.value?.coverage.searchable, 2)
      assert.deepEqual([...text.ids.value], ['b'])
      text.showUnsearched.value = false
      assert.deepEqual([...text.ids.value], ['new'])
    }
    const first = signal
    search.search('山')
    assert.equal(first?.aborted, true)
    await setImmediate()
    search.clear()
    assert.equal(signal?.aborted, true)
  }
  assert.equal(updates, 6)
})
