import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, it } from 'node:test'
import express from 'express'
import WebSocket from 'ws'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { usePhotosStore } from '../../web/src/stores/photos'
import { viewerPlaceEditor } from '../../web/src/components/gallery/place/placeWrites'
import { createFavorite, deleteFavorite, fillPlaces, restoreFill } from '../../web/src/utils/placesApi'
import { useTempHome } from './helpers'

/** 改地名、改成片文件夹等之后会发通知；高像素预览「关闭」后，已有的预览在各接口里照常给出 */
const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { broadcastLibraryChanged, initWebSocketServer } = await import('../src/services/websocket')
const { photosRouter } = await import('../src/routes/photos')
const { configRouter } = await import('../src/routes/config')
const { placesRouter } = await import('../src/routes/places')
const { librariesRouter } = await import('../src/routes/libraries')
const { setPreviewMode } = await import('../src/services/librarySettings')
const { createAlbum, listAlbumPhotos, listLoosePhotos, previewFilter } = await import('../src/services/albums')
const { queryPhotos } = await import('../src/services/photoQuery')
const { ensureScreenPreview, screenPreviewPath } = await import('../src/services/screenPreview')
const { acquireTileSource, TileError } = await import('../src/services/tiles')
const { screenPreviewFileName } = await import('../src/utils/cacheNames')
const { getToken } = await import('../src/services/runtime')

prepareDB()
const db = getDB()

const app = express()
app.use(express.json({ limit: '5mb' }))
app.use('/api/photos', photosRouter)
app.use('/api/config', configRouter)
app.use('/api/places', placesRouter)
app.use('/api/libraries', librariesRouter)
const server = createServer(app)
initWebSocketServer(server)

let base = ''
let ws: WebSocket
let events: any[] = []

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  base = `http://127.0.0.1:${port}`
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`)
  ws.on('message', (data) => events.push(JSON.parse(String(data))))
  await new Promise((resolve) => ws.once('message', resolve))
})

after(async () => {
  ws.close()
  server.closeAllConnections()
  server.close()
  await home.cleanup()
})

async function call(method: string, url: string, body?: unknown) {
  events = []
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken(), Authorization: `Bearer ${getToken()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json: any = await res.json()
  await new Promise((r) => setTimeout(r, 60))
  return { status: res.status, json }
}
const changed = () => events.filter((e) => e.type === 'photos-changed')

const PHOTO = `INSERT INTO photos (id, storageKey, scanRoot, width, height, mimeType, previewKey, previewUrl, previewSize, placeGroupId, dateTaken, isEdited)
  VALUES (@id, @storageKey, @scanRoot, 6000, 4000, 'image/jpeg', @previewKey, @previewUrl, @previewSize, @placeGroupId, '2025-01-01T10:00:00.000', @isEdited)`

function seed(id: string, over: Record<string, unknown> = {}) {
  db.prepare(PHOTO).run({ id, storageKey: `/lib/x/${id}.jpg`, scanRoot: '/lib/x', previewKey: null, previewUrl: null, previewSize: null, placeGroupId: null, isEdited: 1, ...over })
}

beforeEach(() => {
  db.exec('DELETE FROM album_photos; DELETE FROM albums; DELETE FROM photos; DELETE FROM place_groups; DELETE FROM settings')
})

