import assert from 'node:assert/strict'
import { after, before, beforeEach, it } from 'node:test'
import { createServer } from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { useTempHome } from './helpers'
import { MAX_RESULT_BYTES, SAMPLE } from '../src/mcp/contract'

const home = useTempHome()
process.env.PHOTOMAP_HOME = home.dir
process.env.PHOTOMAP_DATA_DIR = home.dir
const { getToken, runtimeFile, writeRuntimeFile } = await import('../src/services/runtime')
const { prepareDB, getDB, setSetting } = await import('../src/db')
const { assistantRouter } = await import('../src/routes/assistant')
const { loopbackGuard } = await import('../src/middleware/auth')
const { createAlbum, addPhotos, removePhotos, getRow } = await import('../src/services/albums')
prepareDB()
const db = getDB()
const app = express()
let redirect = false
let redirected = 0
let calls = 0
app.use(express.json())
app.use('/api', loopbackGuard)
app.get('/health', (_req, res) => res.json({ status: 'ok', photosPath: home.dir }))
app.all('/forbidden', (_req, res) => { redirected++; res.sendStatus(403) })
app.use('/api/assistant', (_req, res, next) => {
  calls++
  if (redirect) return res.redirect(307, '/forbidden')
  next()
}, assistantRouter)
const server = createServer(app)
const entry = fileURLToPath(new URL('../cli/mcp.ts', import.meta.url))
const clients: Client[] = []
let reader: Client, editor: Client, port: number
const secret = 'private-fixture'
const hidden = [getToken(), secret, home.dir, 'storageKey', 'originalUrl', 'thumbnailUrl', 'latitude', 'locationName', 'scanRoot', 'description']
let maxBytes = 0

async function connect(write: boolean) {
  const client = new Client({ name: 'test-client', version: '1' }, {
    versionNegotiation: { mode: write ? 'legacy' : { pin: '2026-07-28' } },
  })
  clients.push(client)
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: write ? [entry, '--allow-album-writes'] : [entry],
    env: { PHOTOMAP_HOME: home.dir, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:1' },
  }))
  assert.equal(client.getNegotiatedProtocolVersion(), write ? '2025-11-25' : '2026-07-28')
  return client
}

async function invoke(client: Client, name: string, args: Record<string, unknown> = {}, error = false) {
  const result = await client.callTool({ name, arguments: args })
  const json = JSON.stringify(result)
  for (const word of hidden) assert.ok(!json.includes(word), '不应透传私密字段')
  assert.equal(Boolean(result.isError), error, json.slice(0, 240))
  assert.ok(Array.isArray(result.content) && result.content.length === 1)
  const text = result.content[0].text
  const bytes = Buffer.byteLength(text)
  maxBytes = Math.max(bytes, maxBytes)
  assert.ok(bytes <= MAX_RESULT_BYTES)
  if (error) {
    assert.ok(bytes < 256)
    return text
  }
  const data = JSON.parse(text)
  assert.equal(data.kind, name)
  if (data.items) assert.ok(data.items.length <= 20)
  if (data.sample) assert.ok(data.sample.length <= SAMPLE)
  return data
}

const read = (name: string, args?: Record<string, unknown>) => invoke(reader, name, args)
const write = (name: string, args: Record<string, unknown>) => invoke(editor, name, args)
const fail = (name: string, args: Record<string, unknown>, client = reader) => invoke(client, name, args, true)
const albumCount = () => (db.prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n

before(async () => {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(Number(process.env.MCP_TEST_PORT ?? 0), '127.0.0.1', resolve)
  })
  port = (server.address() as { port: number }).port
  reader = await connect(false)
  editor = await connect(true)
})

beforeEach(() => {
  writeRuntimeFile(port)
  db.exec('DELETE FROM albums; DELETE FROM photos')
  redirect = false
})

after(async () => {
  await Promise.all(clients.map(c => c.close()))
  server.closeAllConnections()
  server.close()
  await home.cleanup()
})

