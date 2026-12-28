import assert from 'node:assert/strict'
import test, { describe, it, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref } from 'vue'
import { useNotice } from '../../web/src/composables/useNotice'
import { awaitingReconnect } from '../../web/src/composables/appEvents'
import { addToAlbum, albumPhotoGuard, createAlbum } from '../../web/src/utils/albumsApi'
import { placeWriteSignal, viewerPlaceEditor } from '../../web/src/components/gallery/place/placeWrites'
import { fillPlaces, restoreFill, restoreName } from '../../web/src/utils/placesApi'
import { useGalleryResults } from '../../web/src/components/gallery/useGalleryResults'
import { usePhotosStore } from '../../web/src/stores/photos'
import { decodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import type { PhotoFilter } from '../../web/src/utils/suggestionsApi'

// 不访问服务。故意让取消后的读取也能返回，覆盖防抖期间和新结果已显示后的旧响应。
function setup(t: TestContext, initial: PhotoFilter = {}, cold = false) {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  if (!cold) store.items = [{ id: 'a' }, { id: 'b' }]
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests: {
    url: string
    signal?: AbortSignal | null
    filter?: PhotoFilter
    respond: (data: unknown, status?: number, database?: string) => Promise<void>
  }[] = []
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) =>
    new Promise<Response>(resolve => {
      requests.push({
        url, signal: init?.signal, filter: init?.body && JSON.parse(String(init.body)).filter,
        async respond(data, status = 200, database?: string) {
          resolve(Response.json(data, { status, headers: database ? { 'X-PhotoMap-Database': database } : {} }))
          await setImmediate()
        },
      })
    }))
  const scope = effectScope()
  const page = scope.run(() => useGalleryResults(store, initial, () => false))!
  t.after(() => {
    scope.stop()
    store.invalidateLibrary() // 释放这次模拟的整库合并计时器
  })
  const take = (url: string) => {
    const i = requests.findIndex(r => r.url === url)
    assert.ok(i >= 0, url)
    return requests.splice(i, 1)[0]
  }
  const tick = (ms = 0) => t.mock.timers.tick(ms)
  function pair(ms = 1) {
    tick(ms)
    return { query: take('/api/photos/query'), facets: take('/api/albums/facets') }
  }
  const list = () => take('/api/photos')
  const ids = () => page.displayPhotos.value.map(p => p.id)
  return { page, store, ids, tick, pair, list, scope, requests }
}

test('首次筛选只留画面，不把全库当成新结果；切换期间保留上一次结果，清空立即恢复', async t => {
  const { page, ids, pair, store } = setup(t)
  const all = store.items
  assert.equal(page.displayPhotos.value, all)
  page.changeFilter({ edited: true })
  assert.equal(page.displayPhotos.value, all)
  assert.ok(page.locked.value && page.filterLoading.value && !page.zero.value)
  const first = pair(150)
  await first.query.respond({ total: 1, ids: ['a'] })
  assert.deepEqual(ids(), ['a'])
  assert.equal(page.locked.value, false)
  const previous = page.displayPhotos.value
  page.changeFilter({ edited: false })
  assert.equal(page.displayPhotos.value, previous)
  assert.equal(page.locked.value, true)
  const second = pair(150)
  assert.equal(second.query.filter?.edited, false)
  page.changeFilter({})
  assert.equal(page.displayPhotos.value, all)
  assert.equal(page.locked.value, false)
  await second.query.respond({ total: 1, ids: ['b'] })
  await second.facets.respond({ total: 1 })
  assert.equal(page.displayPhotos.value, all)
  assert.equal(page.facets.value, null)
})

