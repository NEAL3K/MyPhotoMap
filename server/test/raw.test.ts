import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import express from 'express'
import sharp from 'sharp'
import WebSocket from 'ws'
import { useTempHome } from './helpers'
import { rawBytes, twoTone } from './rawFixture'

const home = useTempHome()

const { closeDB, getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const { applyRelocate } = await import('../src/services/libraryRelocate')
const { runThumbBackfill } = await import('../src/services/thumbBackfill')
const { ensureScreenPreview } = await import('../src/services/screenPreview')
const { isSmallPreview, orientationFromRotation, pairRawFiles, RAW_MIME, readRawImage } = await import('../src/services/raw')
const { isRawPath } = await import('../src/utils/rawFile')
const { libraryCovers, pinLibraryCover } = await import('../src/services/libraryCovers')
const { photosRouter } = await import('../src/routes/photos')
const { initWebSocketServer } = await import('../src/services/websocket')
const { localImagesRouter } = await import('../src/routes/local-images')
const { exiftool } = await import('exiftool-vendored')

const lib = path.join(home.dir, 'lib')
const at = (...p: string[]) => path.join(lib, ...p)
const key = (...p: string[]) => normalizeKey(at(...p))
const scan = (cancel?: () => boolean) => scanOnce(lib, undefined, 2, cancel)
const rows = () => getDB().prepare('SELECT * FROM photos ORDER BY storageKey').all() as any[]
const one = () => {
  const all = rows()
  assert.equal(all.length, 1, JSON.stringify(all.map((r) => r.storageKey)))
  return all[0]
}

/** 预览图直接存成 TIFF 的一层（哈苏 3FR 的做法）：IFD0 写预览，主信息的尺寸另写 */
function layerBytes(picture: Buffer, size: { width: number; height: number }, jpeg: boolean): Buffer {
  const entries: [number, number, number, number][] = [
    [0x100, 4, 1, size.width],
    [0x101, 4, 1, size.height],
    [0x102, 3, 3, -1],
    [0x103, 3, 1, jpeg ? 7 : 1],
    [0x106, 3, 1, jpeg ? 6 : 2],
    [0x111, 4, 1, -2],
    [0x115, 3, 1, 3],
    [0x116, 4, 1, size.height],
    [0x117, 4, 1, picture.length],
  ]
  const at = 8 + 2 + entries.length * 12 + 4
  const head = Buffer.alloc(at + 6)
  head.write('II*\0', 0, 'latin1')
  head.writeUInt32LE(8, 4)
  head.writeUInt16LE(entries.length, 8)
  entries.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12
    head.writeUInt16LE(tag, o)
    head.writeUInt16LE(type, o + 2)
    head.writeUInt32LE(count, o + 4)
    head.writeUInt32LE(value === -1 ? at : value === -2 ? at + 6 : value, o + 8)
  })
  for (const o of [0, 2, 4]) head.writeUInt16LE(8, at + o)
  return Buffer.concat([head, picture])
}

const T0 = new Date('2024-05-01T08:00:00.000Z')
function put(file: string, data: Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
  fs.utimesSync(file, T0, T0)
}
const jpegOf = (r: number) => sharp({ create: { width: 90, height: 60, channels: 3, background: { r, g: 90, b: 90 } } }).jpeg().toBuffer()

/** 主人手动做的数据：放进相册、当封面、标成片、打星、改地名 */
function mark(id: string): number {
  const db = getDB()
  const now = new Date().toISOString()
  const album = Number(db.prepare('INSERT INTO albums (name, coverPhotoId, createdAt, updatedAt) VALUES (?, ?, ?, ?)').run('a', id, now, now).lastInsertRowid)
  db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, 1, ?)').run(album, id, now)
  db.prepare("UPDATE photos SET portfolioPick = 1, rating = 4, userTags = json_array('海边'), placeOverride = '湖边' WHERE id = ?").run(id)
  return album
}
function assertKept(row: any, id: string) {
  assert.equal(row.id, id)
  assert.equal(row.portfolioPick, 1)
  assert.equal(row.rating, 4)
  assert.equal(row.userTags, '["海边"]')
  assert.equal(row.placeOverride, '湖边')
  assert.deepEqual(getDB().prepare('SELECT photoId FROM album_photos').pluck().all(), [id])
  assert.equal(getDB().prepare('SELECT coverPhotoId FROM albums').pluck().get(), id)
}
const thumbTime = (row: any) => fs.statSync(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey)).mtimeMs