it('官方 SDK 新旧握手、启动权限、服务未运行、令牌错误、重启和重定向', async () => {
  const names = ['photo_overview', 'experiences', 'folder_list', 'photo_query', 'filter_preview', 'album_list', 'album_detail', 'album_propose']
  for (const client of clients) {
    const list = await client.listTools()
    assert.deepEqual(list.tools.map(t => t.name).sort(), (client === reader ? names : [...names, 'album_create', 'album_update']).sort())
    assert.ok(Buffer.byteLength(JSON.stringify(list)) < 64 * 1024)
    for (const tool of list.tools) assert.equal(tool.inputSchema.additionalProperties, false)
  }
  fs.unlinkSync(runtimeFile())
  assert.match(await fail('photo_query', {}), /未找到/)
  fs.writeFileSync(runtimeFile(), JSON.stringify({ token: secret, port, pid: process.pid }))
  assert.match(await fail('photo_query', {}), /身份验证/)
  assert.match(await fail('album_create', { name: '旅行', filter: { edited: true } }, editor), /身份验证/)
  writeRuntimeFile(port)
  redirect = true
  await fail('photo_query', {})
  assert.equal(redirected, 0)
  redirect = false
  assert.equal((await read('photo_query')).total, 0)
  assert.equal(albumCount(), 0)
})

it('只接收严格字段、有限分页和有效筛选，越权调用不触达运行中的服务', async () => {
  const start = calls
  for (const tool of ['album_create', 'album_update', 'album_delete', 'photo_delete', 'scan', 'settings', 'fetch', 'exec', 'constructor', secret.repeat(800)]) {
    await fail(tool, { name: '旅行', filter: { edited: true } })
  }
  for (const args of [
    { limit: 21 }, { offset: -1 }, { limit: 1.5 }, { order: 'random' }, { url: 'https://example.invalid' },
    JSON.parse('{"__proto__":{"scope":"all"}}'), { filter: JSON.parse('{"edited":true,"__proto__":{}}') },
    { filter: null }, { filter: {} }, { filter: { editted: true } }, { filter: { edited: 'false' } },
    { filter: { edited: null } }, { filter: { hasRaw: false } }, { filter: { cities: [] } }, { filter: { cities: ['  '] } },
    { filter: { folders: [home.dir] } }, { filter: { fileNames: ['../x'] } }, { filter: { dateFrom: '2026-02-30' } },
    { filter: { dateRanges: [{ from: '2026-02-01', to: '2026-02-02', x: 1 }] } },
    { filter: { cameraLenses: [{ camera: 'A', lenses: ['a'], x: 1 }] } }, { [secret.repeat(500)]: true },
  ]) await fail('photo_query', args)
  await fail('album_propose', { name: '旅行', filter: { edited: true }, execute: true })
  await fail('album_create', { name: '旅程', filter: { edited: true }, execute: true }, editor)
  await fail('album_create', { name: '旅程', filter: {}, execute: false }, editor)
  await fail('album_update', { albumId: 1, filterPatch: null }, editor)
  assert.equal(calls, start)
  for (const filter of [{ dateFrom: '2026-02-02', dateTo: '2026-02-01' }, { folders: ['0'.repeat(32)] }, { focalBands: ['wide'], focalMin: 20 }]) {
    await fail('filter_preview', { filter })
  }
  assert.equal(albumCount(), 0)
})

const gear = JSON.stringify({ Model: 'A', LensModel: 'B', Make: 'Sony', FocalLength: 35, Owner: secret })
const insert = db.prepare(`INSERT INTO photos (id, dateTaken, country, city, isEdited, exif, storageKey, scanRoot, locationName, width, height)
  VALUES (?, ?, '测试国', ?, ?, ?, ?, ?, ?, 600, 400)`)
const root = process.platform === 'win32' ? home.dir.replaceAll('\\', '/') : home.dir
function seed(i: number, day: string, city: string) {
  insert.run(secret + i, day + 'T10:00:00.000', city, i % 2, gear, root + '/sub-' + (i % 30) + '/sample' + i + '.jpg', root, secret)
}