test('旧请求在新一轮防抖期间返回、分面逆序及卸载后的响应均作废', async t => {
  const { page, ids, pair, tick, scope, requests } = setup(t, { edited: true })
  const old = pair()
  page.changeFilter({ edited: false })
  assert.ok(old.query.signal?.aborted && old.facets.signal?.aborted)
  tick(119)
  assert.equal(requests.length, 0)
  await old.query.respond({ total: 1, ids: ['a'] })
  assert.deepEqual(ids(), [])
  assert.ok(page.locked.value)
  const current = pair(31)
  await current.facets.respond({ total: 1 })
  await current.query.respond({ total: 1, ids: ['b'] })
  await old.facets.respond({ error: '旧请求' }, 403)
  assert.equal(page.facets.value?.total, 1)
  assert.deepEqual(ids(), ['b'])
  page.changeFilter({ edited: true }, true)
  const next = pair()
  scope.stop()
  assert.ok(next.query.signal?.aborted && next.facets.signal?.aborted)
  await next.query.respond({ total: 1, ids: ['a'] })
  assert.deepEqual(ids(), ['b'])
})

test('多次连切后只发最终条件，防抖内取消不再发送，迟到的旧失败不覆盖新结果', async t => {
  const { page, pair, ids, tick, requests } = setup(t, { edited: true })
  const old = pair()
  for (let i = 0; i < 6; i++) {
    page.changeFilter({ edited: i % 2 === 0 })
    tick(45)
  }
  const latest = pair(105)
  assert.equal(latest.query.filter?.edited, false)
  assert.equal(latest.facets.filter?.edited, false)
  await latest.query.respond({ total: 1, ids: ['b'] })
  await latest.facets.respond({ total: 1 })
  await old.query.respond({}, 403)
  await old.facets.respond({}, 503)
  assert.deepEqual(ids(), ['b'])
  assert.equal(page.facetsError.value, '')
  page.changeFilter({ edited: true })
  tick(110)
  page.changeFilter({})
  tick(200)
  assert.equal(requests.length, 0)
  assert.deepEqual(ids(), ['a', 'b'])
})

test('首次带条件不显示全库，前进后退切换，确认真实零结果后才提示', async t => {
  const { page, store, ids, pair, list } = setup(t, decodeFilterQuery({ edited: '0' }), true)
  const pending = store.fetchAll()
  assert.deepEqual(ids(), [])
  await list().respond([{ id: 'a' }, { id: 'b' }])
  await pending
  assert.deepEqual(ids(), [])
  assert.equal(page.zero.value, false)
  const first = pair()
  await first.query.respond({ total: 1, ids: ['b'] })
  assert.deepEqual(ids(), ['b'])
  page.changeFilter(decodeFilterQuery({ edited: '1' }), true)
  const second = pair()
  await second.query.respond({ total: 0, ids: [] })
  assert.equal(page.zero.value, false)
  await second.facets.respond({ total: 0 })
  assert.ok(page.zero.value)
  page.changeFilter({}, true)
  assert.deepEqual(ids(), ['a', 'b'])
  assert.equal(page.zero.value, false)
})

test('同库在退出查看器后重新筛选，等待时留住卡片，作废迟到的匹配和计数', async t => {
  const { page, store, ids, pair } = setup(t, { edited: true })
  const first = pair()
  await first.query.respond({ total: 1, ids: ['a'] })
  page.viewerPhotoId.value = 'a'
  store.applyMark({ id: 'a', isFinal: 0, portfolioPick: -1 })
  assert.deepEqual(ids(), ['a'])
  page.viewerPhotoId.value = null
  await nextTick()
  assert.deepEqual(ids(), ['a'])
  assert.ok(page.locked.value)
  const old = pair()
  store.items = [{ id: 'c' }]
  store.version++
  const fresh = pair()
  await fresh.query.respond({ total: 1, ids: ['c'] })
  await fresh.facets.respond({ total: 1 })
  await old.query.respond({ total: 1, ids: ['a'] })
  await old.facets.respond({ total: 17 })
  assert.deepEqual(ids(), ['c'])
  assert.equal(page.facets.value?.total, 1)
  store.items = []
  assert.deepEqual(ids(), [])
  assert.equal(page.zero.value, false)
})

