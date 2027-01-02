import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'
import {
  normalizeFolderPath as webNormalize,
  pathCompareKey as webCompareKey,
  samePath as webSamePath,
  parentFolder as webParentFolder,
} from '../../web/src/utils/folderPath'
import { decodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
import { readRememberedPreviewModes, PREVIEW_MODE_MEMORY_STORAGE_KEY } from '../../web/src/components/library/graphWires'

const home = useTempHome()

describe('路径规范化与比较纯函数（前后端规则一致）', () => {
  it('normalizeFolderPath / pathCompareKey / samePath 处理盘符、UNC、尾斜杠、双斜杠与 POSIX', async () => {
    const srv = await import('../src/utils/folderPath')

    const normCases: [string, string][] = [
      ['d:\\Photos\\2025\\', 'D:/Photos/2025'],
      ['c:/photos//sub///', 'C:/photos/sub'],
      ['c:\\', 'C:/'],
      ['c:', 'C:/'],
      ['C:/', 'C:/'],
      ['/', '/'],
      ['/Users/Alice/Photos/', '/Users/Alice/Photos'],
      ['\\\\NAS\\Share\\Trip\\', '//NAS/Share/Trip'],
      ['//nas//share///Trip/', '//nas/share/Trip'],
      ['   ', ''],
    ]
    for (const [input, expected] of normCases) {
      assert.equal(srv.normalizeFolderPath(input), expected, `srv normalize: ${input}`)
      assert.equal(webNormalize(input), expected, `web normalize: ${input}`)
    }

    const eqCases: [string, string, boolean][] = [
      ['D:/x/Photos', 'd:\\x\\photos\\', true],
      ['C:\\', 'c:/', true],
      ['C:/Photos//2025/', 'C:/Photos/2025', true],
      ['\\\\NAS\\Photos\\Trip\\', '//nas/photos/trip', true],
      ['/Users/Alice/Photos', '/users/alice/photos', false],
      ['/Users/Alice/Photos/', '/Users/Alice/Photos', true],
      ['//NAS/Photos', '/NAS/Photos', false],
    ]
    for (const [a, b, expected] of eqCases) {
      assert.equal(srv.samePath(a, b), expected, `srv samePath: ${a} vs ${b}`)
      assert.equal(webSamePath(a, b), expected, `web samePath: ${a} vs ${b}`)
      assert.equal(srv.pathCompareKey(a) === srv.pathCompareKey(b), expected)
      assert.equal(webCompareKey(a) === webCompareKey(b), expected)
    }

    assert.equal(srv.samePath(null, null), true)
    assert.equal(srv.samePath(undefined, undefined), true)
    assert.equal(srv.samePath(null, undefined), false)
    assert.equal(srv.samePath(null, 'C:/a'), false)
    assert.equal(webSamePath(null, null), true)
    assert.equal(webSamePath(null, 'C:/a'), false)

    // 前端 parentFolder 对 UNC 和盘符根正确截断
    assert.equal(webParentFolder('//NAS/Share'), null)
    assert.equal(webParentFolder('//NAS/Share/Trip'), '//NAS/Share')
    assert.equal(webParentFolder('C:/'), null)
    assert.equal(webParentFolder('C:/Photos'), 'C:/')
  })

  it('resolveWithinBase 阻止前缀碰撞和目录穿越', async () => {
    const { resolveWithinBase } = await import('../src/utils/folderPath')
    const base = path.join(home.dir, 'safe-base')
    assert.equal(resolveWithinBase(base, 'a.webp'), path.resolve(base, 'a.webp'))
    assert.throws(() => resolveWithinBase(base, '../safe-base-other/a.webp'), /Path traversal/)
    assert.throws(() => resolveWithinBase(base, '../evil.webp'), /Path traversal/)
  })

  it('scanRoot.isAncestorPath 与 pickOuterRoot 按路径形态比较', async () => {
    const { isAncestorPath, pickOuterRoot } = await import('../src/utils/scanRoot')
    assert.equal(isAncestorPath('D:/Photos', 'd:\\photos\\2025'), true)
    assert.equal(isAncestorPath('\\\\NAS\\Share', '//nas/share/2025'), true)
    assert.equal(isAncestorPath('/Users/Alice', '/users/alice/Photos'), false)
    assert.equal(isAncestorPath('/Users/Alice', '/Users/Alice/Photos'), true)
    assert.equal(isAncestorPath('//NAS/Share', '/NAS/Share/Sub'), false)
    // 同目录不同大小写优先保留已有 stored
    assert.equal(pickOuterRoot('d:/x/photos', 'D:/x/Photos'), 'd:/x/photos')
  })

  it('galleryFilterUrl 去重与 graphWires 读取旧大小写记忆键', () => {
    const f = decodeFilterQuery({ folder: ['D:\\Photos\\2025\\', 'd:/photos/2025', '/a/B', '/a/b'] })
    assert.equal(f.folders?.length, 3)

    const fakeStorage = {
      getItem: (k: string) =>
        k === PREVIEW_MODE_MEMORY_STORAGE_KEY
          ? JSON.stringify({ 'D:\\Photos\\A\\': 'on-demand', '\\\\NAS\\S\\B': 'eager' })
          : null,
    }
    const mem = readRememberedPreviewModes(fakeStorage)
    assert.equal(mem['d:/photos/a'], 'on-demand')
    assert.equal(mem['//nas/s/b'], 'eager')
  })
})

describe('resolveCanonicalPath 与端到端扫描/维护一致性', () => {
  let photosRoot = ''
  let otherRoot = ''
  let upperSlash = ''
  let lowerSlash = ''
  let backSlashTrail = ''

  before(async () => {
    const { prepareDB } = await import('../src/db')
    prepareDB()

    photosRoot = path.join(home.dir, 'MixedCasePhotos')
    otherRoot = path.join(home.dir, 'MovedPhotos')
    fs.mkdirSync(path.join(photosRoot, 'SubDir'), { recursive: true })
    fs.mkdirSync(otherRoot, { recursive: true })

    await sharp({ create: { width: 120, height: 90, channels: 3, background: { r: 220, g: 80, b: 60 } } })
      .jpeg({ quality: 80 })
      .toFile(path.join(photosRoot, 'ImgA.jpg'))
    await sharp({ create: { width: 120, height: 90, channels: 3, background: { r: 60, g: 140, b: 220 } } })
      .jpeg({ quality: 80 })
      .toFile(path.join(photosRoot, 'SubDir', 'ImgB.jpg'))

    const { resolveCanonicalPath } = await import('../src/utils/folderPath')
    upperSlash = resolveCanonicalPath(photosRoot)
    if (process.platform === 'win32') {
      lowerSlash = `${upperSlash[0].toLowerCase()}:${upperSlash.slice(2).toLowerCase()}`
      backSlashTrail = `${upperSlash.replace(/\//g, '\\')}\\`
    } else {
      lowerSlash = `${upperSlash}/`
      backSlashTrail = `${upperSlash}///`
    }
  })

  after(async () => {
    const { exiftool } = await import('exiftool-vendored')
    await exiftool.end()
    home.cleanup()
  })

  it('resolveCanonicalPath 还原硬盘真实大小写，不存在的后段原样保留', async () => {
    const { resolveCanonicalPath } = await import('../src/utils/folderPath')
    assert.equal(resolveCanonicalPath(lowerSlash), upperSlash)
    assert.equal(resolveCanonicalPath(backSlashTrail), upperSlash)
    const withMissing = resolveCanonicalPath(`${lowerSlash}/NoSuchDir/Leaf`)
    assert.equal(withMissing, `${upperSlash}/NoSuchDir/Leaf`)
    // UNC 保留前两段不报错
    assert.equal(resolveCanonicalPath('\\\\NoSuchHost\\Share\\Sub\\'), '//NoSuchHost/Share/Sub')
  })

  it('用三种写法扫描同一目录：只有一个图库、照片不翻倍、写法为硬盘真实大小写', async () => {
    const { getDB } = await import('../src/db')
    const { scanOnce } = await import('../src/services/scan')
    const { listLibraries } = await import('../src/services/libraries')
    const db = getDB()

    const r1 = await scanOnce(lowerSlash)
    assert.equal(r1.added, 2)
    const r2 = await scanOnce(upperSlash)
    assert.equal(r2.added, 0)
    assert.equal(r2.existingPhotos, 2)
    const r3 = await scanOnce(backSlashTrail)
    assert.equal(r3.added, 0)
    assert.equal(r3.existingPhotos, 2)

    const rows = db.prepare('SELECT id, scanRoot, storageKey FROM photos').all() as { id: string; scanRoot: string; storageKey: string }[]
    assert.equal(rows.length, 2)
    for (const row of rows) {
      assert.equal(row.scanRoot, upperSlash)
    }
    const libs = await listLibraries()
    assert.equal(libs.length, 1)
    assert.equal(libs[0].root, upperSlash)
  })

  it('图库设置、后台任务互斥、补齐任务、占用统计、重新指定位置、移除图库在不同写法下认成同一图库', async () => {
    const { getDB } = await import('../src/db')
    const { getPreviewMode, setPreviewMode, getDisabledFeatures, setFeatureDisabled, getLastScanAt } = await import('../src/services/librarySettings')
    const { enqueueTask, findActiveTask, cancelTask } = await import('../src/services/tasks')
    const { getThumbStatus } = await import('../src/services/thumbBackfill')
    const { getMiniThumbStatus } = await import('../src/services/miniThumbBackfill')
    const { getThumbhashStatus } = await import('../src/services/thumbhashBackfill')
    const { computeLibraryStorage } = await import('../src/services/libraryStorage')
    const { checkRelocate, applyRelocate } = await import('../src/services/libraryRelocate')
    const { hasPhotos, removeLibrary, estimateLibraryGeocode } = await import('../src/services/libraries')
    const db = getDB()

    // 图库设置
    setPreviewMode(upperSlash, 'off')
    setFeatureDisabled(upperSlash, 'heic', true)
    for (const v of [upperSlash, lowerSlash, backSlashTrail]) {
      assert.equal(getPreviewMode(v), 'off', `previewMode for ${v}`)
      assert.equal(getDisabledFeatures(v).heic, true, `heicDisabled for ${v}`)
      assert.ok(getLastScanAt(v), `lastScanAt for ${v}`)
    }

    // 后台任务互斥
    let release!: () => void
    const t = enqueueTask({ kind: 'thumb', target: upperSlash, run: () => new Promise<void>((res) => { release = res }) })
    try {
      for (const v of [upperSlash, lowerSlash, backSlashTrail]) {
        assert.ok(findActiveTask('thumb', v), `findActiveTask for ${v}`)
      }
    } finally {
      cancelTask(t.task.id)
      release?.()
    }

    // 补齐任务状态查询 & hasPhotos / estimateLibraryGeocode
    for (const v of [upperSlash, lowerSlash, backSlashTrail]) {
      assert.equal((await getThumbStatus(v)).total, 2, `thumb.total for ${v}`)
      assert.equal((await getMiniThumbStatus(v)).total, 2, `miniThumb.total for ${v}`)
      assert.equal((await getThumbhashStatus(v)).total, 2, `thumbhash.total for ${v}`)
      assert.equal(hasPhotos(v), true, `hasPhotos for ${v}`)
      assert.ok(estimateLibraryGeocode(v, 'fill'), `estimateGeocode for ${v}`)
    }

    // 占用统计：即便人为出现不同大小写 scanRoot 行，也归入同一项
    const storage = await computeLibraryStorage()
    assert.equal(storage.libraries.length, 1)
    assert.equal(storage.libraries[0].thumbs.files, 2)

    // 重新指定位置：用小写/反斜杠 oldRoot 也能找到图库，目标为同一目录不同大小写应报 same
    if (process.platform === 'win32') {
      await assert.rejects(() => checkRelocate(lowerSlash, upperSlash), { code: 'same' })
      await assert.rejects(() => checkRelocate(backSlashTrail, lowerSlash), { code: 'same' })
    }

    // 实际搬家并验证 filter.folders 重映射（无多余尾斜杠）
    fs.copyFileSync(path.join(photosRoot, 'ImgA.jpg'), path.join(otherRoot, 'ImgA.jpg'))
    fs.mkdirSync(path.join(otherRoot, 'SubDir'), { recursive: true })
    fs.copyFileSync(path.join(photosRoot, 'SubDir', 'ImgB.jpg'), path.join(otherRoot, 'SubDir', 'ImgB.jpg'))
    db.prepare("INSERT INTO albums (name, filter, createdAt, updatedAt) VALUES (?, ?, datetime('now'), datetime('now'))").run(
      'MoveFilterAlbum',
      JSON.stringify({ folders: [lowerSlash] }),
    )
    const relocated = await applyRelocate(lowerSlash, otherRoot)
    const movedCanonical = (await import('../src/utils/folderPath')).resolveCanonicalPath(otherRoot)
    assert.equal(relocated.newRoot, movedCanonical)
    const album = db.prepare("SELECT filter FROM albums WHERE name = 'MoveFilterAlbum'").get() as { filter: string }
    assert.deepEqual(JSON.parse(album.filter).folders, [movedCanonical])

    // 移除图库：传不同写法也能移除
    const removed = await removeLibrary(process.platform === 'win32' ? movedCanonical.toLowerCase() : `${movedCanonical}/`)
    assert.equal(removed?.removedPhotos, 2)
    assert.equal(hasPhotos(movedCanonical), false)
  })

  it('库里已有图库写法与硬盘不同时，用硬盘写法扫描会沿用库里写法且不重复入库', async () => {
    if (process.platform !== 'win32') return
    const { getDB } = await import('../src/db')
    const { scanOnce } = await import('../src/services/scan')
    const { listLibraries } = await import('../src/services/libraries')
    const db = getDB()

    // 人为构造与硬盘真实大小写不同的已有图库（全小写）
    const fakeStoredRoot = `${upperSlash[0].toLowerCase()}:${upperSlash.slice(2).toLowerCase()}`
    const fakeKeyA = `${fakeStoredRoot}/ImgA.jpg`
    const fakeKeyB = `${fakeStoredRoot}/SubDir/ImgB.jpg`
    const ins = db.prepare('INSERT INTO photos (id, title, storageKey, scanRoot, fileSize, lastModified, originalUrl) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const statA = fs.statSync(path.join(photosRoot, 'ImgA.jpg'))
    const statB = fs.statSync(path.join(photosRoot, 'SubDir', 'ImgB.jpg'))
    ins.run('legacy-id-a', 'ImgA', fakeKeyA, fakeStoredRoot, statA.size, statA.mtime.toISOString(), `/local-image/${encodeURIComponent(fakeKeyA)}`)
    ins.run('legacy-id-b', 'ImgB', fakeKeyB, fakeStoredRoot, statB.size, statB.mtime.toISOString(), `/local-image/${encodeURIComponent(fakeKeyB)}`)

    // 用硬盘真实大小写扫描
    const res = await scanOnce(upperSlash)
    assert.equal(res.added, 0)
    const rows = db.prepare('SELECT id, scanRoot, storageKey FROM photos ORDER BY id').all() as { id: string; scanRoot: string; storageKey: string }[]
    assert.equal(rows.length, 2)
    assert.equal(rows[0].id, 'legacy-id-a')
    assert.equal(rows[0].scanRoot, fakeStoredRoot)
    assert.equal(rows[1].id, 'legacy-id-b')
    assert.equal(rows[1].scanRoot, fakeStoredRoot)

    const libs = await listLibraries()
    assert.equal(libs.length, 1)
    assert.equal(libs[0].root, fakeStoredRoot)

    // 再删掉 ImgA 的临时副本测试清理（不碰原始 photosRoot 中的文件：改用独立目录）
    const cleanDir = path.join(home.dir, 'CleanupCase')
    fs.mkdirSync(cleanDir, { recursive: true })
    const cleanImg = path.join(cleanDir, 'Only.jpg')
    fs.copyFileSync(path.join(photosRoot, 'ImgA.jpg'), cleanImg)
    const s1 = await scanOnce(cleanDir.toLowerCase())
    assert.equal(s1.added, 1)
    fs.unlinkSync(cleanImg)
    const s2 = await scanOnce(cleanDir)
    assert.equal(s2.cleaned, 1)
    const left = db.prepare('SELECT COUNT(*) AS n FROM photos WHERE scanRoot LIKE ?').get('%CleanupCase%') as { n: number }
    assert.equal(left.n, 0)
  })

  it('prepareDB 迁移合并 librarySettings 里带尾斜杠 / 反斜杠的旧键', async () => {
    const { getDB, prepareDB } = await import('../src/db')
    const { getPreviewMode, getDisabledFeatures, getLastScanAt } = await import('../src/services/librarySettings')
    const db = getDB()

    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      'libraryPreviewModes',
      JSON.stringify({ 'd:\\old\\lib\\': 'off' }),
    )
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      'libraryDisabledFeatures',
      JSON.stringify({ 'd:/old/lib/': { heic: true }, 'D:/Old/Lib': { geocode: true } }),
    )
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      'libraryLastScanAt',
      JSON.stringify({ 'd:/old/lib/': '2026-01-01T00:00:00.000Z', 'd:/old/lib': '2026-06-01T00:00:00.000Z' }),
    )

    prepareDB()

    assert.equal(getPreviewMode('D:/Old/Lib'), 'off')
    assert.equal(getDisabledFeatures('D:/Old/Lib').heic, true)
    assert.equal(getDisabledFeatures('D:/Old/Lib').geocode, true)
    assert.equal(getLastScanAt('D:/Old/Lib'), '2026-06-01T00:00:00.000Z')
  })
})