it('拍摄日、经历、文件夹编号、多段日期、器材、非成片与预览共用 PhotoFilter', async () => {
  setSetting('residenceCities', JSON.stringify(['别处']))
  for (let i = 0; i < 60; i++) seed(i, '2025-02-0' + (i % 3 + 1), '甲城')
  const filter = {
    dateRanges: [{ from: '2025-02-01', to: '2025-02-01' }, { from: '2025-02-03', to: '2025-02-03' }],
    edited: false, countries: ['测试国'], cameraLenses: [{ camera: 'A', lenses: ['B'] }],
    focalBands: ['wide'], timeSlots: ['morning'], orientations: ['landscape'], fileNames: ['sample'],
  }
  for (const [by, key] of [['year', '2025'], ['month', '2025-02'], ['day', '2025-02-01'], ['country', '测试国'], ['city', '甲城'], ['camera', 'A'], ['lens', 'B']]) {
    const page = await read('photo_overview', { by, filter })
    assert.equal(page.photoCount, 20)
    assert.equal(page.items[0].key, key)
    assert.equal(page.total, by === 'day' ? 2 : 1)
  }
  const events = await read('experiences')
  assert.ok(events.total > 0)
  assert.equal(events.items[0].photoCount, 60)
  const folders = await read('folder_list', { limit: 2 })
  assert.equal(folders.total, 31)
  const inFolder = await read('photo_query', { filter: { folders: [folders.items[1].ref] } })
  assert.equal(inFolder.total, 2)
  assert.equal(inFolder.items[0].folder, folders.items[1].ref)
  const preview = await read('filter_preview', { filter })
  assert.equal(preview.photoCount, 20)
  assert.equal(preview.editedCount, 0)
  assert.deepEqual([preview.dateFrom, preview.dateTo], ['2025-02-01', '2025-02-03'])
  assert.equal(preview.sample.length, SAMPLE)
  const proposal = await read('album_propose', { name: '旅程', filter })
  assert.equal(proposal.photoCount, 20)
  assert.equal(proposal.previewId, undefined)
  assert.equal(albumCount(), 0)
})

it('新建和修改先试算，执行须同一变更、同一批成员，保留手动记录和未改的条件', async () => {
  for (let i = 0; i < 60; i++) seed(i, '2025-02-0' + (i % 3 + 1), '甲城')
  const args = { name: '旅行', filter: { edited: false, cities: ['甲城'] } }
  const dry = await write('album_create', args)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.photoCount, 30)
  assert.equal(albumCount(), 0)
  await fail('album_create', { ...args, name: '其他', execute: true, previewId: dry.previewId }, editor)
  assert.equal(albumCount(), 0)
  const previewId = (await write('album_create', args)).previewId
  const execute = { ...args, execute: true, previewId }
  await fail('album_create', execute)
  const created = await write('album_create', execute)
  assert.equal(created.dryRun, false)
  await fail('album_create', execute, editor)
  assert.equal(albumCount(), 1)
  const albumId = created.albumId
  addPhotos(albumId, { ids: [secret + 1] })
  removePhotos(albumId, { ids: [secret + 0] })
  const edit = { albumId, name: '两天', filterPatch: { dateTo: '2025-02-02' } }
  const planned = await write('album_update', edit)
  assert.equal(planned.previousPhotoCount, 30)
  assert.equal(planned.photoCount, 20)
  assert.equal(getRow(albumId).name, args.name)
  const saved = await write('album_update', { ...edit, execute: true, previewId: planned.previewId })
  assert.equal(saved.photoCount, planned.photoCount)
  assert.deepEqual(JSON.parse(getRow(albumId).filter!), { ...args.filter, dateTo: '2025-02-02' })
  const detail = await read('album_detail', { albumId, limit: 20 })
  assert.equal(detail.total, 20)
  assert.equal(detail.edited, false)
  assert.equal(detail.items.filter((p: any) => p.source === 'manual').length, 1)
  const rename = { albumId, name: '改名' }
  const original = getRow(albumId)
  const stale = await write('album_update', rename)
  // 交换两张照片的成片状态，张数、日期跨度不变。
  db.prepare('UPDATE photos SET isEdited = 1 - isEdited WHERE id IN (?, ?)').run(secret + 6, secret + 9)
  assert.equal((await read('album_detail', { albumId })).total, 20)
  assert.match(await fail('album_update', { ...rename, previewId: stale.previewId, execute: true }, editor), /重新试算/)
  assert.deepEqual(getRow(albumId), original)
  const fresh = await write('album_update', rename)
  db.prepare('UPDATE albums SET name = ? WHERE id = ?').run('界面改名', albumId)
  await fail('album_update', { ...rename, previewId: fresh.previewId, execute: true }, editor)
  assert.equal(getRow(albumId).name, '界面改名')
  const unknown = JSON.stringify({ edited: false, placeGroupScopes: [secret] })
  db.prepare('UPDATE albums SET filter = ? WHERE id = ?').run(unknown, albumId)
  await fail('album_update', edit, editor)
  assert.equal(getRow(albumId).filter, unknown)
  db.prepare('UPDATE albums SET filter = ? WHERE id = ?').run(original.filter, albumId)
  const attempt = await write('album_update', rename)
  db.exec(`CREATE TRIGGER deny_update AFTER UPDATE ON albums BEGIN SELECT RAISE(FAIL, 'private-fixture'); END`)
  await fail('album_update', { ...rename, previewId: attempt.previewId, execute: true }, editor)
  db.exec('DROP TRIGGER deny_update')
  assert.equal(getRow(albumId).name, '界面改名')
})