test('已有命中再查询失败不沿用旧图，也不报零张；再次修改可恢复', async t => {
  const { page, ids, pair } = setup(t, { edited: true })
  await pair().query.respond({ total: 1, ids: ['a'] })
  page.changeFilter({ edited: false })
  await pair(150).query.respond({ error: '筛选失败' }, 503)
  assert.ok(page.filterError.value && page.locked.value && !page.zero.value)
  assert.deepEqual(ids(), [])
  page.changeFilter({ edited: true })
  assert.deepEqual(ids(), [])
  await pair(150).query.respond({ total: 1, ids: ['a'] })
  assert.deepEqual(ids(), ['a'])
  assert.equal(page.filterError.value, '')
})

for (const status of [401, 403]) {
  test('全量刷新失败后清空条件也不重新露出旧图，重新读取成功可恢复（' + status + '）', async t => {
    const { page, store, ids, pair, list } = setup(t, { edited: true })
    await pair().query.respond({ total: 1, ids: ['a'] })
    page.viewerPhotoId.value = 'a'
    const earlier = store.fetchAll()
    const first = list()
    const later = store.fetchAll()
    await list().respond({}, status)
    await later
    assert.equal(store.loadFailed, true)
    assert.equal(page.viewerPhotoId.value, null)
    assert.deepEqual(ids(), [])
    page.changeFilter({})
    await first.respond([{ id: 'a' }])
    await earlier
    assert.deepEqual(ids(), [])
    assert.equal(page.locked.value, true)
    assert.equal(page.viewerPhotoId.value, null)
    const retry = store.fetchAll()
    await list().respond([{ id: 'c' }])
    await retry
    assert.deepEqual(ids(), ['c'])
    assert.equal(page.locked.value, false)
  })
}

for (const initial of [{}, { edited: false }]) {
  test('同库通知、暂时失败和重试保留查看器和节点，等待时不能写入 ' + JSON.stringify(initial), async t => {
    const { page, store, ids, tick, pair, list } = setup(t, initial)
    if ('edited' in initial) await pair().query.respond({ total: 2, ids: ['a', 'b'] })
    const photo = store.items[0]
    page.viewerPhotoId.value = 'a'
    store.reload()
    store.reload()
    assert.ok(page.locked.value)
    assert.deepEqual(ids(), ['a', 'b'])
    tick(250)
    await list().respond({}, 503)
    assert.ok(store.loadFailed && page.locked.value)
    assert.equal(page.viewerPhotoId.value, 'a')
    assert.deepEqual(ids(), ['a', 'b'])
    const retry = store.fetchAll()
    await list().respond([{ id: 'a' }, { id: 'c' }])
    await retry
    assert.equal(page.viewerPhotoId.value, 'a')
    assert.equal(store.items[0], photo)
    assert.equal(page.locked.value, false)
    page.viewerPhotoId.value = null
    if ('edited' in initial) {
      assert.deepEqual(ids(), ['a'])
      await pair().query.respond({ total: 1, ids: ['c'] })
      assert.deepEqual(ids(), ['c'])
    } else assert.deepEqual(ids(), ['a', 'c'])
  })
}

test('断线重连必须验证，后续普通请求不能取消验证，旧成功不能恢复失效的图库', async t => {
  const { page, store, ids, list } = setup(t)
  page.viewerPhotoId.value = 'a'
  void store.fetchAll(true)
  const old = list()
  void store.fetchAll()
  await list().respond({}, 503)
  await old.respond([{ id: 'a' }])
  assert.deepEqual(ids(), [])
  assert.ok(page.locked.value)
  assert.equal(page.viewerPhotoId.value, null)
})

