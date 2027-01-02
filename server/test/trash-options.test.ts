import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { createRenderer, ref, shallowRef } from 'vue'
import { useTrashStore } from '../../web/src/stores/trash'
import { useViewerTrash } from '../../web/src/components/trash/useViewerTrash'
import { chooseFiles } from '../../web/src/components/trash/chooseFiles'
import { viewerHistory } from '../../web/src/components/gallery/viewerHistory'
import type { Photo } from '../../web/src/stores/photos'
import type { TrashFiles } from '../../web/src/utils/trashFiles'

const state = (defaultFiles: TrashFiles) => ({ defaultFiles, items: [], rev: '1' })

// 挂载实际查看器逻辑。只延迟接口响应，确认后检查真正发出的放入请求。
function fixture(t: TestContext) {
  setActivePinia(createPinia())
  const trash = useTrashStore()
  const reads: ((response: Response) => void)[] = []
  const saves: ((response: Response) => void)[] = []
  const sent: TrashFiles[] = []
  const notes: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/session') return Response.json({ token: 'test' })
    if (url === '/api/trash/default-files') return new Promise<Response>(resolve => saves.push(resolve))
    assert.equal(url, '/api/trash')
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)).files)
      return Response.json({ ...state('both'), added: ['a'], skipped: [], addedAt: { a: 'now' } })
    }
    return new Promise<Response>(resolve => reads.push(resolve))
  })
  let viewer!: ReturnType<typeof useViewerTrash>
  const renderer = createRenderer({
    createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp({
    setup() {
      viewer = useViewerTrash({
        photo: shallowRef({ id: 'a', fileKind: 'jpg+raw' } as Photo),
        record: viewerHistory().record, isLow: ref(true), compare: () => {},
        notify: text => { notes.push(text) },
      })
      return () => null
    },
  })
  app.mount({})
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
    try { app.unmount() } finally { Reflect.deleteProperty(globalThis, 'window') }
  })
  async function confirm(files: TrashFiles) {
    assert.equal(viewer.asking.value, true)
    assert.equal(viewer.askedFiles.value, files)
    await viewer.put(false)
    assert.deepEqual(sent, [files])
  }
  return { trash, viewer, reads, saves, notes, confirm }
}

for (const saved of ['both', 'raw'] as const) {
  for (const key of ['raw', 'jpg'] as const) {
    test(`首次读取前切换 ${key} 后立即放入，原选项为 ${saved}`, async t => {
      const { viewer, reads, saves, confirm, trash } = fixture(t)
      const expected = saved === key ? 'both' : key
      const switching = viewer.switchTo(key)
      viewer.askFromKey()
      assert.equal(viewer.asking.value, false)
      reads[0](Response.json(state(saved)))
      await switching
      await tick()
      await confirm(expected)
      assert.equal(trash.defaultFiles, expected)
      saves[0](Response.json(state(expected)))
      await tick()
    })
  }
}

test('重读期间按 J 和放入都立即生效，保存期间发出的旧读取不能覆盖新选项', async t => {
  const { trash, viewer, reads, saves, confirm } = fixture(t)
  const first = trash.load()
  reads[0](Response.json(state('raw')))
  await first
  const reload = trash.load(true)
  void viewer.switchTo('jpg')
  viewer.askFromKey()
  assert.equal(trash.defaultFiles, 'jpg')
  await confirm('jpg')
  const later = trash.load(true)
  saves[0](Response.json(state('jpg')))
  await tick()
  reads[1](Response.json(state('raw')))
  reads[2](Response.json(state('raw')))
  await Promise.all([reload, later])
  assert.equal(trash.defaultFiles, 'jpg')
})

test('首次读取前从面板选 RAW，放入不等保存，也不采用随后到达的旧值', async t => {
  const { trash, viewer, reads, saves, confirm } = fixture(t)
  const first = trash.load()
  const saving = chooseFiles('raw')
  viewer.askFromKey()
  await confirm('raw')
  reads[0](Response.json(state('both')))
  await first
  assert.equal(trash.defaultFiles, 'raw')
  saves[0](Response.json(state('raw')))
  await saving
})

test('保存选项失败会重新读取服务端选项', async t => {
  const { trash, reads, saves } = fixture(t)
  const saving = chooseFiles('jpg')
  await tick()
  saves[0](new Response('', { status: 503 }))
  await saving
  reads[0](Response.json(state('raw')))
  await tick()
  assert.equal(await trash.requireFiles(), 'raw')
})

test('等待期间垃圾桶通知替换请求，先前读取失败也能按新结果放入', async t => {
  const { trash, viewer, reads, notes, confirm } = fixture(t)
  const asking = viewer.ask()
  const latest = trash.load(true)
  reads[0](new Response('', { status: 503 }))
  await tick()
  assert.deepEqual(notes, [])
  reads[1](Response.json(state('raw')))
  await Promise.all([asking, latest])
  await confirm('raw')
})