describe('改动后发出通知', () => {
  it('移除图库、换位置或重置时明确通知前端作废旧照片', { timeout: 3000 }, async () => {
    const received = new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))))
    broadcastLibraryChanged()
    assert.deepEqual(JSON.parse(await received), { type: 'photos-changed', invalidated: true })
  })

  it('改地名：通知带上改后的地名，和接口返回是同一个编号', async () => {
    db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, autoName) VALUES (1, 0, 0, 0, 0, \'公园\')').run()
    seed('a', { placeGroupId: 1 })
    const r = await call('PUT', '/api/photos/a/place', { scope: 'group', name: '花园' })
    assert.equal(r.status, 200)
    assert.equal(changed().length, 1)
    assert.ok(r.json.rev)
    assert.equal(changed()[0].rev, r.json.rev)
    assert.deepEqual(changed()[0].photos.map((p: any) => [p.id, p.locationName, p.placeOverride]), [['a', '花园', null]])
  })

  it('按勾选改名：只通知选中的照片，全选清掉单张名并返回更新后的地点组', async () => {
    db.prepare("INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, autoName) VALUES (1, 0, 0, 0, 0, '公园')").run()
    seed('a', { placeGroupId: 1 })
    seed('b', { placeGroupId: 1 })
    const url = '/api/photos/a/place'
    const some = await call('PUT', url, { scope: 'selection', name: '花园', photoIds: ['a'] })
    assert.equal(some.status, 200)
    assert.deepEqual(some.json.updated.map((p: any) => p.id), ['a'])
    const all = await call('PUT', url, { scope: 'selection', name: '东门', photoIds: ['a', 'b'] })
    assert.equal(all.status, 200)
    assert.equal(all.json.group.name, '东门')
    assert.deepEqual(all.json.group.namedRows.map((r: any) => [r.name, r.photoCount]), [['东门', 2]])
    assert.deepEqual(changed().at(-1).photos.map((p: any) => [p.id, p.locationName, p.placeOverride]), [['a', '东门', null], ['b', '东门', null]])
  })

  for (const count of [500, 501]) for (const first of ['广播', '回执']) {
    it(`填地点、常用地点及撤销 ${count} 张，${first}先到时重读不丢回执`, { timeout: 15000 }, async t => {
      const ids = Array.from({ length: count }, (_, i) => String(i))
      db.transaction(() => ids.forEach(id => seed(id)))()
      setActivePinia(createPinia())
      const store = usePhotosStore()
      store.items = (await call('GET', '/api/photos')).json
      const scope = effectScope()
      t.after(() => scope.stop())
      const editor = scope.run(() => viewerPlaceEditor(
        () => store.writesInvalid, () => ids[0], () => store.refreshing || store.writesInvalid,
      ))!
      const signal = editor.start()
      const send = globalThis.fetch
      let release: () => void
      let reading: Promise<void> | undefined
      const reload = t.mock.method(store, 'reload', () => { reading = store.load() })
      // 真实 HTTP 写入和 WebSocket 通知。控制交给前端的次序，整库读取等回执到达才完成。
      const deliver = () => {
        assert.equal(changed().length, 1)
        const event = changed()[0]
        assert.ok(event.rev)
        assert.equal(event.photos?.length, count === 500 ? 500 : undefined)
        store.applyPlaces(event.rev, event.photos)
      }
      t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        if (url === '/api/photos') {
          await new Promise<void>(resolve => { release = resolve })
          return send(base + url)
        }
        events = []
        const received = new Promise<void>(resolve => {
          const handler = (data: WebSocket.RawData) => {
            if (JSON.parse(String(data)).type !== 'photos-changed') return
            ws.off('message', handler)
            resolve()
          }
          ws.on('message', handler)
        })
        const res = await send(base + url, init)
        assert.equal(res.status, 200)
        await received
        assert.equal((await res.clone().json()).rev, changed()[0].rev)
        if (first === '广播') deliver()
        return res
      })
      async function check(name: string | null, step: number) {
        if (first === '回执') deliver()
        if (reading) {
          assert.equal(editor.start().aborted, true)
          assert.equal(signal.aborted, false)
          release()
          await reading
        }
        assert.equal(reload.mock.callCount(), count === 501 && first === '广播' ? step : 0)
        assert.equal(editor.start(), signal)
        assert.equal(store.items.length, count)
        assert.ok(store.items.every(p => p.locationName === name))
      }
      const place = { name: '湖边', lat: 1, lng: 2, groupId: null, city: null, country: null }
      const result = await fillPlaces([{ photoIds: ids, place }], signal)
      assert.equal(result.previous.length, count)
      await check('湖边', 1)
      const favorite = { name: '花园', lat: 1, lng: 2, radius: 200 }
      const added = await createFavorite(favorite, signal)
      await check('花园', 2)
      await deleteFavorite(added.favorite!.id, signal)
      await check('湖边', 3)
      await restoreFill(result.previous, signal)
      await check(null, 4)
    })
  }

  it('改成片文件夹完成匹配后清除待办并通知页面', async () => {
    const { matchingPending } = await import('../src/services/scanMatching')
    assert.equal(matchingPending(), false)
    seed('a')
    const r = await call('PUT', '/api/config/edited-folders', { folders: ['out'] })
    assert.equal(r.status, 200)
    assert.equal(matchingPending(), false)
    assert.deepEqual(r.json.summary, { total: 1, edited: 0, paired: 0, byReason: {} })
    assert.equal(changed().length, 1)
  })

  it('改成片文件夹后不用扫描，连拍就会改选同一次快门的原片', async () => {
    seed('a', { storageKey: '/lib/x/out/a.jpg', isEdited: 0 })
    seed('b', { isEdited: 0 })
    seed('c', { isEdited: 0 })
    db.exec("UPDATE photos SET title=id, burstUuid='burst', fileSize=100, subSecTimeOriginal=CASE id WHEN 'c' THEN '200' ELSE '100' END")
    const { recomputeSequenceGroups } = await import('../src/services/sequenceGroups')
    recomputeSequenceGroups()
    const members = () => db.prepare('SELECT id FROM photos WHERE seqGroupId IS NOT NULL ORDER BY seqIndex').pluck().all()
    assert.deepEqual(members(), ['a', 'c'])
    const r = await call('PUT', '/api/config/edited-folders', { folders: ['out'] })
    assert.equal(r.status, 200)
    assert.deepEqual(members(), ['b', 'c'])
    assert.equal(changed().length, 1)
  })

  it('重新获取地名', async () => {
    db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng) VALUES (1, 35, 139, 35, 139)').run()
    seed('a', { placeGroupId: 1 })
    await call('POST', '/api/places/groups/1/regeocode') // 没有密钥，查询会失败，但可能已写入部分结果，照样通知
    assert.equal(changed().length, 1)
  })

  it('清除自动地名', async () => {
    db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, autoName) VALUES (1, 0, 0, 0, 0, \'公园\')').run()
    seed('a', { placeGroupId: 1 })
    const r = await call('POST', '/api/libraries/geocode/clear-auto', { root: '/lib/x' })
    assert.equal(r.status, 200)
    assert.equal(changed().length, 1)
  })

  it('改高像素预览方式', async () => {
    seed('a')
    const r = await call('PUT', '/api/libraries/preview-mode', { root: '/lib/x', mode: 'off' })
    assert.equal(r.status, 200)
    assert.equal(changed().length, 1)
  })
})