test('同库改标记和暂时失败都保留原来的匹配，图库失效立即撤下并废弃在途查询', async t => {
  const { page, store, ids, pair } = setup(t, { edited: false })
  await pair().query.respond({ total: 1, ids: ['a'] })
  store.applyMark({ id: 'a', portfolioPick: 1, isFinal: 1 })
  assert.ok(page.locked.value)
  assert.deepEqual(ids(), ['a'])
  await pair().query.respond({}, 503)
  assert.ok(page.locked.value && page.filterError.value)
  assert.deepEqual(ids(), ['a'])
  page.retry()
  const stale = pair()
  store.invalidateLibrary()
  assert.ok(stale.query.signal?.aborted && stale.facets.signal?.aborted)
  await stale.query.respond({ total: 1, ids: ['b'] })
  assert.deepEqual(ids(), [])
})

test('分面被拒绝后中止在途匹配，不能靠取消筛选绕过失效', async t => {
  const { page, pair, ids } = setup(t)
  page.changeFilter({ edited: false })
  const next = pair(150)
  await next.facets.respond({}, 403)
  assert.equal(next.query.signal?.aborted, true)
  await next.query.respond({ total: 1, ids: ['b'] })
  page.changeFilter({})
  assert.deepEqual(ids(), [])
  assert.equal(page.locked.value, true)
})

test('当前列表没有服务端返回的编号时不报零张，刷新列表后按原条件恢复', async t => {
  const { page, store, ids, pair, list } = setup(t, { edited: false })
  await pair().query.respond({ total: 1, ids: ['c'] })
  assert.equal(store.loadFailed, false)
  assert.equal(page.zero.value, false)
  t.mock.timers.tick(250)
  await list().respond([{ id: 'c' }])
  const next = pair()
  assert.equal(next.query.filter?.edited, false)
  await next.query.respond({ total: 1, ids: ['c'] })
  assert.deepEqual(ids(), ['c'])
})

test('加扫 900 张期间先展示已读到的交集，同一轮最多补读一次，任务通知再收齐', async t => {
  const { page, store, ids, pair, tick, list, requests } = setup(t)
  const all = Array.from({ length: 1060 }, (_, i) => ({ id: String(i) }))
  store.items = all.slice(0, 160)
  const match = { total: 530, ids: all.filter((_, i) => i % 2).map(p => p.id) }
  page.changeFilter({ edited: false })
  await pair(150).query.respond(match)
  assert.deepEqual(ids(), match.ids.slice(0, 80))
  assert.equal(store.loadFailed, false)
  tick(250)
  await list().respond(all.slice(0, 200))
  await pair().query.respond(match)
  assert.deepEqual(ids(), match.ids.slice(0, 100))
  tick(2000)
  assert.equal(requests.length, 0)
  void store.fetchAll()
  await list().respond(all)
  await pair().query.respond(match)
  assert.deepEqual(ids(), match.ids)
  assert.equal(page.locked.value, false)
})

test('坏编号和重复编号不能当作扫描进度，全库格式错误也不保留旧画面', async t => {
  const { page, store, pair, list, ids } = setup(t, { edited: true })
  for (const data of [{ total: 2, ids: ['a', 'a'] }, { total: 1, ids: [null] }, { total: 2, ids: ['a'] }]) {
    await pair().query.respond(data)
    assert.ok(page.locked.value && page.filterError.value && !store.refreshing)
    page.retry()
  }
  void store.fetchAll()
  await list().respond([{}])
  assert.ok(store.loadFailed)
  assert.deepEqual(ids(), [])
})

test('只有新编号且补读还没收齐时不冒充零张，手动重试能再次读到最新列表', async t => {
  const { page, ids, pair, tick, list, requests } = setup(t, { edited: false })
  const match = { total: 1, ids: ['new'] }
  await pair().query.respond(match)
  tick(250)
  await list().respond([{ id: 'a' }])
  await pair().query.respond(match)
  assert.ok(page.filterError.value && !page.zero.value)
  tick(2000)
  assert.equal(requests.length, 0)
  page.retry()
  tick(250)
  await list().respond([{ id: 'new' }])
  await pair().query.respond(match)
  assert.deepEqual(ids(), ['new'])
  assert.equal(page.locked.value, false)
})

