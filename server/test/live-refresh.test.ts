import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, it } from 'node:test'
import express from 'express'
import WebSocket from 'ws'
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
app.use(express.json())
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

  it('改成片文件夹', async () => {
    seed('a')
    const r = await call('PUT', '/api/config/edited-folders', { folders: ['out'] })
    assert.equal(r.status, 200)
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