describe('高像素预览「关闭」后', () => {
  const fileUrl = '/screen/has.jpg?v=1'
  beforeEach(() => {
    seed('has', { previewKey: screenPreviewFileName('has'), previewUrl: fileUrl, previewSize: 10 })
    seed('none')
    fs.mkdirSync(path.dirname(screenPreviewPath('x')), { recursive: true })
    fs.writeFileSync(screenPreviewPath(screenPreviewFileName('has')), 'jpg')
    setPreviewMode('/lib/x', 'off')
  })

  const urls = (rows: { id: string; previewUrl?: string | null }[]) => Object.fromEntries(rows.map((r) => [r.id, r.previewUrl ?? null]))
  const expected = { has: fileUrl, none: null }

  it('照片列表、按 id 读取、单张读取', async () => {
    assert.deepEqual(urls((await call('GET', '/api/photos')).json), expected)
    assert.deepEqual(urls((await call('GET', '/api/photos?ids=has,none')).json), expected)
    assert.equal((await call('GET', '/api/photos/has')).json.previewUrl, fileUrl)
  })

  it('查询、相册、散页、相册预览取样', () => {
    assert.deepEqual(urls(queryPhotos({}).photos), expected)
    assert.deepEqual(urls(listLoosePhotos().photos), expected)
    assert.deepEqual(urls(previewFilter({ filter: { dateFrom: '2025-01-01' } }).sample), expected)
    const album = createAlbum({ name: 'a', filter: { dateFrom: '2025-01-01' } })
    assert.deepEqual(urls(listAlbumPhotos(album.id).photos), expected)
  })

  it('现场生成接口：已有文件照样给出，没有的不生成（force 也不生成）', async () => {
    const has = await ensureScreenPreview('has')
    assert.equal(has.status, 'exists')
    assert.equal((await ensureScreenPreview('none')).status, 'not-needed')
    assert.equal((await ensureScreenPreview('has', { force: true })).status, 'not-needed')
  })

  it('放大：已有预览的照片仍可按小块读取，没有预览的直接用原图', async () => {
    await assert.rejects(acquireTileSource('none'), (e: unknown) => e instanceof TileError && /直接用原图/.test(e.message))
    // 原图文件不存在：能走到读原图这一步说明没有因为「关闭」被拒绝
    await assert.rejects(acquireTileSource('has'), /原图文件不存在/)
  })
})

