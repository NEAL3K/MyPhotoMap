import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { createPinia, setActivePinia } from 'pinia'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'
import { effectScope, shallowRef } from 'vue'
import { useFilterFields, useViewerDetails } from '../../web/src/composables/photoFields'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import { dayPlaceLabel } from '../../web/src/utils/dayPlaceLabel'
import { fileNameOf, folderLabel, compareFacts } from '../../web/src/utils/compareApi'
import { onlyFile } from '../../web/src/utils/trashFiles'
import { useTempHome } from './helpers'

test('排版索引按拍摄时间和入库顺序排列，不预读详情，打星后只合并改动', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { prepareDB, getDB } = await import('../src/db')
  const { photoIndex, invalidatePhotoIndex } = await import('../src/services/photoIndex')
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
  db.prepare("UPDATE photos SET city='上海',country='中国',fileSize=123456,software='Editor',thumbnailUrl='/sample',originalUrl='/sample',scanRoot='example' WHERE id='a'").run()
  db.prepare("UPDATE photos SET locationName='外滩',storageKey='example/2024/a.jpg' WHERE id='a'").run()
  db.prepare("UPDATE photos SET locationName='园林',city='苏州' WHERE id='b'").run()
  const writes = () => db.prepare('SELECT total_changes()').pluck().get()
  // 模拟准备期间表不可读。两个窗口共享失败，修复后下一次读取可重新建立。
  db.exec('ALTER TABLE pick_sources RENAME TO hidden_sources')
  try {
    const failed = photoIndex()
    assert.equal(photoIndex(), failed)
    await assert.rejects(failed, /pick_sources/)
  } finally {
    db.exec('ALTER TABLE hidden_sources RENAME TO pick_sources')
  }
  const before = writes()
  const index = await photoIndex()
  assert.equal(writes(), before + 2)
  assert.equal(await photoIndex(), index)
  assert.ok(!('body' in index))
  const { columns, rows } = JSON.parse(gunzipSync(index.compressed).toString())
  assert.deepEqual(rows.map((row: unknown[]) => row[columns.indexOf('id')]), ['c', 'b', 'a'])
  for (const field of ['exif', 'storageKey', 'thumbhash', 'editReasons', 'cameraName']) assert.ok(!columns.includes(field))
  assert.ok(!gunzipSync(index.compressed).includes('fixture'))
  assert.deepEqual(rows[1][columns.indexOf('userTags')], ['example'])
  db.prepare("UPDATE photos SET rating=5 WHERE id='b'").run()
  broadcastEvent({ type: 'albums-changed', photos: [{ id: 'b', rating: 5 }] })
  const changed = await photoIndex()
  assert.deepEqual(JSON.parse(gunzipSync(changed.compressed).toString()).marks, [{ id: 'b', rating: 5 }])
  assert.ok(!('body' in changed))
  assert.deepEqual(JSON.parse(gunzipSync(changed.compressed).toString()).rows, rows)
  assert.equal(await photoIndex(), changed)
  setActivePinia(createPinia())
  const store = usePhotosStore()
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('X-PhotoMap-Layout'), '1')
    return new Response(gunzipSync(changed.compressed).toString(), { headers: { 'X-PhotoMap-Database': changed.databaseId } })
  })
  await store.fetchAll()
  mock.mock.restore()
  assert.equal(store.items[1].rating, 5)
  assert.equal(store.items[2].originalUrl, '/sample')
  assert.equal(store.items[2].scanRoot, 'example')
  assert.equal(store.items[2].city, '上海')
  assert.equal(store.items[2].country, '中国')

  assert.equal(dayPlaceLabel(store.items), '上海 · 苏州')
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
    assert.deepEqual(await layout.json(), JSON.parse(gunzipSync(changed.compressed).toString()))
    assert.deepEqual(await (await fetch(base + '?ids=', { headers: { 'X-PhotoMap-Layout': '1' } })).json(), [])
    for (const scope of ['card', 'filter', 'track', 'pick', 'link', 'compare']) {
      const response = await fetch(base + '/fields', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['a'], scope }) })
      const result = await response.json() as Record<string, unknown>[]
      assert.deepEqual(result.map(p => p.id), ['a'])
      assert.ok(!('exif' in result[0]))
      if (scope === 'compare') {
        const p = { ...store.items[2], ...result[0] }
        assert.equal(fileNameOf(p), 'a.jpg')
        assert.equal(folderLabel(p), 'example / 2024')
        assert.equal(onlyFile(p), 'JPG')
        assert.ok(compareFacts(p).some(f => f.includes('KB')))
        assert.equal(result[0].fileSize, 123456)
      }
      if (scope === 'link') assert.equal(result[0].software, 'Editor')
      if (scope === 'filter') assert.equal(result[0].cameraName, 'fixture')
    }
    // 清掉内存后复用磁盘索引，检查实际详情请求的查询计划。
    invalidatePhotoIndex()
    await photoIndex()
    const token = () => db.prepare('SELECT token FROM gallery_layout WHERE body IS NOT NULL').pluck().get()
    const saved = token()
    assert.ok(saved)
    invalidatePhotoIndex()
    await photoIndex()
    assert.equal(token(), saved)
    const statements = t.mock.method(db, 'prepare')
    const details = await (await fetch(base + '?ids=a')).json() as { id: string; exif: string; editedPhotoIds: string[] }[]
    const sql = statements.mock.calls.map(call => String(call.arguments[0])).find(q => q.startsWith('SELECT id, originalPhotoId FROM photos'))
    statements.mock.restore()
    assert.ok(sql)
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all('["a"]') as { detail: string }[]
    assert.ok(plan.some(row => /SEARCH photos USING INDEX idx_photos_originalPhotoId/.test(row.detail)))
    assert.ok(!plan.some(row => /SCAN photos/.test(row.detail)))
    assert.deepEqual(details.map(p => p.id), ['a'])
    assert.equal(JSON.parse(details[0].exif).Model, 'fixture')
    assert.deepEqual(details[0].editedPhotoIds, ['b', 'c'])
  } finally { server.close() }

  db.prepare("UPDATE photos SET thumbnailUrl='/fresh' WHERE id='a'").run()
  broadcastEvent({ type: 'task', task: { kind: 'thumb', status: 'done', id: 'thumb', target: null,
    cancelling: false, processed: 1, total: 1, createdAt: '', startedAt: null, finishedAt: null } })
  const fresh = JSON.parse(gunzipSync((await photoIndex()).compressed).toString())
  assert.equal(fresh.rows[2][columns.indexOf('thumbnailUrl')], '/fresh')
  const { notePreviewChange } = await import('../src/services/screenPreview')
  db.prepare("UPDATE photos SET previewUrl='/screen/fresh' WHERE id='a'").run()
  notePreviewChange()
  const preview = JSON.parse(gunzipSync((await photoIndex()).compressed).toString())
  assert.equal(preview.rows[2][columns.indexOf('previewUrl')], '/screen/fresh')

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
  assert.equal(writes(), after + 2)
  const updated = JSON.parse(gunzipSync(rebuilt.compressed).toString())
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
  usePhotosStore().layoutRevision++
  assert.equal(photo.value?.exif?.ISO, 200)
  assert.equal(pending.value, false)
  await send('first', '{"ISO":400}')
  assert.equal(photo.value?.exif?.ISO, 400)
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

test('成员并发删除不阻止其他成员完成筛选补读', async t => {
  setActivePinia(createPinia())
  usePhotosStore().databaseId = 'sample'
  const items: Photo[] = ['a', 'gone'].map(id => ({ id, layoutOnly: true }))
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ id: 'a', cameraName: 'Example' }],
    { headers: { 'X-PhotoMap-Database': 'sample' } }))
  const scope = effectScope()
  t.after(() => scope.stop())
  const status = scope.run(() => useFilterFields(() => items))!
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(status.failed.value, false)
  assert.equal(status.loading.value, false)
  assert.equal(items[0].cameraName, 'Example')
})
