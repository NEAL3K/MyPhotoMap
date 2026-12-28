import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick } from 'vue'
import { useGalleryResults } from '../../web/src/components/gallery/useGalleryResults'
import { usePhotosStore } from '../../web/src/stores/photos'
import { decodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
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
    respond: (data: unknown, status?: number) => Promise<void>
  }[] = []
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) =>
    new Promise<Response>(resolve => {
      requests.push({
        url, signal: init?.signal, filter: init?.body && JSON.parse(String(init.body)).filter,
        async respond(data, status = 200) {
          resolve(Response.json(data, { status }))
          await setImmediate()
        },
      })
    }))
  const scope = effectScope()
  const page = scope.run(() => useGalleryResults(store, initial, () => false))!
  t.after(() => scope.stop())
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

test('数据版本变化作废旧图、匹配和计数，局部修改在退出查看器后重新筛选', async t => {
  const { page, store, ids, pair } = setup(t, { edited: true })
  const first = pair()
  await first.query.respond({ total: 1, ids: ['a'] })
  page.viewerPhotoId.value = 'a'
  store.applyMark({ id: 'a', isFinal: 0, portfolioPick: -1 })
  assert.deepEqual(ids(), ['a'])
  page.viewerPhotoId.value = null
  await nextTick()
  assert.deepEqual(ids(), [])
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

for (const status of [403, 503]) {
  test('全量刷新失败后清空条件也不重新露出旧图，重新读取成功可恢复（' + status + '）', async t => {
    const { page, store, ids, pair, list } = setup(t, { edited: true })
    await pair().query.respond({ total: 1, ids: ['a'] })
    page.viewerPhotoId.value = 'a'
    const earlier = store.fetchAll()
    const first = list()
    const later = store.fetchAll()
    await list().respond({}, status)
    await later
    assert.equal(store.listState, 'failed')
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

test('整库刷新通知一到就失效，静默读取失败也不能继续展示', async t => {
  const { page, store, ids, tick, list } = setup(t)
  page.viewerPhotoId.value = 'a'
  store.reload()
  assert.equal(page.viewerPhotoId.value, null)
  assert.deepEqual(ids(), [])
  tick(250)
  await list().respond({}, 503)
  assert.equal(store.listState, 'failed')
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
  assert.equal(store.listState, 'failed')
  assert.equal(page.zero.value, false)
  const retry = store.fetchAll()
  await list().respond([{ id: 'c' }])
  await retry
  const next = pair()
  assert.equal(next.query.filter?.edited, false)
  await next.query.respond({ total: 1, ids: ['c'] })
  assert.deepEqual(ids(), ['c'])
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