test('分面失败不借用上轮放宽建议，匹配失败不借用上轮照片', async t => {
  const { page, pair, ids } = setup(t, { edited: true })
  const old = pair()
  await old.facets.respond({ total: 1 })
  await old.query.respond({ total: 1, ids: ['a'] })
  page.changeFilter({ edited: false })
  const next = pair(150)
  await next.query.respond({ total: 0, ids: [] })
  await next.facets.respond({}, 503)
  assert.ok(page.zero.value && page.facetsError.value)
  assert.equal(page.facets.value, null)
  page.changeFilter({ edited: true })
  await pair(150).query.respond({}, 403)
  page.changeFilter({})
  assert.deepEqual(ids(), [])
  assert.equal(page.available.value, false)
})

test('同库 503 后更早的成功不能解锁，重试返回空库才清空卡片和查看器', async t => {
  const { page, store, ids, list } = setup(t)
  page.viewerPhotoId.value = 'b'
  const revision = store.libraryRevision
  void store.fetchAll()
  const old = list()
  void store.fetchAll()
  await list().respond({}, 503)
  await old.respond([{ id: 'stale' }])
  assert.ok(store.loadFailed && page.locked.value)
  assert.deepEqual(ids(), ['a', 'b'])
  void store.fetchAll()
  assert.equal(page.viewerPhotoId.value, 'b')
  assert.ok(page.locked.value)
  await list().respond([])
  assert.deepEqual(ids(), [])
  assert.equal(page.viewerPhotoId.value, null)
  assert.equal(store.loadFailed, false)
  assert.ok(store.libraryRevision > revision)
})

test('换库后迟到的成片标记不能改到同编号的新照片', async t => {
  const { store, requests, list } = setup(t)
  const response = store.setPortfolioPick('a', 'add')
  const mark = requests.shift()!
  store.invalidateLibrary()
  void store.fetchAll()
  await list().respond([{ id: 'a', isFinal: 0 }])
  await mark.respond({ id: 'a', portfolioPick: 1, isFinal: 1 })
  await response
  assert.equal(store.items[0].isFinal, 0)
})

