import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { createPinia, setActivePinia } from 'pinia'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'
import { effectScope, shallowRef } from 'vue'
import { useViewerDetails } from '../../web/src/composables/photoFields'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import { useTempHome } from './helpers'

test('排版索引按拍摄时间和入库顺序排列，不预读详情，打星后只合并改动', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { prepareDB, getDB } = await import('../src/db')
  const { photoIndex } = await import('../src/services/photoIndex')
  const { photosRouter } = await import('../src/routes/photos')
  const { broadcastEvent } = await import('../src/services/websocket')
  prepareDB()
  const db = getDB()
  const add = db.prepare(`INSERT INTO photos(id,storageKey,dateTaken,tzOffset,exif,userTags)
    VALUES(?,?,?,?,?,?)`)
  add.run('a', 'a.jpg', '2024-02-01T10:00:00', '+08:00', '{"Model":"fixture"}', null)
  add.run('b', 'b.jpg', '2024-02-01T03:00:00', '+00:00', null, '["example"]')
  add.run('c', 'c.jpg', '2024-02-01T03:00:00', '+00:00', null, null)
  db.prepare("UPDATE photos SET originalPhotoId='a' WHERE id IN ('b','c')").run()
  db.prepare("UPDATE photos SET thumbnailUrl='/sample',originalUrl='/sample',scanRoot='example' WHERE id='a'").run()
  const writes = () => db.prepare('SELECT total_changes()').pluck().get()
  const before = writes()
  const index = await photoIndex()
  assert.equal(writes(), before)
  assert.equal(await photoIndex(), index)
  assert.deepEqual(gunzipSync(index.compressed), index.body)
  const { columns, rows } = JSON.parse(index.body.toString())
  assert.deepEqual(rows.map((row: unknown[]) => row[columns.indexOf('id')]), ['c', 'b', 'a'])
  for (const field of ['exif', 'storageKey', 'thumbhash', 'editReasons', 'cameraName']) assert.ok(!columns.includes(field))
  assert.ok(!index.body.includes('fixture'))
  assert.deepEqual(rows[1][columns.indexOf('userTags')], ['example'])
  db.prepare("UPDATE photos SET rating=5 WHERE id='b'").run()
  broadcastEvent({ type: 'albums-changed', photos: [{ id: 'b', rating: 5 }] })
  const changed = await photoIndex()
  assert.deepEqual(JSON.parse(changed.body.toString()).marks, [{ id: 'b', rating: 5 }])
  assert.deepEqual(gunzipSync(changed.compressed), changed.body)
  assert.deepEqual(JSON.parse(changed.body.toString()).rows, rows)
  assert.equal(await photoIndex(), changed)
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('X-PhotoMap-Layout'), '1')
    return new Response(changed.body.toString(), { headers: { 'X-PhotoMap-Database': changed.databaseId } })
  })
  await store.fetchAll()
  mock.mock.restore()
  assert.equal(store.items[1].rating, 5)
  assert.equal(store.items[2].originalUrl, '/sample')
  assert.equal(store.items[2].scanRoot, 'example')

  const app = express()
  app.use(express.json())
  app.use('/api/photos', photosRouter)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const base = 'http://127.0.0.1:' + addr.port + '/api/photos'
    const layout = await fetch(base, { headers: { 'X-PhotoMap-Layout': '1' } })
    assert.deepEqual(await layout.json(), JSON.parse(changed.body.toString()))
    for (const scope of ['card', 'filter', 'track', 'pick']) {
      const response = await fetch(base + '/fields', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['a'], scope }) })
      const result = await response.json() as Record<string, unknown>[]
      assert.deepEqual(result.map(p => p.id), ['a'])
      assert.ok(!('exif' in result[0]))
      if (scope === 'filter') assert.equal(result[0].cameraName, 'fixture')
    }
    const details = await (await fetch(base + '?ids=a')).json() as { id: string; exif: string; editedPhotoIds: string[] }[]
    assert.deepEqual(details.map(p => p.id), ['a'])
    assert.equal(JSON.parse(details[0].exif).Model, 'fixture')
    assert.deepEqual(details[0].editedPhotoIds, ['b', 'c'])
  } finally { server.close() }

  // 跨过分页边界，准备到一半又有照片移除和新增，等待中的请求也必须拿到新快照。
  db.transaction(() => {
    for (let i = 0; i < 512; i++) add.run('sample-' + i, i + '.jpg', null, null, null, null)
  })()
  broadcastEvent({ type: 'photos-changed' })
  const building = photoIndex()
  await new Promise<void>(resolve => setImmediate(resolve))
  db.prepare("DELETE FROM photos WHERE id='c'").run()
  add.run('new', 'new.jpg', null, null, null, null)
  broadcastEvent({ type: 'photos-changed' })
  const after = writes()
  const rebuilt = await building
  assert.equal(await photoIndex(), rebuilt)
  assert.equal(writes(), after)
  const updated = JSON.parse(rebuilt.body.toString())
  assert.equal(updated.rows.length, 515)
  const ids = new Set(updated.rows.map((row: string[]) => row[updated.columns.indexOf('id')]))
  assert.equal(ids.size, 515)
  assert.ok(ids.has('new') && !ids.has('c'))
  assert.equal(updated.rows.find((row: string[]) => row[0] === 'b')[columns.indexOf('rating')], 5)
})

test('连续翻页忽略晚到的详情，区分无 EXIF 和读取失败', async t => {
  setActivePinia(createPinia())
  usePhotosStore().databaseId = 'sample'
  const requests = new Map<string, (res: Response) => void>()
  t.mock.method(globalThis, 'fetch', (url: string) =>
    new Promise<Response>(resolve => requests.set(url, resolve)))
  const send = async (id: string, exif: string | null, status = 200) => {
    requests.get('/api/photos?ids=' + id)!(Response.json([{ id, exif }], {
      headers: { 'X-PhotoMap-Database': 'sample' }, status,
    }))
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  const current = shallowRef<Photo>({ id: 'first', layoutOnly: true })
  const scope = effectScope()
  t.after(() => scope.stop())
  const { photo, pending, failed } = scope.run(() => useViewerDetails(() => current.value))!
  await send('first', '{"ISO":200}')
  assert.equal(photo.value?.exif?.ISO, 200)
  current.value = { id: 'late', layoutOnly: true }
  assert.equal(photo.value?.exif, undefined)
  current.value = { id: 'missing', layoutOnly: true }
  assert.equal(pending.value, true)
  await send('missing', null)
  await send('late', '{"ISO":800}')
  assert.equal(photo.value?.id, 'missing')
  assert.equal(photo.value?.exif, null)
  assert.equal(pending.value, false)
  assert.equal(failed.value, false)
  current.value = { id: 'failure', layoutOnly: true }
  await send('failure', null, 503)
  assert.equal(failed.value, true)
  assert.equal(pending.value, false)
})
