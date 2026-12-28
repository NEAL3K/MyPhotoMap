import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia } from 'pinia'
import { effectScope } from 'vue'
import { usePhotosStore, type PlaceGroup, type PlaceGroupSummary } from '../../web/src/stores/photos'
import { readAfterLookup, watchPlaceLookups } from '../../web/src/components/gallery/place/lookupRefresh'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const row = (id: number, firstPhotoId: string) => ({ id, firstPhotoId, incomplete: true }) as PlaceGroupSummary
const group = (name: string, photo = 'a') => ({ id: 1, name, incomplete: false, candidates: [], photos: [{ id: photo }] }) as PlaceGroup

test('重试 A 后留在 B、切回 A 或重开窗口，只同步当前库，重读不再查询地图', async t => {
  const store = usePhotosStore(createPinia())
  const scope = effectScope()
  t.after(() => scope.stop())
  let rows = [row(1, 'a'), row(2, 'b')]
  let current = 1
  let detail = ''
  let calls = 0
  const reads: ReturnType<typeof deferred<PlaceGroup>>[] = []
  const posts: ReturnType<typeof deferred<Response>>[] = []
  t.mock.method(globalThis, 'fetch', (_: string, options?: RequestInit) => {
    assert.equal(options?.method, 'POST')
    calls++
    const request = deferred<Response>()
    posts.push(request)
    return request.promise
  })
  t.mock.method(store, 'fetchPlaceGroup', (id: number) => {
    assert.equal(id, 1)
    const read = deferred<PlaceGroup>()
    reads.push(read)
    return read.promise
  })
  scope.run(() => watchPlaceLookups(store, id => rows.find(r => r.id === id), g => {
    rows[0] = { ...rows[0], incomplete: g.incomplete }
    if (current === g.id) detail = g.name!
  }))
  const a = store.regeocodePlaceGroup(1)
  current = 2
  posts[0].resolve(Response.json(group('旧响应')))
  await a
  reads[0].resolve(group('当前组'))
  await tick()
  assert.deepEqual([detail, rows.filter(r => r.incomplete).length], ['', 1])

  current = 1
  const retry = store.regeocodePlaceGroup(1)
  current = 2
  await tick()
  current = 1
  posts[1].resolve(Response.json(group('旧名字')))
  await retry
  const newer = store.regeocodePlaceGroup(1)
  posts[2].resolve(Response.json(group('新名字')))
  await newer
  reads[2].resolve(group('最新'))
  await tick()
  reads[1].resolve(group('迟到的读取'))
  await tick()
  assert.equal(detail, '最新')

  const late = store.regeocodePlaceGroup(1)
  posts[3].resolve(Response.json(group('旧库')))
  await late
  rows = [row(1, 'x')]
  reads[3].resolve(group('旧库'))
  await tick()
  assert.equal(detail, '最新')
  const reopened = store.regeocodePlaceGroup(1)
  rows = [row(1, 'x')]
  posts[4].resolve(Response.json(group('旧库')))
  await reopened
  reads[4].resolve(group('新库', 'x'))
  await tick()
  assert.equal(detail, '新库')
  const same = store.regeocodePlaceGroup(1, g => {
    detail = g.name!
    return true
  })
  posts[5].resolve(Response.json(group('原窗口', 'x')))
  await same
  assert.equal(detail, '原窗口')
  assert.equal(reads.length, 5)
  assert.equal(calls, 6)
})

test('读取和重试交错时丢弃旧快照，离开后不补读', async () => {
  const store = usePhotosStore(createPinia())
  for (const active of [true, false]) {
    const first = deferred<string>()
    let reads = 0
    const loading = readAfterLookup(store, async () => ++reads === 1 ? first.promise : '新', () => active)
    store.placeLookup = { id: 1 }
    first.resolve('旧')
    assert.equal(await loading, active ? '新' : '旧')
    assert.equal(reads, active ? 2 : 1)
  }
})