describe('大图地点写入与撤销', () => {
  it('同库重试保留地点编辑，拒绝旧撤销，失去照片或换库才关闭', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    let reply: Response
    t.mock.method(globalThis, 'fetch', async () => reply)
    const filterFailed = ref(false)
    const { open, signal } = scope.run(() => viewerPlaceEditor(
      () => store.writesInvalid || filterFailed.value,
      () => store.items.find(p => p.id === 'a')?.id,
      () => store.refreshing || store.writesInvalid || filterFailed.value,
    ))!

    for (const reason of ['删除', '权限', '换库']) {
      reply = Response.json([{ id: 'a' }])
      await store.fetchAll()
      open.value = true
      const saved = signal()
      reply = new Response('busy', { status: 503 })
      await store.fetchAll()
      assert.ok(open.value && saved.aborted && signal().aborted)
      filterFailed.value = true
      reply = Response.json([{ id: 'a' }])
      await store.fetchAll()
      assert.ok(open.value && signal().aborted)
      filterFailed.value = false
      assert.ok(open.value && !signal().aborted && saved.aborted)

      if (reason === '换库') store.invalidateLibrary()
      reply = reason === '权限' ? new Response(null, { status: 403 })
        : Response.json([{ id: reason === '删除' ? 'b' : 'a' }])
      await store.fetchAll()
      assert.equal(open.value, false, reason)
    }
  })

  it('重读仅暂停新写入，切图、退出、筛选失败和断线重验作废旧回执', async t => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    const photoId = ref<string | undefined>('a')
    const filterFailed = ref(false)
    const editor = scope.run(() => viewerPlaceEditor(
      () => store.writesInvalid || filterFailed.value, () => photoId.value, () => store.refreshing,
    ))!
    const saved = editor.start()
    store.refreshing = true
    await assert.rejects(restoreFill([], editor.start()), { name: 'AbortError' })
    store.refreshing = false
    assert.equal(editor.start(), saved)
    assert.equal(saved.aborted, false)
    for (const id of ['b', undefined, 'a']) {
      const previous = editor.start()
      photoId.value = id
      assert.ok(previous.aborted)
    }
    const previous = editor.start()
    filterFailed.value = true
    filterFailed.value = false
    assert.ok(previous.aborted)
    const current = editor.start()
    t.mock.method(globalThis, 'fetch', async () => Response.json([{ id: 'a' }]))
    const verifying = store.load(true)
    assert.ok(current.aborted && editor.start().aborted)
    await verifying
    assert.ok(current.aborted && !editor.start().aborted)
  })

  it('隐藏撤销时暂停倒计时，恢复后只剩原来的时间，过期或被替换的按钮不能执行', t => {
    const scope = effectScope()
    t.after(() => scope.stop())
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let now = 0
    t.mock.method(performance, 'now', () => now)
    const blocked = ref(false)
    const { notice, notify } = scope.run(() => useNotice(100, 10000, () => blocked.value))!
    let clicks = 0
    const show = () => {
      notify('已保存', false, { label: '撤销', run: () => { clicks++ } })
      return notice.value!.action!.run
    }
    const first = show()
    now = 8000
    t.mock.timers.tick(8000)
    blocked.value = true
    t.mock.timers.tick(20000)
    first()
    assert.equal(clicks, 0)
    blocked.value = false
    t.mock.timers.tick(1999)
    assert.ok(notice.value)
    t.mock.timers.tick(1)
    assert.equal(notice.value, null)
    first()
    blocked.value = true
    const old = show()
    t.mock.timers.tick(20000)
    blocked.value = false
    const latest = show()
    old()
    latest()
    assert.equal(clicks, 1)
  })

  it('只读时不发写请求，重试成功也不能重新使用旧撤销；独立地点窗口不受影响', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    const blocked = ref(false)
    const signal = scope.run(() => placeWriteSignal(() => blocked.value))!
    const saved = signal()
    const requests: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      requests.push(url)
      return Response.json({ rev: String(requests.length), updated: [] })
    })
    blocked.value = true
    await assert.rejects(restoreName({}, saved), { name: 'AbortError' })
    await assert.rejects(restoreFill([], signal()), { name: 'AbortError' })
    await assert.rejects(fillPlaces([{ photoIds: ['a'], place: null }], signal()), { name: 'AbortError' })
    await assert.rejects(store.setPlace('a', 'photo', null, ['a'], signal()), { name: 'AbortError' })
    assert.deepEqual(requests, [])
    await restoreName({})
    blocked.value = false
    await assert.rejects(restoreName({}, saved), { name: 'AbortError' })
    await restoreFill([], signal())
    assert.deepEqual(requests, ['/api/places/rename/restore', '/api/places/fill/restore'])
  })

  it('进入只读前已发出的保存、填位置和撤销，迟到后不写回照片', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    store.items = [{ id: 'a', locationName: '原名' }]
    const scope = effectScope()
    t.after(() => scope.stop())
    const blocked = ref(false)
    const signal = scope.run(() => placeWriteSignal(() => blocked.value))!
    t.mock.method(globalThis, 'fetch', async (url: string) => Response.json({
      rev: url, updated: [{ id: 'a', locationName: '迟到的地点' }],
    }))
    const pending = [
      store.setPlace('a', 'photo', '新名', ['a'], signal()),
      fillPlaces([{ photoIds: ['a'], place: null }], signal()),
      restoreFill([], signal()), restoreName({}, signal()),
    ]
    blocked.value = true
    blocked.value = false
    for (const request of pending) await assert.rejects(request, { name: 'AbortError' })
    assert.equal(store.items[0].locationName, '原名')
    assert.equal(store.version, 0)
  })
})