let embedded: Buffer
let server: Server
let base = ''

before(async () => {
  embedded = await twoTone(300, 200)
  prepareDB()
  const app = express()
  app.use('/api/photos', photosRouter)
  app.use('/local-image', localImagesRouter)
  server = createServer(app)
  initWebSocketServer(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
beforeEach(() => {
  getDB().exec('DELETE FROM album_photos; DELETE FROM album_moves; DELETE FROM albums; DELETE FROM photos')
  fs.rmSync(lib, { recursive: true, force: true })
  fs.mkdirSync(lib, { recursive: true })
})
after(async () => {
  await new Promise((r) => server.close(r))
  await exiftool.end()
  await home.cleanup()
})

describe('同名 JPG 和 RAW 配对', () => {
  it('同一文件夹里不分大小写配对，.jpeg 也算；不同文件夹、不同文件名、HEIC 不配', () => {
    const p = pairRawFiles(['a/1.JPG', 'a/1.arw', 'a/2.jpeg', 'a/2.RW2', 'a/3.jpg', 'b/3.arw', 'a/4_DxO.jpg', 'a/4.arw', 'a/5.heic', 'a/5.arw'])
    assert.deepEqual([...p], [['a/1.JPG', 'a/1.arw'], ['a/2.jpeg', 'a/2.RW2']])
  })

  it('同名的 ARW 和 DNG 都在时配 ARW，与列出的顺序无关', () => {
    for (const l of [['a/1.dng', 'a/1.jpg', 'a/1.arw'], ['a/1.arw', 'a/1.dng', 'a/1.jpg']]) assert.deepEqual([...pairRawFiles(l)], [['a/1.jpg', 'a/1.arw']])
  })

  it('扫描后一对文件是一张照片，另一个同名 DNG 单独成一张，导出图也单独成一张', async () => {
    put(at('x.JPG'), await jpegOf(10))
    put(at('x.ARW'), rawBytes({ embedded }))
    put(at('x.dng'), rawBytes({ embedded }))
    put(at('x_DxO.jpg'), await jpegOf(20))
    const r = await scan()
    assert.equal(r.errors, 0)
    assert.equal(r.added, 3)
    const by = Object.fromEntries(rows().map((x) => [path.basename(x.storageKey), x]))
    assert.equal(by['x.JPG'].rawKey, key('x.ARW'))
    assert.equal(by['x.JPG'].mimeType, 'image/jpeg')
    assert.equal(by['x.dng'].mimeType, RAW_MIME)
    assert.equal(by['x_DxO.jpg'].rawKey, null)
  })
})

describe('文件变化后保留照片', () => {
  it('只有 RAW 的照片补上 JPG', async () => {
    put(at('a.arw'), rawBytes({ embedded }))
    await scan()
    const before = one()
    assert.equal(before.mimeType, RAW_MIME)
    mark(before.id)
    put(at('a.jpg'), await jpegOf(30))
    const r = await scan()
    assert.equal(r.updated, 1)
    const now = one()
    assertKept(now, before.id)
    assert.equal(now.storageKey, key('a.jpg'))
    assert.equal(now.rawKey, key('a.arw'))
    assert.equal(now.mimeType, 'image/jpeg')
    assert.equal(now.width, 90)
  })

  it('删掉 JPG 后改用 RAW；再删掉 RAW 才移除', async () => {
    put(at('a.jpg'), await jpegOf(30))
    put(at('a.arw'), rawBytes({ embedded }))
    await scan()
    const { id } = one()
    mark(id)
    fs.rmSync(at('a.jpg'))
    await scan()
    const now = one()
    assertKept(now, id)
    assert.equal(now.storageKey, key('a.arw'))
    assert.equal(now.rawKey, null)
    assert.equal(now.mimeType, RAW_MIME)
    fs.rmSync(at('a.arw'))
    await scan()
    assert.equal(rows().length, 0)
  })

  it('删掉 RAW 后只清掉配对，不重做缩略图', async () => {
    put(at('a.jpg'), await jpegOf(30))
    put(at('a.arw'), rawBytes({ embedded }))
    await scan()
    const { id } = one()
    mark(id)
    const t = thumbTime(one())
    fs.rmSync(at('a.arw'))
    const r = await scan()
    assert.equal(r.existingPhotos, 1)
    assertKept(one(), id)
    assert.equal(one().rawKey, null)
    assert.equal(thumbTime(one()), t)
  })

  it('两个文件一起挪动；只有 RAW 的也能挪动', async () => {
    put(at('old', 'a.jpg'), await jpegOf(30))
    put(at('old', 'a.arw'), rawBytes({ embedded }))
    put(at('old', 'b.arw'), rawBytes({ embedded, width: 640 }))
    await scan()
    const ids = rows().map((r) => r.id)
    mark(ids[0])
    fs.renameSync(at('old'), at('new'))
    const r = await scan()
    assert.equal(r.moved, 2)
    assert.equal(r.added, 0)
    const now = rows()
    assert.deepEqual(now.map((x) => x.id), ids)
    assertKept(now[0], ids[0])
    assert.deepEqual([now[0].storageKey, now[0].rawKey, now[1].storageKey], [key('new', 'a.jpg'), key('new', 'a.arw'), key('new', 'b.arw')])
  })

  it('原来分别入库的 JPG 和 RAW 放到一起：合成一张，相册和标记并过来', async () => {
    put(at('j', 'a.jpg'), await jpegOf(30))
    put(at('r', 'a.arw'), rawBytes({ embedded }))
    await scan()
    const [jpg, raw] = rows()
    mark(raw.id)
    const exclude = getDB().prepare('INSERT INTO scene_exclusions VALUES (?,?)')
    exclude.run(jpg.id, 'dog')
    exclude.run(raw.id, 'dog')
    exclude.run(raw.id, 'boat')
    fs.renameSync(at('r', 'a.arw'), at('j', 'a.arw'))
    const result = await scan()
    assert.equal(result.removed, 1)
    assert.equal(result.cleaned, 0)
    assertKept(one(), jpg.id)
    assert.deepEqual(getDB().prepare('SELECT category FROM scene_exclusions WHERE photoId=? ORDER BY category').pluck().all(jpg.id), ['boat', 'dog'])
    assert.equal(getDB().prepare('SELECT 1 FROM scene_exclusions WHERE photoId=?').get(raw.id), undefined)
    assert.equal(one().rawKey, key('j', 'a.arw'))
  })

  it('合成一张时，两边的标签都留，同一个不重复', async () => {
    put(at('j', 'a.jpg'), await jpegOf(30))
    put(at('r', 'a.arw'), rawBytes({ embedded }))
    await scan()
    const [jpg, raw] = rows()
    const save = getDB().prepare('UPDATE photos SET userTags = ? WHERE id = ?')
    save.run('["日落","海边","Print"]', jpg.id)
    save.run('["海边","夜景","P rint","Share"]', raw.id)
    const db = getDB()
    db.exec(`CREATE TEMP TABLE tag_writes(id TEXT);
      CREATE TEMP TRIGGER count_tag_writes AFTER UPDATE OF userTags ON photos
      BEGIN INSERT INTO tag_writes VALUES (NEW.id); END`)
    fs.renameSync(at('r', 'a.arw'), at('j', 'a.arw'))
    try {
      await scan()
      assert.deepEqual(db.prepare('SELECT id FROM tag_writes').pluck().all(), [jpg.id])
    } finally {
      db.exec('DROP TRIGGER count_tag_writes; DROP TABLE tag_writes')
    }
    assert.equal(one().id, jpg.id)
    assert.deepEqual(JSON.parse(one().userTags), ['日落', '海边', 'Print', '夜景', 'Share'])
  })

  it('合成一张时，选过的图库封面并过来；JPG 已经选在另一格的不动', async () => {
    const db = getDB()
    const covers = () => db.prepare('SELECT slot, photoId FROM library_covers ORDER BY slot').all()
    for (const both of [false, true]) {
      put(at('j', 'a.jpg'), await jpegOf(30))
      put(at('r', 'a.arw'), rawBytes({ embedded }))
      await scan()
      const [jpg, raw] = rows()
      assert.equal(libraryCovers([raw.scanRoot], []).get(raw.scanRoot)!.length, 2)
      assert.equal(pinLibraryCover(raw.scanRoot, 3, raw.id), true)
      if (both) assert.equal(pinLibraryCover(jpg.scanRoot, 1, jpg.id), true)
      fs.renameSync(at('r', 'a.arw'), at('j', 'a.arw'))
      await scan()
      assert.equal(one().id, jpg.id)
      assert.deepEqual(covers(), [{ slot: both ? 1 : 3, photoId: jpg.id }])
      const shown = libraryCovers([jpg.scanRoot], []).get(jpg.scanRoot)!
      assert.deepEqual(shown.map(c => [c.slot, c.id, c.pinned]), [[both ? 1 : 3, jpg.id, true]])
      fs.rmSync(at('j', 'a.jpg'))
      fs.rmSync(at('j', 'a.arw'))
      await scan()
      assert.deepEqual(covers(), [])
    }
  })

  it('配对后旧缓存删不掉仍保留手填记录并只发一次失效通知，数据库失败则回滚', async t => {
    put(at('j', 'a.jpg'), await jpegOf(30))
    put(at('r', 'a.arw'), rawBytes({ embedded }))
    await scan()
    const [jpg, raw] = rows()
    const db = getDB()
    mark(raw.id)
    const blocked = 'blocked.jpg'
    fs.mkdirSync(path.join(PATHS.THUMBS_BASE_PATH, blocked), { recursive: true })
    db.prepare('UPDATE photos SET thumbnailKey = ?, manualName = ? WHERE id = ?').run(blocked, '手填', raw.id)
    fs.renameSync(at('r', 'a.arw'), at('j', 'a.arw'))
    db.exec("CREATE TEMP TRIGGER rejectMerge BEFORE DELETE ON photos BEGIN SELECT RAISE(ABORT, 'reject merge'); END")
    try {
      await assert.rejects(scan(), /reject merge/)
      assert.equal(rows().length, 2)
      assert.equal(rows().find(p => p.id === jpg.id).manualName, null)
      assert.equal(rows().find(p => p.id === raw.id).manualName, '手填')
    } finally {
      db.exec('DROP TRIGGER rejectMerge')
    }
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws/events')
    t.after(() => ws.close())
    const events: unknown[] = []
    ws.on('message', data => {
      const event = JSON.parse(String(data))
      if (event.type === 'photos-changed') events.push(event)
    })
    await new Promise(resolve => ws.once('message', resolve))
    const warn = t.mock.method(console, 'warn', () => {})
    const result = await scan()
    assert.equal(result.removed, 1)
    assert.equal(result.cleaned, 0)
    assertKept(one(), jpg.id)
    assert.equal(one().manualName, '手填')
    assert.ok(warn.mock.calls.some(c => c.arguments.includes(raw.id) && c.arguments.includes(blocked)))
    // pong 在之前发送的所有通知之后到达。
    await new Promise<void>(resolve => { ws.once('pong', () => resolve()); ws.ping() })
    assert.deepEqual(events, [{ type: 'photos-changed', invalidated: true }])
  })

  it('合成一张时，RAW 上手动填的地点并过来；JPG 已经填过的不动', async () => {
    const set = (id: string, name: string, lat: number) =>
      getDB().prepare("UPDATE photos SET manualLat = ?, manualLng = 120.1, manualName = ?, manualCity = '杭州市', manualCountry = '中国' WHERE id = ?").run(lat, name, id)
    for (const n of ['a', 'b']) {
      put(at('j', `${n}.jpg`), await jpegOf(30))
      put(at('r', `${n}.arw`), rawBytes({ embedded }))
    }
    await scan()
    const id = (...p: string[]) => rows().find((r) => r.storageKey === key(...p)).id
    set(id('r', 'a.arw'), '湖边', 30.2)
    set(id('r', 'b.arw'), '湖边', 30.2)
    set(id('j', 'b.jpg'), '山顶', 30.3)
    for (const n of ['a', 'b']) fs.renameSync(at('r', `${n}.arw`), at('j', `${n}.arw`))
    const result = await scan()
    assert.equal(result.removed, 2)
    assert.equal(result.cleaned, 0)
    assert.deepEqual(rows().map((r) => [r.storageKey, r.geoLat, r.manualLng, r.locationName, r.manualCity, r.placeGroupId != null]), [
      [key('j', 'a.jpg'), 30.2, 120.1, '湖边', '杭州市', true], [key('j', 'b.jpg'), 30.3, 120.1, '山顶', '杭州市', true],
    ])
  })

  it('JPG 损坏读不了时 RAW 单独显示；修好后合成一张并保留 id', async () => {
    put(at('a.jpg'), Buffer.from('broken'))
    put(at('a.arw'), rawBytes({ embedded }))
    const r = await scan()
    assert.equal(r.errors, 1)
    const { id } = one()
    assert.equal(one().storageKey, key('a.arw'))
    put(at('a.jpg'), await jpegOf(30))
    await scan()
    assert.equal(one().id, id)
    assert.equal(one().storageKey, key('a.jpg'))
  })

  it('扫描被停止时不改已有的配对', async () => {
    put(at('a.jpg'), await jpegOf(30))
    put(at('a.arw'), rawBytes({ embedded }))
    put(at('b.jpg'), await jpegOf(31))
    await scan()
    fs.rmSync(at('a.arw'))
    for (const stopAfter of [0, 1, 2]) {
      let n = 0
      const r = await scan(() => n++ >= stopAfter)
      assert.equal(r.cancelled, true)
      assert.equal(rows()[0].rawKey, key('a.arw'))
    }
  })

  it('文件夹读不到时不改已有的配对', async (t) => {
    put(at('s', 'a.jpg'), await jpegOf(30))
    put(at('s', 'a.arw'), rawBytes({ embedded }))
    put(at('b.jpg'), await jpegOf(31))
    await scan()
    const before = rows()
    const real = fs.promises.readdir
    t.mock.method(fs.promises, 'readdir', ((dir: string, ...rest: any[]) =>
      path.basename(String(dir)) === 's' ? Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' })) : (real as any)(dir, ...rest)) as any)
    const r = await scan()
    assert.equal(r.unreadableDirs.length, 1)
    assert.deepEqual(rows().map((x) => [x.id, x.storageKey, x.rawKey]), before.map((x) => [x.id, x.storageKey, x.rawKey]))
  })

  it('重新指定图库位置时 RAW 路径一起改', async () => {
    put(at('a.jpg'), await jpegOf(30))
    put(at('a.arw'), rawBytes({ embedded }))
    await scan()
    const moved = path.join(home.dir, 'moved')
    fs.rmSync(moved, { recursive: true, force: true })
    fs.renameSync(lib, moved)
    await applyRelocate(normalizeKey(lib), moved)
    assert.equal(one().rawKey, normalizeKey(path.join(moved, 'a.arw')))
    fs.rmSync(moved, { recursive: true, force: true })
  })
})

describe('支持的格式', () => {
  it('各种 TIFF 类的 RAW 后缀都能入库并取到预览图，大写后缀也算', async () => {
    const exts = ['3FR', 'arq', 'ARW', 'cr2', 'dng', 'erf', 'fff', 'gpr', 'iiq', 'kdc', 'mef', 'NEF', 'nrw', 'pef', 'rwl', 'sr2', 'srf', 'srw']
    for (const e of exts) put(at(`${e}.${e}`), rawBytes({ embedded }))
    const r = await scan()
    assert.deepEqual([r.added, r.errors], [exts.length, 0])
    for (const x of rows()) assert.deepEqual([x.mimeType, x.width, x.height, x.rawNoPreview], [RAW_MIME, 300, 200, 0], x.storageKey)
  })

  it('不是 TIFF 类的后缀也在清单里；视频和无关后缀不在', () => {
    for (const e of ['cr3', 'crw', 'mrw', 'orf', 'ori', 'raf', 'rw2', 'x3f']) assert.ok(isRawPath(`a/1.${e}`), e)
    for (const e of ['raw', 'mos', 'dcr', 'crm', 'jpg', 'arw.xmp', 'tif']) assert.ok(!isRawPath(`a/1.${e}`), e)
    assert.deepEqual([...pairRawFiles(['a/1.dng', 'a/1.jpg', 'a/1.CR3'])], [['a/1.jpg', 'a/1.CR3']])
  })

  it('后缀碰巧相同的无关文件不报错，也不和同名 JPG 配对；损坏的 ARW 照常报错', async () => {
    put(at('a.jpg'), await jpegOf(30))
    put(at('b.fff'), Buffer.from('FFF\0thermal'))
    put(at('c.jpg.ori'), await jpegOf(31))
    put(at('disk.raw'), Buffer.alloc(4096))
    let r = await scan()
    assert.deepEqual([r.added, r.errors], [1, 0])
    assert.equal(one().rawKey, null)
    put(at('bad.arw'), Buffer.from('not a photo'))
    r = await scan()
    assert.equal(r.errors, 1)
  })

  it('预览图存成 TIFF 的一层时也能取到：JPEG 原样用，没有压缩的转成 JPEG，太小的不用', async () => {
    const size = { width: 600, height: 400 }
    const jpeg = await twoTone(600, 400)
    put(at('a.3fr'), layerBytes(jpeg, size, true))
    put(at('b.iiq'), layerBytes(await sharp(jpeg).raw().toBuffer(), size, false))
    const small = await sharp(jpeg).resize(150, 100).raw().toBuffer()
    put(at('c.iiq'), layerBytes(small, { width: 150, height: 100 }, false))
    for (const f of ['a.3fr', 'b.iiq']) {
      const { preview } = await readRawImage(at(f))
      assert.deepEqual([preview?.width, preview?.height], [600, 400], f)
      const px = await sharp(preview!.jpeg).raw().toBuffer()
      assert.ok(px[0] > 200 && px[2] < 60, f)
    }
    assert.equal((await readRawImage(at('c.iiq'))).preview, null)
  })
})

describe('自带预览图', () => {
  it('竖拍按 RAW 的方向转正，内嵌图自己写的方向不算', async () => {
    const wrong = await sharp(await twoTone(300, 200)).withMetadata({ orientation: 3 }).jpeg().toBuffer()
    put(at('a.arw'), rawBytes({ embedded: wrong, orientation: 6 }))
    await scan()
    const row = one()
    assert.deepEqual([row.width, row.height], [200, 300])
    // 顺时针转 90 度后，左边的红色在上面
    const { data, info } = await sharp(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey)).raw().toBuffer({ resolveWithObject: true })
    assert.ok(info.height > info.width)
    const top = data.subarray((10 * info.width + 100) * info.channels)
    const bottom = data.subarray(((info.height - 10) * info.width + 100) * info.channels)
    assert.ok(top[0] > 200 && top[2] < 60, `上 ${top[0]},${top[2]}`)
    assert.ok(bottom[2] > 200 && bottom[0] < 60)
    const served = await sharp(Buffer.from(await (await fetch(base + row.originalUrl)).arrayBuffer())).metadata()
    assert.equal(served.orientation, 6)
  })

  it('只写了旋转角度的（CRW）换算成方向', () => {
    assert.deepEqual([90, 180, 270, 0, undefined].map(orientationFromRotation), [6, 3, 8, undefined, undefined])
  })

  it('没有内嵌图、内嵌的不是 JPEG：照常入库，用占位图', async () => {
    put(at('none.arw'), rawBytes())
    put(at('fake.arw'), rawBytes({ embedded: Buffer.alloc(5000, 7) }))
    put(at('ok.jpg'), await jpegOf(30))
    const r = await scan()
    assert.equal(r.errors, 0)
    assert.equal(r.added, 3)
    for (const row of rows().filter((x) => x.mimeType === RAW_MIME)) {
      assert.equal(row.rawNoPreview, 1)
      assert.ok(Math.abs(row.aspectRatio - 1.5) < 0.01)
      assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey)))
      assert.equal((await fetch(base + row.originalUrl)).headers.get('content-type'), 'image/jpeg')
    }
  })

  it('不是 RAW 的文件只记为出错，不影响其他照片', async () => {
    put(at('bad.arw'), Buffer.from('not a raw'))
    put(at('ok.jpg'), await jpegOf(30))
    const r = await scan()
    assert.equal(r.errors, 1)
    assert.equal(r.added, 1)
  })

  it('明显小于照片才算较小', () => {
    assert.equal(isSmallPreview({ width: 1616, height: 1080 }, { width: 6000, height: 4000 }), true)
    assert.equal(isSmallPreview({ width: 7008, height: 4672 }, { width: 7168, height: 5120 }), false)
  })

  it('读取不改动原文件', async () => {
    const bytes = rawBytes({ embedded })
    put(at('a.arw'), bytes)
    await readRawImage(at('a.arw'))
    assert.deepEqual(fs.readFileSync(at('a.arw')), bytes)
    assert.equal(fs.statSync(at('a.arw')).mtimeMs, T0.getTime())
    assert.deepEqual(fs.readdirSync(lib), ['a.arw'])
  })

  it('像素多的 RAW 能生成高像素预览和瓦片，缩略图能重做', async () => {
    const big = await twoTone(4800, 3200)
    put(at('a.arw'), rawBytes({ embedded: big, width: 4800, height: 3200 }))
    put(at('b.jpg'), await jpegOf(30))
    put(at('b.arw'), rawBytes({ embedded: big, width: 4800, height: 3200 }))
    await scan()
    const [a, b] = rows()
    assert.equal((await ensureScreenPreview(a.id)).status, 'generated')
    fs.rmSync(path.join(PATHS.THUMBS_BASE_PATH, a.thumbnailKey))
    assert.equal((await runThumbBackfill({})).generated, 1)
    for (const [id, q] of [[a.id, ''], [b.id, 'raw=1']]) {
      const info = (await (await fetch(`${base}/api/photos/${id}/tiles?${q}`)).json()) as any
      assert.deepEqual([info.width, info.height], [4800, 3200])
      assert.equal((await fetch(`${base}/api/photos/${id}/tile?l=0&x=0&y=0&${q}`)).status, 200)
    }
    const screen = await sharp(Buffer.from(await (await fetch(`${base}/api/photos/${b.id}/raw?screen=1`)).arrayBuffer())).metadata()
    assert.equal(screen.width, 2880)
    const files = (await (await fetch(`${base}/api/photos/${b.id}/files`)).json()) as any
    assert.equal(files.jpg.name, 'b.jpg')
    assert.deepEqual(files.raw, { name: 'b.arw', size: fs.statSync(at('b.arw')).size, readable: true, preview: { width: 4800, height: 3200 }, small: false })
    const list = (await (await fetch(`${base}/api/photos`)).json()) as any[]
    assert.deepEqual(list.map((x) => x.fileKind).sort(), ['jpg+raw', 'raw'])
  })
})

it('旧数据库升级：补上列，下次扫描给已有的 JPG 补同名 RAW，不重做缩略图', async () => {
  put(at('a.jpg'), await jpegOf(30))
  await scan()
  const { id } = one()
  mark(id)
  const t = thumbTime(one())
  closeDB()
  const old = new Database(PATHS.DB_PATH)
  old.exec(`DROP INDEX idx_photos_rawKey; DROP INDEX idx_photos_fileNames; DROP INDEX ai_root_photo;
    ALTER TABLE photos DROP COLUMN rawKey; ALTER TABLE photos DROP COLUMN rawNoPreview`)
  old.close()
  prepareDB()
  assert.ok(getDB().prepare("SELECT 1 FROM pragma_index_info('ai_root_photo') WHERE name='rawNoPreview'").get())
  assertKept(one(), id)
  put(at('a.arw'), rawBytes({ embedded }))
  const r = await scan()
  assert.equal(r.updated, 0)
  assert.equal(r.existingPhotos, 1)
  assertKept(one(), id)
  assert.equal(one().rawKey, key('a.arw'))
  assert.equal(thumbTime(one()), t)
})
