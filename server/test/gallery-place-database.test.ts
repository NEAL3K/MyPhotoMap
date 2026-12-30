import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { visibleGpxSaves } from '../../web/src/utils/gpxPhotos'
import { usePhotosStore } from '../../web/src/stores/photos'
import { createFavorite, deleteFavorite, fillPlaces, restoreFill, restoreName, updateFavorite } from '../../web/src/utils/placesApi'
import { useTempHome } from './helpers'

test('地点保存和撤销晚于清库到达，不能改写新库同路径照片和同号常用地点', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { PATHS } = await import('../src/config')
  for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    assert.ok(dir.startsWith(home.dir + path.sep))
  }
  const { getDB, prepareDB, currentDatabaseId } = await import('../src/db')
  const { resetDatabase } = await import('../src/services/reset')
  const { photosRouter } = await import('../src/routes/photos')
  const { placesRouter } = await import('../src/routes/places')
  const { setPlaceName } = await import('../src/services/places')
  const { fillPlaces: fill } = await import('../src/services/placeFill')
  const { createFavorite: favorite } = await import('../src/services/favoritePlaces')
  const point = { name: '旧地点', lat: 1, lng: 2 }
  const input = [{ photoIds: ['same'], place: { ...point, groupId: null, city: null, country: null } }]
  const seed = (name: string) => {
    const db = getDB()
    db.prepare('INSERT INTO place_groups (lat, lng, anchorLat, anchorLng, autoName) VALUES (1, 2, 1, 2, ?)').run(name)
    db.prepare("INSERT INTO photos (id, storageKey, placeGroupId, manualName) VALUES ('same', 'same.jpg', 1, ?)").run(name)
    assert.equal(favorite({ name, lat: 3, lng: 4, radius: 200 }).favorite!.id, 1)
  }
  prepareDB()
  seed('甲')
  const name = setPlaceName('same', 'photo', '旧名').previous
  const previous = fill(input).previous
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const old = store.databaseId = currentDatabaseId()!
  const signal = new AbortController().signal
  const pending = Promise.withResolvers<void>()
  const replies: number[] = []
  const headers: (string | null)[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const sent = new Headers(init.headers)
    headers.push(sent.get('X-PhotoMap-Database'))
    await pending.promise
    const photo = url.startsWith('/api/photos/')
    const req = {
      method: init.method, url: url.replace(/^\/api\/(photos|places)/, ''),
      header: (key: string) => sent.get(key) ?? undefined, body: init.body && JSON.parse(String(init.body)),
    }
    return new Promise<Response>((resolve, reject) => {
      const res = {
        code: 200, status(code: number) { this.code = code; return this },
        json(body: unknown) { replies.push(this.code); resolve(Response.json(body, { status: this.code })) },
      }
      const router = photo ? photosRouter : placesRouter
      router(req as any, res as any, reject)
    })
  })
  const writes = [
    fillPlaces(input, signal), restoreFill(previous, signal),
    fillPlaces(input, store.bindPlaceWrite(), [{ id: 'same', dateTaken: '2032-03-15T09:01:00.000', tzOffset: null, tzInferred: null }]),
    store.setPlace('same', 'selection', '旧名', ['same'], signal), restoreName(name, signal),
    createFavorite({ ...point, radius: 200 }, signal), updateFavorite(1, { name: '改名' }, signal), deleteFavorite(1, signal),
  ]
  assert.equal(headers.length, writes.length)
  assert.equal((await resetDatabase()).success, true)
  seed('乙')
  store.databaseId = currentDatabaseId()!
  assert.notEqual(store.databaseId, old)
  const db = getDB()
  const snapshot = () => ['photos', 'place_groups', 'favorite_places'].map(table => db.prepare('SELECT * FROM ' + table).all())
  const before = snapshot()
  pending.resolve()
  const result = await Promise.allSettled(writes)
  assert.deepEqual(replies, Array(writes.length).fill(412))
  assert.deepEqual(headers, Array(writes.length).fill(old))
  assert.ok(result.every(r => r.status === 'rejected'))
  await assert.rejects(fillPlaces(input, undefined, [{ id: 'same', dateTaken: '2032-03-15T09:01:00.000', tzOffset: null, tzInferred: null }]))
  assert.equal(replies.at(-1), 412)
  assert.deepEqual(snapshot(), before)
  assert.equal(store.version, 0)
  // 同库可正常提交；独立地点窗口不继承查看器的写入资格。
  await updateFavorite(1, { name: '当前' }, new AbortController().signal)
  assert.equal(headers.at(-1), store.databaseId)
  await updateFavorite(1, { name: '独立窗口' })
  assert.equal(headers.at(-1), null)
  assert.equal(db.prepare('SELECT name FROM favorite_places').pluck().get(), '独立窗口')
})