describe('新建相册后加入照片', () => {
  it('普通刷新继续加入，换库、断线、重新获取令牌或分批时作废旧编号', async t => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const sent: string[][] = []
    let mode = ''
    t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
      if (url === '/api/session') return Response.json({ token: 'test' })
      if (url === '/api/albums') return Response.json({ id: 1, name: '相册' })
      sent.push(JSON.parse(String(opts.body)).ids)
      if (mode === '分批' || mode === '重取令牌') store.invalidateLibrary()
      return mode === '重取令牌' ? new Response(null, { status: 401 }) : Response.json({ changed: 1 })
    })
    for (mode of ['刷新', '换库', '断线', '重取令牌', '分批']) {
      store.loadFailed = false
      const guard = albumPhotoGuard(store)
      const creating = createAlbum('相册', guard.check)
      const album = await creating
      sent.length = 0
      if (mode === '换库') store.invalidateLibrary()
      if (mode === '断线') awaitingReconnect.value = true
      awaitingReconnect.value = false
      store.loadFailed = false
      store.refreshing = true
      const joining = addToAlbum(album.id, mode === '分批' ? Array(5001).fill('a') : ['a'], guard.check)
      if (mode === '刷新') assert.equal(await joining, 1)
      else await assert.rejects(joining, /无法确认照片仍在当前图库/)
      assert.equal(sent.length, ['换库', '断线'].includes(mode) ? 0 : 1)
      guard.stop()
      store.refreshing = false
    }
  })
})

test('同库失效和断线重连保留地点组，重置后只撤下旧组号，迟到的读取、匹配和分面不能恢复', async t => {
  const url = { pg: ['1', '2'], city: '示例', edited: '0', extra: '保留' }
  const initial = decodeFilterQuery(url)
  const { store, page, list, pair, ids } = setup(t, initial, true)
  const load = async (database: string) => {
    const done = store.fetchAll(true)
    await list().respond([{ id: 'a' }, { id: 'b' }], 200, database)
    await done
  }
  await load('old')
  const first = pair()
  assert.deepEqual(first.query.filter, initial)
  store.invalidateLibrary()
  const unverified = store.fetchAll(true)
  await list().respond([{ id: 'b' }])
  await unverified
  assert.ok(page.locked.value && store.loadFailed)
  assert.equal(store.databaseId, 'old')
  await load('old')
  assert.deepEqual(page.activeFilter.value, initial)
  const old = pair()
  const slow = store.fetchAll()
  const stale = list()
  await load('new')
  const current = pair()
  const other = { edited: false, cities: ['示例'] }
  assert.deepEqual(current.query.filter, other)
  assert.deepEqual(current.facets.filter, other)
  assert.deepEqual(mergeFilterIntoQuery(url, page.activeFilter.value), { city: '示例', edited: '0', extra: '保留' })
  await current.query.respond({ total: 1, ids: ['b'] })
  await current.facets.respond({ total: 1 })
  await stale.respond([{ id: 'a' }], 200, 'old')
  await slow
  await old.query.respond({ total: 1, ids: ['a'] })
  await old.facets.respond({ total: 2 })
  assert.equal(store.databaseId, 'new')
  assert.deepEqual(ids(), ['b'])
  assert.equal(page.facets.value?.total, 1)
  assert.deepEqual(page.activeFilter.value, other)
})

test('大批地点通知先到，等待重读时暂停操作，回执不触发第二次读取或覆盖新列表', async t => {
  const { store, page, tick, list, requests, scope } = setup(t)
  const editor = scope.run(() => viewerPlaceEditor(() => store.writesInvalid, () => 'a', () => page.locked.value))!
  const saved = editor.start()
  store.applyPlaces('batch')
  assert.ok(page.locked.value && editor.start().aborted && !saved.aborted)
  tick(250)
  const pending = list()
  store.applyPlaces('batch', [{ id: 'a', locationName: '回执' }])
  await pending.respond([{ id: 'a', locationName: '最新' }])
  assert.equal(editor.start(), saved)
  assert.equal(store.items[0].locationName, '最新')
  store.applyPlaces('batch')
  tick(500)
  assert.equal(requests.length, 0)
  assert.equal(page.locked.value, false)
})