it('六万张合成图库、长字段与大量分组，实测分页和响应上限', async t => {
  for (let i = 0; i < 26; i++) createAlbum({ name: '合成' + i, description: secret })
  const count = 60_000
  db.transaction(() => {
    for (let i = 0; i < 60; i++) seed(i, '2025-02-0' + (i % 3 + 1), '甲城')
    for (let i = 60; i < count; i++) seed(i, '2026-01-01', '城市' + i)
  })()
  const stats = await read('photo_overview', { by: 'city', limit: 20 })
  assert.equal(stats.total, count - 60 + 1)
  assert.equal(stats.items.length, 20)
  assert.equal(stats.nextOffset, 20)
  assert.equal((await read('photo_overview', { by: 'city', offset: count })).total, stats.total)
  const albums = await read('album_list', { limit: 20 })
  assert.equal(albums.total, 26)
  assert.equal((await read('album_list', { offset: albums.nextOffset })).items.length, 6)
  const first = await read('photo_query', { limit: 20 })
  const second = await read('photo_query', { offset: first.nextOffset, limit: 20 })
  assert.equal(first.total, count)
  assert.equal(new Set([...first.items, ...second.items].map(p => p.ref)).size, 40)
  const last = await read('photo_query', { offset: count - 1 })
  assert.equal(last.items.length, 1)
  assert.equal(last.nextOffset, null)
  const preview = await write('album_create', { name: '大图库', filter: { countries: ['测试国'] } })
  assert.equal(preview.photoCount, count)
  assert.equal(preview.sample.length, SAMPLE)
  assert.equal(albumCount(), albums.total)
  const long = '景'.repeat(80)
  db.prepare('UPDATE photos SET country = ?, city = ?, exif = ? WHERE dateTaken LIKE ?').run(long, long, JSON.stringify({ Model: long, LensModel: long }), '2025%')
  const heavy = await read('photo_query', { limit: 20 })
  assert.ok(heavy.items.length < 20 && heavy.items.length > 0)
  assert.equal(heavy.nextOffset, heavy.items.length)
  const tail = await read('photo_query', { limit: 20, offset: heavy.nextOffset })
  assert.notEqual(tail.items[0].ref, heavy.items.at(-1).ref)
  t.diagnostic(JSON.stringify({
    photos: count, groups: stats.total, page: first.items.length, sample: preview.sample.length,
    photoBytes: Buffer.byteLength(JSON.stringify(first)), overviewBytes: Buffer.byteLength(JSON.stringify(stats)),
    previewBytes: Buffer.byteLength(JSON.stringify(preview)), heavyPage: heavy.items.length, maxBytes, limit: MAX_RESULT_BYTES,
  }))
})