test('GPX 在查看器和独立窗口都核对照片与原库，确认前换库不能改用新库标识', async t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  assert.equal(store.bindPlaceWrite().aborted, true)
  store.databaseId = 'current'
  const items = [{ photoIds: ['a'], place: { name: null, lat: 1, lng: 2, city: null, country: null, groupId: null } }]
  const expected = [{ id: 'a', dateTaken: '2032-03-15T09:01:00.000', tzOffset: null, tzInferred: null }]
  const headers: (string | null)[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/places/fill')
    headers.push(new Headers(init.headers).get('X-PhotoMap-Database'))
    assert.deepEqual(JSON.parse(String(init.body)), { items, expected })
    return Response.json({ error: '照片有变化' }, { status: 409 })
  })
  const standalone = store.bindPlaceWrite()
  const pending = store.bindPlaceWrite()
  await assert.rejects(fillPlaces(items, store.bindPlaceWrite(new AbortController().signal), expected), /照片有变化/)
  await assert.rejects(fillPlaces(items, standalone, expected), /照片有变化/)
  store.databaseId = 'new'
  await assert.rejects(fillPlaces(items, pending, expected), { name: 'AbortError' })
  await assert.rejects(restoreFill([], standalone), { name: 'AbortError' })
  assert.deepEqual(headers, ['current', 'current'])
})

test('GPX 保存回执仅在原库核实整批位置后展示，同库移走无关照片仍可撤销', async t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const databaseId = store.databaseId = 'original'
  const updated = [{ id: 'a', geoLat: 1, geoLng: 2, manualLat: 1, manualName: null, placeOverride: null,
    city: null, country: null, locationName: null, placeGroupId: 1, placeOriginalName: null }]
  const controller = new AbortController()
  const saves = [{ databaseId, signal: store.bindPlaceWrite(controller.signal), updated, trackId: 1, previous: [] }]
  const visible = () => visibleGpxSaves(store, saves).length
  store.items = [...updated, { id: 'other' }]
  assert.equal(visible(), 1)
  store.invalidateLibrary()
  assert.equal(visible(), 0)
  let id = databaseId
  t.mock.method(globalThis, 'fetch', async () => Response.json(updated, { headers: { 'X-PhotoMap-Database': id } }))
  await store.fetchAll()
  assert.equal(visible(), 1)
  store.items[0].geoLng = 3
  assert.equal(visible(), 0)
  id = 'replacement'
  await store.fetchAll()
  assert.equal(visible(), 0) // 新库里即使照片和位置完全相同也不显示
  id = databaseId
  controller.abort()
  await store.fetchAll()
  assert.equal(visible(), 0)
})

test('地点写入早于重置通知返回 412，只核实一次图库，旧操作不能用新库身份再发', async t => {
  setActivePinia(createPinia())
  const store = usePhotosStore()
  store.databaseId = 'old'
  store.items = [{ id: 'same' }]
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    urls.push(url)
    if (url === '/api/photos') return Response.json([{ id: 'same' }], { headers: { 'X-PhotoMap-Database': 'new' } })
    assert.equal(new Headers(init.headers).get('X-PhotoMap-Database'), 'old')
    return Response.json({ error: '已重置' }, { status: 412 })
  })
  const signal = new AbortController().signal
  await assert.rejects(restoreFill([], signal))
  assert.equal(store.databaseId, 'new')
  await assert.rejects(restoreFill([], signal), { name: 'AbortError' })
  assert.deepEqual(urls, ['/api/places/fill/restore', '/api/photos'])
})