describe('填地点同时整理了其他照片', () => {
  const fill = (place: object | null) => call('POST', '/api/places/fill', { items: [{ photoIds: ['m'], place }] })
  function checkRefresh(r: { status: number; json: any }) {
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.updated.map((p: any) => p.id), ['m'])
    assert.equal(changed()[0].rev, r.json.rev)
    assert.deepEqual(changed()[0].photos.map((p: any) => p.id), ['m'])
    assert.deepEqual(changed().slice(1), [{ type: 'photos-changed' }])
  }
  const name = (id: string) => db.prepare('SELECT locationName FROM photos WHERE id=?').pluck().get(id)

  it('上轮越界成员随无关填写换组时也刷新发起窗口', async () => {
    const { settlePlaces } = await import('../src/services/places')
    for (const id of ['a', 'b', 'c', 'm']) seed(id)
    db.exec("UPDATE photos SET latitude=1,longitude=2 WHERE id<>'m'")
    settlePlaces()
    db.exec("UPDATE place_groups SET autoName='湖边'; UPDATE photos SET latitude=CASE WHEN id='a' THEN 0.997 ELSE 1.003 END WHERE id<>'m'")
    settlePlaces()
    assert.equal(name('a'), '湖边')
    checkRefresh(await fill({ name: '山上' }))
    assert.equal(name('a'), null)
  })

  it('并入未查过的组时，带来的地名同时刷新原有成员', async () => {
    db.exec(`INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng,autoName,geocodedAt) VALUES
      (1,1.001,2,1.001,2,'湖边','2025-01-01'),(2,1,2,1,2,NULL,NULL)`)
    seed('source', { placeGroupId: 1 })
    seed('x', { placeGroupId: 2 })
    seed('m')
    db.exec("UPDATE photos SET latitude=CASE id WHEN 'x' THEN 1 ELSE 1.001 END,longitude=2 WHERE id<>'m'")
    const { settlePlaces } = await import('../src/services/places')
    settlePlaces()
    db.exec("UPDATE place_groups SET startTime=NULL,endTime=NULL WHERE id=1")
    assert.equal(name('x'), null)
    checkRefresh(await fill({ lat: 1, lng: 2, groupId: 1 }))
    assert.equal(name('x'), '湖边')
  })

  for (const action of ['撤销', '清除']) {
    it(action + '后同轮越界并入新组的其他成员立即接回组名', async () => {
      const { settlePlaces } = await import('../src/services/places')
      for (const id of ['a', 'b', 'c', 'm']) seed(id)
      db.exec('UPDATE photos SET latitude=1,longitude=2')
      settlePlaces()
      db.exec("UPDATE place_groups SET autoName='湖边',city='湖城'; UPDATE photos SET latitude=CASE WHEN id IN ('a','m') THEN 0.997 ELSE 1.003 END")
      settlePlaces()
      const r = await fill({ lat: 3, lng: 4 })
      assert.equal(r.status, 200)
      assert.equal(name('a'), '湖边')
      assert.deepEqual(db.prepare('SELECT id FROM place_pending').pluck().all(), ['a'])
      checkRefresh(action === '撤销' ? await call('POST', '/api/places/fill/restore', { previous: r.json.previous }) : await fill(null))
      assert.equal(name('a'), '湖边')
      assert.equal(db.prepare("SELECT city FROM photos WHERE id='a'").pluck().get(), '湖城')
    })
  }
})

it('同时保存两次成片文件夹，各自返回对应张数', async () => {
  for (let i = 0; i < 800; i++) seed(String(i), { storageKey: `/lib/x/${i < 100 ? 'aaa' : 'bbb'}/${i}.jpg` })
  const results = await Promise.all(['aaa', 'bbb'].map(folder => call('PUT', '/api/config/edited-folders', { folders: [folder] })))
  assert.deepEqual(results.map(r => [r.json.folders, r.json.summary.edited]), [[['aaa'], 100], [['bbb'], 700]])
  assert.equal(changed().length, 2)
})

it('成片文件夹已保存但匹配失败时保留设置和待办，仍通知并可补算', async () => {
  const { getEditedFolders } = await import('../src/services/editDetection')
  const { matchingPending, settleMatching } = await import('../src/services/scanMatching')
  seed('a', { storageKey: '/lib/x/out/a.jpg', isEdited: 0 })
  db.exec("CREATE TEMP TRIGGER reject_edit BEFORE UPDATE OF isEdited ON photos BEGIN SELECT RAISE(ABORT,'failure'); END")
  try {
    const result = await call('PUT', '/api/config/edited-folders', { folders: ['out'] })
    assert.equal(result.status, 200)
    assert.deepEqual(result.json, { folders: ['out'], pending: true })
    assert.deepEqual(getEditedFolders(), ['out'])
    assert.ok(matchingPending())
    assert.equal(changed().length, 1)
  } finally {
    db.exec('DROP TRIGGER reject_edit')
  }
  await settleMatching()
  assert.equal(matchingPending(), false)
  assert.equal(db.prepare('SELECT isEdited FROM photos').pluck().get(), 1)
})
