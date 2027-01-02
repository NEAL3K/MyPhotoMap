import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getDB, prepareDB, getSetting, setSetting } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { CACHE_NAMING_SETTING_KEY, CACHE_NAMING_VERSION, migrateCacheNaming } = await import('../src/services/cacheMigration')
const { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } = await import('../src/utils/cacheNames')
const { getThumbStatus } = await import('../src/services/thumbBackfill')
const { getMiniThumbStatus } = await import('../src/services/miniThumbBackfill')
const { getHeicStatus } = await import('../src/services/heicBackfill')
const { scanOnce } = await import('../src/services/scan')
const { imagesRouter } = await import('../src/routes/images')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

const legacyEscape = (absPath: string) => absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '')

function put(dir: string, rel: string, content: string) {
  const full = path.join(dir, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
}

function clearAll() {
  db.exec('DELETE FROM photos')
  db.exec('DELETE FROM settings')
  for (const d of [PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    fs.rmSync(d, { recursive: true, force: true })
  }
}

beforeEach(clearAll)
after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('缓存命名一次性迁移', () => {
  it('普通照片四类缓存改名为 id 文件名，保留 ?v=；未引用旧文件保留不删；二次启动跳过', () => {
    const id = '1111111111111111111111111111111111111111'
    const storageKey = 'C:/Photos/Trip/IMG_001.jpg'
    const oldBase = legacyEscape(storageKey)
    put(PATHS.THUMBS_BASE_PATH, `${oldBase}.webp`, 'thumb-data')
    put(PATHS.MINI_THUMBS_BASE_PATH, `${oldBase}.webp`, 'mini-data')
    put(PATHS.SCREEN_PREVIEWS_BASE_PATH, `${oldBase}.jpg`, 'screen-data')
    put(PATHS.THUMBS_BASE_PATH, 'orphan_old.webp', 'orphan')

    const heicId = '2222222222222222222222222222222222222222'
    const heicKey = 'C:/Photos/Trip/IMG_002.HEIC'
    const heicOldBase = legacyEscape(heicKey)
    put(PATHS.THUMBS_BASE_PATH, `${heicOldBase}.webp`, 'heic-thumb')
    put(PATHS.PREVIEWS_BASE_PATH, `${heicOldBase}.jpg`, 'heic-preview')

    const ins = db.prepare(`INSERT INTO photos (
      id, storageKey, mimeType, originalUrl,
      thumbnailKey, thumbnailUrl,
      miniThumbnailKey, miniThumbnailUrl,
      previewKey, previewUrl, scanRoot
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    ins.run(
      id, storageKey, 'image/jpeg', `/local-image/${encodeURIComponent(storageKey)}`,
      `${oldBase}.webp`, `/thumb/${oldBase}.webp?v=aaa111`,
      `${oldBase}.webp`, `/mini-thumb/${oldBase}.webp?v=bbb222`,
      `${oldBase}.jpg`, `/screen/${encodeURIComponent(`${oldBase}.jpg`)}?v=ccc333`,
      'C:/Photos/Trip',
    )
    ins.run(
      heicId, heicKey, 'image/heic', `/preview/${encodeURIComponent(`${heicOldBase}.jpg`)}`,
      `${heicOldBase}.webp`, `/thumb/${heicOldBase}.webp?v=ddd444`,
      null, null,
      null, null,
      'C:/Photos/Trip',
    )

    const r1 = migrateCacheNaming()
    assert.equal(r1.skipped, false)
    assert.equal(r1.totalPhotos, 2)
    assert.equal(r1.updatedPhotos, 2)
    assert.equal(r1.renamedFiles, 5)
    assert.equal(r1.collidingPhotos, 0)
    assert.equal(r1.unreferencedFiles, 1)
    assert.equal(getSetting(CACHE_NAMING_SETTING_KEY), CACHE_NAMING_VERSION)

    // 校验文件与数据库
    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(id)), 'utf8'), 'thumb-data')
    assert.equal(fs.readFileSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, miniThumbFileName(id)), 'utf8'), 'mini-data')
    assert.equal(fs.readFileSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenPreviewFileName(id)), 'utf8'), 'screen-data')
    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(heicId)), 'utf8'), 'heic-thumb')
    assert.equal(fs.readFileSync(path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(heicId)), 'utf8'), 'heic-preview')
    assert.ok(!fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, `${oldBase}.webp`)))
    assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'orphan_old.webp')), '未引用旧文件应保留')

    const row1 = db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as any
    assert.equal(row1.thumbnailKey, thumbFileName(id))
    assert.equal(row1.thumbnailUrl, `/thumb/${thumbFileName(id)}?v=aaa111`)
    assert.equal(row1.miniThumbnailKey, miniThumbFileName(id))
    assert.equal(row1.miniThumbnailUrl, `/mini-thumb/${miniThumbFileName(id)}?v=bbb222`)
    assert.equal(row1.previewKey, screenPreviewFileName(id))
    assert.equal(row1.previewUrl, `/screen/${encodeURIComponent(screenPreviewFileName(id))}?v=ccc333`)

    const row2 = db.prepare('SELECT * FROM photos WHERE id = ?').get(heicId) as any
    assert.equal(row2.thumbnailKey, thumbFileName(heicId))
    assert.equal(row2.thumbnailUrl, `/thumb/${thumbFileName(heicId)}?v=ddd444`)
    assert.equal(row2.originalUrl, `/preview/${encodeURIComponent(heicPreviewFileName(heicId))}`)

    // 第二次启动跳过
    const r2 = migrateCacheNaming()
    assert.equal(r2.skipped, true)
  })

  it('兼容旧数据 thumbs/ 前缀并去除；路由不再兼容 thumbs/ 前缀', async () => {
    const idA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const idB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    put(PATHS.THUMBS_BASE_PATH, 'flat.webp', 'flat-content')
    put(PATHS.THUMBS_BASE_PATH, 'thumbs/nested.webp', 'nested-content')
    db.prepare(`INSERT INTO photos (id, storageKey, thumbnailKey, thumbnailUrl, mimeType, scanRoot) VALUES (?, ?, ?, ?, ?, ?)`).run(
      idA, 'C:/a/flat.jpg', 'thumbs/flat.webp', '/thumb/thumbs/flat.webp?v=v1', 'image/jpeg', 'C:/a',
    )
    db.prepare(`INSERT INTO photos (id, storageKey, thumbnailKey, thumbnailUrl, mimeType, scanRoot) VALUES (?, ?, ?, ?, ?, ?)`).run(
      idB, 'C:/a/nested.jpg', 'thumbs/nested.webp', '/thumb/thumbs/nested.webp?v=v2', 'image/jpeg', 'C:/a',
    )

    migrateCacheNaming()

    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idA)), 'utf8'), 'flat-content')
    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idB)), 'utf8'), 'nested-content')
    const rA = db.prepare('SELECT thumbnailKey, thumbnailUrl FROM photos WHERE id = ?').get(idA) as any
    const rB = db.prepare('SELECT thumbnailKey, thumbnailUrl FROM photos WHERE id = ?').get(idB) as any
    assert.equal(rA.thumbnailKey, thumbFileName(idA))
    assert.equal(rA.thumbnailUrl, `/thumb/${thumbFileName(idA)}?v=v1`)
    assert.equal(rB.thumbnailKey, thumbFileName(idB))
    assert.equal(rB.thumbnailUrl, `/thumb/${thumbFileName(idB)}?v=v2`)

    // /thumb/* 不再把 thumbs/<id>.webp 回退到 <id>.webp
    const app = express()
    app.use('/', imagesRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const port = (server.address() as any).port
      const ok = await fetch(`http://127.0.0.1:${port}/thumb/${thumbFileName(idA)}`)
      assert.equal(ok.status, 200)
      const oldPrefix = await fetch(`http://127.0.0.1:${port}/thumb/thumbs/${thumbFileName(idA)}`)
      assert.equal(oldPrefix.status, 404)
    } finally {
      server.close()
    }
  })

  it('撞名旧文件不分给任何一张：删除旧文件、库里改新名、在补齐里显示为缺失', async () => {
    const dir = path.join(home.dir, 'collide')
    fs.mkdirSync(dir, { recursive: true })
    const jpgPath = path.join(dir, 'IMG_1.jpg').replace(/\\/g, '/')
    const heicPath = path.join(dir, 'IMG_1.heic').replace(/\\/g, '/')
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#123' } }).jpeg().toFile(jpgPath)
    fs.writeFileSync(heicPath, 'fake-heic')

    const idJpg = '3333333333333333333333333333333333333333'
    const idHeic = '4444444444444444444444444444444444444444'
    const sharedBase = legacyEscape(jpgPath)
    put(PATHS.THUMBS_BASE_PATH, `${sharedBase}.webp`, 'ambiguous-thumb')
    put(PATHS.MINI_THUMBS_BASE_PATH, `${sharedBase}.webp`, 'ambiguous-mini')
    put(PATHS.PREVIEWS_BASE_PATH, `${sharedBase}.jpg`, 'only-heic-preview')

    const ins = db.prepare(`INSERT INTO photos (
      id, storageKey, mimeType, originalUrl,
      thumbnailKey, thumbnailUrl, miniThumbnailKey, miniThumbnailUrl, scanRoot
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    ins.run(
      idJpg, jpgPath, 'image/jpeg', `/local-image/${encodeURIComponent(jpgPath)}`,
      `${sharedBase}.webp`, `/thumb/${sharedBase}.webp?v=1`,
      `${sharedBase}.webp`, `/mini-thumb/${sharedBase}.webp?v=2`,
      dir.replace(/\\/g, '/'),
    )
    ins.run(
      idHeic, heicPath, 'image/heic', `/preview/${encodeURIComponent(`${sharedBase}.jpg`)}`,
      `${sharedBase}.webp`, `/thumb/${sharedBase}.webp?v=1`,
      `${sharedBase}.webp`, `/mini-thumb/${sharedBase}.webp?v=2`,
      dir.replace(/\\/g, '/'),
    )

    const res = migrateCacheNaming()
    assert.equal(res.collidingPhotos, 2)
    assert.equal(res.collidingFilesDeleted, 2) // thumb + mini 撞名删除
    assert.ok(!fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, `${sharedBase}.webp`)))
    assert.ok(!fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, `${sharedBase}.webp`)))
    assert.ok(!fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idJpg))))
    assert.ok(!fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idHeic))))
    // HEIC 转换图只有 HEIC 一张引用，不撞名，应正常改名
    assert.equal(fs.readFileSync(path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(idHeic)), 'utf8'), 'only-heic-preview')

    const jpgRow = db.prepare('SELECT thumbnailKey, miniThumbnailKey FROM photos WHERE id = ?').get(idJpg) as any
    const heicRow = db.prepare('SELECT thumbnailKey, miniThumbnailKey, originalUrl FROM photos WHERE id = ?').get(idHeic) as any
    assert.equal(jpgRow.thumbnailKey, thumbFileName(idJpg))
    assert.equal(jpgRow.miniThumbnailKey, miniThumbFileName(idJpg))
    assert.equal(heicRow.thumbnailKey, thumbFileName(idHeic))
    assert.equal(heicRow.miniThumbnailKey, miniThumbFileName(idHeic))
    assert.equal(heicRow.originalUrl, `/preview/${encodeURIComponent(heicPreviewFileName(idHeic))}`)

    // 补齐状态里显示为缺失 / 待补齐
    const thumbStatus = await getThumbStatus(dir.replace(/\\/g, '/'))
    assert.equal(thumbStatus.done, 0)
    assert.equal(thumbStatus.pending, 2)
    const miniStatus = await getMiniThumbStatus(dir.replace(/\\/g, '/'))
    assert.equal(miniStatus.done, 0)
    assert.equal(miniStatus.missing, 2)
    const heicStatus = await getHeicStatus(dir.replace(/\\/g, '/'))
    assert.equal(heicStatus.done, 1)
  })

  it('中途中断续做：新文件已在的不覆盖、未迁移的继续改名、缺失文件的只改库，支持跨批次更新', () => {
    const idDone = '5555555555555555555555555555555555555555'
    const idHalf = '6666666666666666666666666666666666666666'
    const idTodo = '7777777777777777777777777777777777777777'
    const idGone = '8888888888888888888888888888888888888888'

    // idDone：文件与库都已迁移
    put(PATHS.THUMBS_BASE_PATH, thumbFileName(idDone), 'done-thumb')
    // idHalf：文件已改名，但库还是旧名（模拟崩溃在改名后、写库前）
    put(PATHS.THUMBS_BASE_PATH, thumbFileName(idHalf), 'new-half')
    put(PATHS.THUMBS_BASE_PATH, 'old_half.webp', 'stale-half')
    // idTodo：文件还是旧名，库也是旧名
    put(PATHS.THUMBS_BASE_PATH, 'old_todo.webp', 'todo-thumb')
    // idGone：文件本来就缺

    const ins = db.prepare('INSERT INTO photos (id, storageKey, thumbnailKey, thumbnailUrl, mimeType) VALUES (?, ?, ?, ?, ?)')
    ins.run(idDone, 'C:/r/done.jpg', thumbFileName(idDone), `/thumb/${thumbFileName(idDone)}?v=1`, 'image/jpeg')
    ins.run(idHalf, 'C:/r/half.jpg', 'old_half.webp', '/thumb/old_half.webp?v=2', 'image/jpeg')
    ins.run(idTodo, 'C:/r/todo.jpg', 'old_todo.webp', '/thumb/old_todo.webp?v=3', 'image/jpeg')
    ins.run(idGone, 'C:/r/gone.jpg', 'old_gone.webp', '/thumb/old_gone.webp?v=4', 'image/jpeg')

    // 额外插入 > 500 条记录测试分批事务
    const extraIns = db.transaction(() => {
      for (let i = 0; i < 505; i++) {
        const id = 'a' + i.toString(16).padStart(39, '0')
        ins.run(id, `C:/r/extra_${i}.jpg`, `C__r_extra_${i}.webp`, `/thumb/C__r_extra_${i}.webp?v=x${i}`, 'image/jpeg')
      }
    })
    extraIns()

    assert.equal(getSetting(CACHE_NAMING_SETTING_KEY), null)
    const res = migrateCacheNaming()
    assert.equal(res.skipped, false)
    assert.equal(res.totalPhotos, 509)
    assert.equal(res.renamedFiles, 1) // 只有 idTodo 需要改名
    assert.equal(getSetting(CACHE_NAMING_SETTING_KEY), CACHE_NAMING_VERSION)

    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idHalf)), 'utf8'), 'new-half', '已有新文件不应被覆盖')
    assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(idTodo)), 'utf8'), 'todo-thumb')
    const goneRow = db.prepare('SELECT thumbnailKey, thumbnailUrl FROM photos WHERE id = ?').get(idGone) as any
    assert.equal(goneRow.thumbnailKey, thumbFileName(idGone))
    assert.equal(goneRow.thumbnailUrl, `/thumb/${thumbFileName(idGone)}?v=4`)

    const lastId = 'a' + (504).toString(16).padStart(39, '0')
    const lastRow = db.prepare('SELECT thumbnailKey, thumbnailUrl FROM photos WHERE id = ?').get(lastId) as any
    assert.equal(lastRow.thumbnailKey, thumbFileName(lastId))
    assert.equal(lastRow.thumbnailUrl, `/thumb/${thumbFileName(lastId)}?v=x504`)
  })

  it('同一文件夹内同名不同扩展名的照片扫描后各有独立缓存，删除其一另一张完好', async () => {
    setSetting(CACHE_NAMING_SETTING_KEY, CACHE_NAMING_VERSION)
    const dir = path.join(home.dir, 'same-stem')
    fs.mkdirSync(dir, { recursive: true })
    const jpg = path.join(dir, 'IMG_1.jpg')
    const png = path.join(dir, 'IMG_1.png')
    await sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 220, g: 30, b: 30 } } }).jpeg().toFile(jpg)
    await sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 30, g: 30, b: 220 } } }).png().toFile(png)

    const r1 = await scanOnce(dir, undefined, 2)
    assert.equal(r1.added, 2)
    const rows = db.prepare('SELECT id, storageKey, thumbnailKey, miniThumbnailKey FROM photos ORDER BY storageKey').all() as any[]
    assert.equal(rows.length, 2)
    const [rJpg, rPng] = rows
    assert.notEqual(rJpg.id, rPng.id)
    assert.equal(rJpg.thumbnailKey, thumbFileName(rJpg.id))
    assert.equal(rPng.thumbnailKey, thumbFileName(rPng.id))
    assert.notEqual(rJpg.thumbnailKey, rPng.thumbnailKey)
    assert.equal(rJpg.miniThumbnailKey, miniThumbFileName(rJpg.id))
    assert.equal(rPng.miniThumbnailKey, miniThumbFileName(rPng.id))
    assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, rJpg.thumbnailKey)))
    assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, rPng.thumbnailKey)))
    assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, rJpg.miniThumbnailKey)))
    assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, rPng.miniThumbnailKey)))

    // 删除 JPG 再扫描：JPG 缓存被清理，PNG 缓存完好
    fs.rmSync(jpg)
    const r2 = await scanOnce(dir, undefined, 2)
    assert.equal(r2.cleaned, 1)
    assert.ok(!fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, rJpg.thumbnailKey)))
    assert.ok(!fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, rJpg.miniThumbnailKey)))
    assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, rPng.thumbnailKey)))
    assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, rPng.miniThumbnailKey)))
  })
})
