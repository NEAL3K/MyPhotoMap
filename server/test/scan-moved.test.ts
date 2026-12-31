import assert from 'node:assert/strict'
import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it, mock } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const { pickColumns, pickVersion, putPicks, pickDetails, setPickFolder } = await import('../src/services/picks')
const { addPhotos, listAlbumPhotos } = await import('../src/services/albums')
const { listMoveBatches, splitPhotos, undoSplit } = await import('../src/services/albumMoves')
const { startScanTask } = await import('../src/services/scanTask')
const { getTask } = await import('../src/services/tasks')
const { heicPreviewFileName, miniThumbFileName } = await import('../src/utils/cacheNames')
const { PATHS } = await import('../src/config')
const { finishText } = await import('../../web/src/composables/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

async function makeJpeg(filePath: string, r = 100, width = 64, height = 48) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  await sharp({ create: { width, height, channels: 3, background: { r, g: 120, b: 160 } } })
    .jpeg()
    .toFile(filePath)
}

function rowByKey(filePath: string) {
  const key = normalizeKey(path.resolve(filePath))
  return db.prepare('SELECT * FROM photos WHERE storageKey = ?').get(key) as any
}

function rowById(id: string) {
  return db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as any
}

function allRows() {
  return db.prepare('SELECT * FROM photos ORDER BY storageKey').all() as any[]
}

function moveFileWithMtime(from: string, to: string) {
  const stat = fs.statSync(from)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.renameSync(from, to)
  // 确保不同文件系统或重命名实现下修改时间保持一致
  fs.utimesSync(to, stat.atime, stat.mtime)
}

function copyFileWithMtime(from: string, to: string) {
  const stat = fs.statSync(from)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  fs.utimesSync(to, stat.atime, stat.mtime)
}

function resetState() {
  db.exec('DELETE FROM pick_links')
  db.exec('DELETE FROM album_moves')
  db.exec('DELETE FROM album_photos')
  db.exec('DELETE FROM albums')
  db.exec('DELETE FROM photos')
  db.exec('DROP TRIGGER IF EXISTS trg_fail_move_update')
  for (const dir of [PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
}

function makeAlbum(name: string, opts: { coverPhotoId?: string | null; filter?: Record<string, any> | null } = {}) {
  const now = new Date().toISOString()
  const info = db
    .prepare('INSERT INTO albums (name, coverPhotoId, filter, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
    .run(name, opts.coverPhotoId ?? null, opts.filter ? JSON.stringify(opts.filter) : null, now, now)
  return Number(info.lastInsertRowid)
}

function wait(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

beforeEach(() => {
  resetState()
})

after(async () => {
  mock.restoreAll()
  await exiftool.end()
  await home.cleanup()
})

describe('扫描移动检测', () => {
  it('挪动文件夹后保留照片 id、手动相册记录、相册封面、成片标记、手动地名，缩略图不重生成，且不改 filter.folders', async () => {
    const lib = path.join(home.dir, 'move-folder')
    const oldDir = path.join(lib, 'unsorted', 'kyoto')
    const newDir = path.join(lib, '2024', 'kyoto')
    const oldA = path.join(oldDir, 'a.jpg')
    const oldB = path.join(oldDir, 'b.jpg')
    await makeJpeg(oldA, 40)
    await makeJpeg(oldB, 140, 80, 60)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 2)

    const rowA1 = rowByKey(oldA)
    const rowB1 = rowByKey(oldB)
    assert.ok(rowA1 && rowB1)

    // 写入用户手动数据：手动相册加入/移出、封面、成片标记、手动地名、按文件夹筛选的相册
    const now = new Date().toISOString()
    const albumId = makeAlbum('京都精选', { coverPhotoId: rowA1.id })
    const oldFilter = { folders: [normalizeKey(path.resolve(oldDir))] }
    const folderAlbumId = makeAlbum('未整理京都', { filter: oldFilter })
    db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?)').run(albumId, rowA1.id, 1, now)
    db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?)').run(albumId, rowB1.id, -1, now)
    db.prepare("UPDATE photos SET portfolioPick = 1, rating = 5, userTags = json_array('海边'), placeOverride = ? WHERE id = ?").run('清水寺', rowA1.id)
    db.prepare('UPDATE photos SET portfolioPick = -1, placeOverride = ? WHERE id = ?').run('伏见稻荷', rowB1.id)

    // 把缩略图和迷你缩略图的 mtime 往回调，重扫后用于确认没有重新生成
    const thumbA = path.join(PATHS.THUMBS_BASE_PATH, rowA1.thumbnailKey)
    const thumbB = path.join(PATHS.THUMBS_BASE_PATH, rowB1.thumbnailKey)
    const miniA = path.join(PATHS.MINI_THUMBS_BASE_PATH, rowA1.miniThumbnailKey || miniThumbFileName(rowA1.id))
    const oldMtime = new Date('2020-01-01T00:00:00.000Z')
    fs.utimesSync(thumbA, oldMtime, oldMtime)
    fs.utimesSync(thumbB, oldMtime, oldMtime)
    fs.utimesSync(miniA, oldMtime, oldMtime)

    // 挪动整个文件夹到新位置
    fs.mkdirSync(path.dirname(newDir), { recursive: true })
    fs.renameSync(oldDir, newDir)

    const r2 = await scanOnce(lib, undefined, 2)
    assert.equal(r2.added, 0)
    assert.equal(r2.updated, 0)
    assert.equal(r2.cleaned, 0)
    assert.equal(r2.moved, 2)
    assert.equal(r2.existingPhotos, 2)
    assert.deepEqual(r2.fileDetails?.moved.sort(), ['a.jpg', 'b.jpg'])

    const newA = path.join(newDir, 'a.jpg')
    const newB = path.join(newDir, 'b.jpg')
    const newKeyA = normalizeKey(path.resolve(newA))
    const newKeyB = normalizeKey(path.resolve(newB))
    const rowA2 = rowById(rowA1.id)
    const rowB2 = rowById(rowB1.id)

    assert.equal(allRows().length, 2)
    assert.ok(rowA2 && rowB2)
    assert.equal(rowA2.storageKey, newKeyA)
    assert.equal(rowA2.originalUrl, `/local-image/${encodeURIComponent(newKeyA)}`)
    assert.equal(rowB2.storageKey, newKeyB)
    assert.equal(rowB2.originalUrl, `/local-image/${encodeURIComponent(newKeyB)}`)

    // 手动数据全部保留
    assert.equal(rowA2.portfolioPick, 1)
    assert.equal(rowA2.rating, 5)
    assert.equal(rowA2.userTags, '["海边"]')
    assert.equal(rowA2.placeOverride, '清水寺')
    assert.equal(rowB2.portfolioPick, -1)
    assert.equal(rowB2.placeOverride, '伏见稻荷')
    const album = db.prepare('SELECT coverPhotoId FROM albums WHERE id = ?').get(albumId) as any
    assert.equal(album.coverPhotoId, rowA1.id)
    const apRows = db.prepare('SELECT photoId, mode FROM album_photos WHERE albumId = ? ORDER BY mode DESC').all(albumId) as any[]
    assert.deepEqual(apRows, [
      { photoId: rowA1.id, mode: 1 },
      { photoId: rowB1.id, mode: -1 },
    ])

    // filter.folders 不改
    const folderAlbum = db.prepare('SELECT filter FROM albums WHERE id = ?').get(folderAlbumId) as any
    assert.deepEqual(JSON.parse(folderAlbum.filter), oldFilter)

    // 缩略图和迷你缩略图未被重新生成
    assert.equal(fs.statSync(thumbA).mtimeMs, oldMtime.getTime())
    assert.equal(fs.statSync(thumbB).mtimeMs, oldMtime.getTime())
    assert.equal(fs.statSync(miniA).mtimeMs, oldMtime.getTime())
  })

  it('HEIC 且 originalUrl 指向 /preview/ 时，挪动后保留 /preview/ 地址不改写', async () => {
    const lib = path.join(home.dir, 'move-heic')
    const oldPath = path.join(lib, 'from', 'img.jpg')
    const newPath = path.join(lib, 'to', 'img.jpg')
    await makeJpeg(oldPath, 90)
    await scanOnce(lib, undefined, 1)
    const row = rowByKey(oldPath)
    const previewName = heicPreviewFileName(row.id)
    const previewUrl = `/preview/${encodeURIComponent(previewName)}`
    const previewPath = path.join(PATHS.PREVIEWS_BASE_PATH, previewName)
    fs.writeFileSync(previewPath, 'heic-preview-content')
    const oldMtime = new Date('2020-02-02T00:00:00.000Z')
    fs.utimesSync(previewPath, oldMtime, oldMtime)
    db.prepare('UPDATE photos SET mimeType = ?, originalUrl = ? WHERE id = ?').run('image/heic', previewUrl, row.id)

    moveFileWithMtime(oldPath, newPath)
    const r = await scanOnce(lib, undefined, 1)
    assert.equal(r.moved, 1)
    assert.equal(r.added, 0)
    assert.equal(r.cleaned, 0)
    const afterRow = rowById(row.id)
    assert.equal(afterRow.storageKey, normalizeKey(path.resolve(newPath)))
    assert.equal(afterRow.originalUrl, previewUrl)
    assert.equal(fs.statSync(previewPath).mtimeMs, oldMtime.getTime())
  })

  it('单张文件挪到另一个子文件夹同样能认出', async () => {
    const lib = path.join(home.dir, 'move-single')
    const oldPath = path.join(lib, 'a', 'one.jpg')
    const keepPath = path.join(lib, 'a', 'stay.jpg')
    const newPath = path.join(lib, 'b', 'c', 'one.jpg')
    await makeJpeg(oldPath, 50)
    await makeJpeg(keepPath, 150)

    await scanOnce(lib, undefined, 2)
    const oldRow = rowByKey(oldPath)
    const thumbPath = path.join(PATHS.THUMBS_BASE_PATH, oldRow.thumbnailKey)
    const oldMtime = new Date('2020-03-03T00:00:00.000Z')
    fs.utimesSync(thumbPath, oldMtime, oldMtime)

    moveFileWithMtime(oldPath, newPath)
    const r = await scanOnce(lib, undefined, 2)
    assert.equal(r.moved, 1)
    assert.equal(r.added, 0)
    assert.equal(r.cleaned, 0)
    assert.equal(r.existingPhotos, 2)
    assert.equal(rowById(oldRow.id).storageKey, normalizeKey(path.resolve(newPath)))
    assert.equal(fs.statSync(thumbPath).mtimeMs, oldMtime.getTime())
  })

  it('普通重扫保留历史撤销，只有文件修改时间变化时也保护这次移动', async () => {
    const lib = path.join(home.dir, 'move-mtime')
    const file = path.join(lib, 'one.jpg')
    await makeJpeg(file)
    await scanOnce(lib, undefined, 1)
    const original = rowByKey(file)
    const a = makeAlbum('A')
    const b = makeAlbum('B')
    addPhotos(a, { ids: [original.id] })
    splitPhotos(a, { ids: [original.id], action: 'move', to: b })
    assert.equal((await scanOnce(lib, undefined, 1)).updated, 0)
    const [{ undo }] = listMoveBatches(a).moves
    assert.ok(undo)
    const stamp = new Date('2025-03-01T12:00:00Z')
    fs.utimesSync(file, stamp, stamp)
    assert.equal((await scanOnce(lib, undefined, 1)).updated, 1)
    const current = rowByKey(file)
    assert.equal(current.id, original.id)
    assert.equal(current.fileSize, original.fileSize)
    assert.notEqual(current.lastModified, original.lastModified)
    assert.equal(listMoveBatches(a).moves[0].undo, null)
    assert.throws(() => undoSplit(a, undo), (e: any) => e.status === 409)
    assert.equal(listAlbumPhotos(a, { limit: 10 }).photos.length, 0)
    assert.deepEqual(listAlbumPhotos(b, { limit: 10 }).photos.map(p => p.id), [original.id])
  })

  it('移到另一本相册后，原图换目录仍能撤销，同路径换图重扫后只跳过被换的照片', async () => {
    const lib = path.join(home.dir, 'move-album')
    const original = path.join(lib, 'one.jpg')
    const moved = path.join(lib, 'other', 'one.jpg')
    const shared = path.join(lib, 'two.jpg')
    await makeJpeg(original)
    await makeJpeg(shared)
    await scanOnce(lib, undefined, 1)
    const one = rowByKey(original).id
    const two = rowByKey(shared).id
    const a = makeAlbum('A')
    const b = makeAlbum('B')
    addPhotos(a, { ids: [two, one] })
    addPhotos(b, { ids: [two] })
    const move = () => splitPhotos(a, { ids: [two, one], action: 'move', to: b }).undo
    const members = (id: number) => listAlbumPhotos(id, { limit: 10 }).photos.map((p) => p.id).sort()

    const first = move()
    moveFileWithMtime(original, moved)
    assert.equal((await scanOnce(lib, undefined, 1)).moved, 1)
    assert.deepEqual(listMoveBatches(a).moves[0].undo, first)
    assert.deepEqual(undoSplit(a, first), { restored: 2, returnedIds: [two, one] })
    assert.deepEqual(members(a), [one, two].sort())
    assert.deepEqual(members(b), [two])

    const second = move()
    fs.renameSync(moved, path.join(home.dir, 'saved.jpg'))
    await makeJpeg(moved, 200, 128)
    assert.equal((await scanOnce(lib, undefined, 1)).updated, 1)
    assert.equal(rowByKey(moved).id, one)
    assert.equal(rowByKey(moved).width, 128)
    assert.deepEqual(listMoveBatches(a).moves[0].safeIds, [two])
    const skips = listMoveBatches(a).moves[0].skips
    assert.deepEqual(undoSplit(a, second), { restored: 1, skipped: 1, returnedIds: [two], skips })
    assert.deepEqual(members(a), [two])
    assert.deepEqual(members(b), [one, two].sort())
    const snapshot = () => ['albums', 'album_photos', 'album_moves', 'album_move_batches'].map((table) =>
      db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
    const before = snapshot()
    assert.throws(() => undoSplit(a, second), (e: any) => e.status === 409)
    assert.deepEqual(snapshot(), before)
  })

  it('移出图库后同路径换图重新入库，大小和修改时间相同也核对缩略图版本', async () => {
    const lib = path.join(home.dir, 'reimport')
    fs.mkdirSync(lib)
    const file = path.join(lib, 'one.png')
    const write = async (r: number) => {
      // 使用无压缩 PNG，让两张不同颜色的图有同样的字节数。
      await sharp({ create: { width: 64, height: 48, channels: 3, background: { r, g: 120, b: 160 } } })
        .png({ compressionLevel: 0 }).toFile(file)
      const stamp = new Date('2025-01-01T12:00:00Z')
      fs.utimesSync(file, stamp, stamp)
      assert.equal((await scanOnce(lib, undefined, 1)).added, 1)
      return rowByKey(file)
    }
    const original = await write(50)
    const a = makeAlbum('A')
    const b = makeAlbum('B')
    addPhotos(a, { ids: [original.id] })
    const { undo } = splitPhotos(a, { ids: [original.id], action: 'move', to: b })
    fs.renameSync(file, path.join(home.dir, 'saved.png'))
    assert.equal((await scanOnce(lib, undefined, 1)).cleaned, 1)
    const replacement = await write(200)
    for (const key of ['id', 'scanRoot', 'fileSize', 'lastModified', 'mimeType', 'width', 'height']) {
      assert.equal(replacement[key], original[key], key)
    }
    assert.notEqual(replacement.thumbnailUrl, original.thumbnailUrl)
    assert.equal(listMoveBatches(a).moves[0].undo, null)
    assert.throws(() => undoSplit(a, undo), (e: any) => e.status === 409)
  })

  it('挪动时改了文件名的不配对：旧的被清理、新的当新照片', async () => {
    const lib = path.join(home.dir, 'move-rename')
    const oldPath = path.join(lib, 'a', 'orig.jpg')
    const newPath = path.join(lib, 'b', 'renamed.jpg')
    await makeJpeg(oldPath, 75)

    await scanOnce(lib, undefined, 1)
    const oldId = rowByKey(oldPath).id

    moveFileWithMtime(oldPath, newPath)
    const r = await scanOnce(lib, undefined, 1)
    assert.equal(r.moved, 0)
    assert.equal(r.cleaned, 1)
    assert.equal(r.added, 1)
    assert.equal(rowById(oldId), undefined)
    assert.ok(rowByKey(newPath))
    assert.notEqual(rowByKey(newPath).id, oldId)
  })

  for (const scenario of ['未选片', '已选片', '只剩选片目录', '单独移出链接']) {
    it('移入其他文件夹再删除旧目录：' + scenario, { skip: process.platform !== 'win32' }, async () => {
      const lib = path.join(home.dir, 'move-files-' + scenario)
      const a = path.join(lib, 'A'), b = path.join(lib, 'B')
      const x = path.join(a, 'x.jpg'), stay = path.join(a, 'stay.jpg')
      const picked = path.join(a, 'MyPhotoMap_picked')
      await makeJpeg(x)
      await makeJpeg(stay, 60)
      if (scenario !== '只剩选片目录') fs.mkdirSync(b)
      await scanOnce(lib, undefined, 1)
      const row = db.prepare('SELECT ' + pickColumns + ' WHERE p.storageKey=?').get(normalizeKey(x)) as Parameters<typeof pickVersion>[0]
      const album = makeAlbum('旅行', { coverPhotoId: row.id })
      addPhotos(album, { ids: [row.id] })
      db.prepare('UPDATE photos SET portfolioPick=1, placeOverride=? WHERE id=?').run('湖畔', row.id)
      if (scenario !== '未选片') {
        const result = await putPicks({ mode: 'jpeg', photos: [{ id: row.id, version: pickVersion(row) }] })
        assert.equal(result.added, 1)
      }
      const links = () => db.prepare('SELECT * FROM pick_links').all()
      const before = links()
      const dest = path.join(b, 'x.jpg')
      if (scenario === '只剩选片目录') fs.renameSync(picked, b)
      else fs.renameSync(scenario === '单独移出链接' ? path.join(picked, 'x.jpg') : x, dest)
      fs.renameSync(stay, path.join(scenario === '单独移出链接' ? lib : b, 'stay.jpg'))
      fs.rmSync(a, { recursive: true })
      const { moved, added, removed, errors } = await scanOnce(lib, undefined, 1)
      const photo = rowByKey(dest)
      if (scenario === '未选片' || scenario === '已选片') {
        assert.deepEqual([moved, added, removed, errors], [2, 0, 0, 0])
        assert.deepEqual([photo.id, photo.portfolioPick, photo.placeOverride], [row.id, 1, '湖畔'])
        assert.equal(db.prepare('SELECT coverPhotoId FROM albums WHERE id=?').pluck().get(album), row.id)
        assert.equal(db.prepare('SELECT photoId FROM album_photos WHERE albumId=? AND mode=1').pluck().get(album), row.id)
      } else {
        assert.deepEqual([moved, added, removed, errors], [1, 1, 1, 0])
        assert.notEqual(photo.id, row.id)
      }
      assert.deepEqual(links(), before)
      assert.deepEqual((await pickDetails()).groups, [])
    })
  }

  it('扫描期间重选同一目录须等待，扫描后重选不重复入库', { skip: process.platform !== 'win32' }, async () => {
    const lib = path.join(home.dir, 'pick-reselect')
    const folder = path.join(lib, 'saved'), next = path.join(lib, 'moved')
    await makeJpeg(path.join(lib, 'a.jpg'))
    fs.mkdirSync(folder)
    await scanOnce(lib, undefined, 1)
    await setPickFolder(folder)
    try {
      const row = db.prepare('SELECT ' + pickColumns).get() as Parameters<typeof pickVersion>[0]
      assert.equal((await putPicks({ mode: 'jpeg', photos: [{ id: row.id, version: pickVersion(row) }] })).added, 1)
      fs.renameSync(folder, next)
      await makeJpeg(path.join(lib, 'other.jpg'), 50)
      const { task } = startScanTask(lib, 1)
      await assert.rejects(setPickFolder(next), { status: 409 })
      for (let i = 0; i < 200 && getTask(task.id)!.status !== 'done'; i++) await wait(25)
      const result = getTask(task.id)!
      assert.deepEqual([result.status, result.result?.added, allRows().length], ['done', 1, 2])
      await setPickFolder(next)
      assert.equal((await pickDetails()).groups[0].items[0].id, row.id)
    } finally {
      await setPickFolder(null)
    }
  })

  it('原图旁的选片随文件夹移动：原片保留编号与手动数据，登记同步移动且不重复入库', { skip: process.platform !== 'win32' }, async () => {
    const lib = path.join(home.dir, 'picked-move')
    const old = path.join(lib, 'old'), next = path.join(lib, 'new')
    const file = path.join(old, 'a.jpg')
    await makeJpeg(file)
    const bytes = fs.readFileSync(file)
    const ino = fs.statSync(file, { bigint: true }).ino
    await scanOnce(lib, undefined, 1)
    const row = db.prepare('SELECT ' + pickColumns).get() as Parameters<typeof pickVersion>[0]
    const album = makeAlbum('旅行', { coverPhotoId: row.id })
    db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?)').run(album, row.id, 1, new Date().toISOString())
    db.prepare('UPDATE photos SET portfolioPick=1, placeOverride=? WHERE id=?').run('山里', row.id)
    const pick = await putPicks({ mode: 'jpeg', photos: [{ id: row.id, version: pickVersion(row) }] })
    assert.equal(pick.added, 1)
    const links = () => db.prepare('SELECT * FROM pick_links').all()
    const before = links()
    assert.equal((await pickDetails()).groups.length, 1)
    fs.renameSync(old, next)
    const result = await scanOnce(lib, undefined, 1)
    assert.deepEqual([result.moved, result.added, result.cleaned, result.errors], [1, 0, 0, 0])
    const again = await scanOnce(lib, undefined, 1)
    assert.deepEqual([again.moved, again.added, again.cleaned, again.errors], [0, 0, 0, 0])
    const source = path.join(next, 'a.jpg'), copy = path.join(next, 'MyPhotoMap_picked', 'a.jpg')
    const photo = rowByKey(source)
    assert.deepEqual([photo.id, photo.portfolioPick, photo.placeOverride], [row.id, 1, '山里'])
    assert.equal(db.prepare('SELECT photoId FROM album_photos WHERE albumId=?').pluck().get(album), row.id)
    assert.equal(db.prepare('SELECT coverPhotoId FROM albums WHERE id=?').pluck().get(album), row.id)
    assert.equal(rowByKey(copy), undefined)
    assert.deepEqual(links(), [{ ...before[0] as object, source: normalizeKey(source), target: normalizeKey(copy) }])
    assert.equal((await pickDetails()).groups[0].items[0].id, row.id)
    for (const f of [source, copy]) {
      assert.deepEqual(fs.readFileSync(f), bytes)
      assert.equal(fs.statSync(f, { bigint: true }).ino, ino)
    }
  })

  it('同名 picked 不足以认定移动：用户已有链接、登记失效、同键副本或其他硬链接仍不配对', { skip: process.platform !== 'win32' }, async () => {
    const lib = path.join(home.dir, 'ambiguous-picks')
    const old = path.join(lib, 'old'), next = path.join(lib, 'new')
    const cases = ['user', 'stale', 'stamp', 'copy', 'extra', 'third']
    for (const name of cases) {
      const file = path.join(old, name + '.jpg')
      await makeJpeg(file)
      fs.utimesSync(file, 1600000000, 1600000000)
    }
    await scanOnce(lib, undefined, 1)
    const rows = db.prepare('SELECT ' + pickColumns).all() as Parameters<typeof pickVersion>[0][]
    fs.mkdirSync(path.join(old, 'MyPhotoMap_picked'))
    fs.linkSync(path.join(old, 'user.jpg'), path.join(old, 'MyPhotoMap_picked', 'user.jpg'))
    const pick = await putPicks({ mode: 'jpeg', photos: rows.map(row => ({ id: row.id, version: pickVersion(row) })) })
    assert.equal(pick.existing, 1)
    assert.equal(pick.added, cases.length - 1)
    db.prepare('UPDATE pick_links SET identity=? WHERE source=?').run('0:0', normalizeKey(path.join(old, 'stale.jpg')))
    db.prepare('UPDATE pick_sources SET mainStamp=mainStamp || ? WHERE photoId=?').run('0', rowByKey(path.join(old, 'stamp.jpg')).id)
    fs.renameSync(old, next)
    // 把链接挪出图库，换成相同时间和大小的独立副本，原文件的链接数仍为二。
    const copy = path.join(next, 'MyPhotoMap_picked', 'copy.jpg')
    fs.renameSync(copy, path.join(home.dir, 'aside.jpg'))
    copyFileWithMtime(path.join(next, 'copy.jpg'), copy)
    fs.linkSync(path.join(next, 'extra.jpg'), path.join(home.dir, 'outside.jpg'))
    copyFileWithMtime(path.join(next, 'third.jpg'), path.join(lib, 'third.jpg'))
    const result = await scanOnce(lib, undefined, 1)
    assert.deepEqual([result.moved, result.added, result.errors], [0, 2 * cases.length + 1, 0])
    for (const row of rows) assert.equal(rowById(row.id), undefined)
    for (const name of cases) {
      assert.ok(rowByKey(path.join(next, name + '.jpg')))
      assert.ok(rowByKey(path.join(next, 'MyPhotoMap_picked', name + '.jpg')))
    }
  })

  it('同名目录被换成用户新建的目录，移入相同硬链接也不隐藏', { skip: process.platform !== 'win32' }, async () => {
    const lib = path.join(home.dir, 'replaced-directory')
    const file = path.join(lib, 'source', 'a.jpg')
    await makeJpeg(file)
    await scanOnce(lib, undefined, 1)
    const row = db.prepare('SELECT ' + pickColumns).get() as Parameters<typeof pickVersion>[0]
    assert.equal((await putPicks({ mode:'jpeg', photos:[{ id: row.id, version: pickVersion(row) }] })).added, 1)
    const dir = path.join(lib, 'source', 'MyPhotoMap_picked')
    const other = path.join(home.dir, 'aside')
    fs.renameSync(dir, other)
    fs.mkdirSync(dir)
    fs.renameSync(path.join(other, 'a.jpg'), path.join(dir, 'a.jpg'))
    const after = await scanOnce(lib, undefined, 1)
    assert.deepEqual([after.added, after.moved, after.removed], [1,0,0])
    assert.equal(rowByKey(file).id, row.id)
    assert.notEqual(rowByKey(path.join(dir, 'a.jpg')).id, row.id)
    assert.deepEqual(await pickDetails(), { groups: [], hasRecords: true })
  })

  it('同名、同大小、同修改时间的副本（一消失两新增 / 两消失一新增）都不配对', async () => {
    const lib1 = path.join(home.dir, 'dup-1-to-2')
    const old1 = path.join(lib1, 'src', 'same.jpg')
    const new1a = path.join(lib1, 'd1', 'same.jpg')
    const new1b = path.join(lib1, 'd2', 'same.jpg')
    await makeJpeg(old1, 60)
    await scanOnce(lib1, undefined, 1)
    const old1Id = rowByKey(old1).id
    copyFileWithMtime(old1, new1a)
    copyFileWithMtime(old1, new1b)
    fs.unlinkSync(old1)

    const r1 = await scanOnce(lib1, undefined, 2)
    assert.equal(r1.moved, 0)
    assert.equal(r1.cleaned, 1)
    assert.equal(r1.added, 2)
    assert.equal(rowById(old1Id), undefined)

    resetState()

    const lib2 = path.join(home.dir, 'dup-2-to-1')
    const old2a = path.join(lib2, 's1', 'same.jpg')
    const old2b = path.join(lib2, 's2', 'same.jpg')
    const new2 = path.join(lib2, 'dst', 'same.jpg')
    await makeJpeg(old2a, 60)
    copyFileWithMtime(old2a, old2b)
    await scanOnce(lib2, undefined, 2)
    const old2aId = rowByKey(old2a).id
    const old2bId = rowByKey(old2b).id
    copyFileWithMtime(old2a, new2)
    fs.unlinkSync(old2a)
    fs.unlinkSync(old2b)

    const r2 = await scanOnce(lib2, undefined, 2)
    assert.equal(r2.moved, 0)
    assert.equal(r2.cleaned, 2)
    assert.equal(r2.added, 1)
    assert.equal(rowById(old2aId), undefined)
    assert.equal(rowById(old2bId), undefined)
  })

  it('文件内容大小或修改时间变了都不配对', async () => {
    const lib = path.join(home.dir, 'move-modified')
    const oldSize = path.join(lib, 'old', 'size.jpg')
    const newSize = path.join(lib, 'new', 'size.jpg')
    const oldTime = path.join(lib, 'old', 'time.jpg')
    const newTime = path.join(lib, 'new', 'time.jpg')
    await makeJpeg(oldSize, 30, 64, 48)
    await makeJpeg(oldTime, 80, 64, 48)

    await scanOnce(lib, undefined, 2)
    const oldSizeId = rowByKey(oldSize).id
    const oldTimeId = rowByKey(oldTime).id
    const sizeStat = fs.statSync(oldSize)
    const timeStat = fs.statSync(oldTime)

    // 大小变了但保留相同 mtime
    fs.unlinkSync(oldSize)
    await makeJpeg(newSize, 30, 128, 96)
    fs.utimesSync(newSize, sizeStat.atime, sizeStat.mtime)
    assert.notEqual(fs.statSync(newSize).size, sizeStat.size)

    // 大小不变但改了 mtime
    moveFileWithMtime(oldTime, newTime)
    const changedMtime = new Date(timeStat.mtime.getTime() + 5000)
    fs.utimesSync(newTime, changedMtime, changedMtime)

    const r = await scanOnce(lib, undefined, 2)
    assert.equal(r.moved, 0)
    assert.equal(r.cleaned, 2)
    assert.equal(r.added, 2)
    assert.equal(rowById(oldSizeId), undefined)
    assert.equal(rowById(oldTimeId), undefined)
  })

  it('子文件夹读不到时，其下照片不参与配对、不被清理', async () => {
    const lib = path.join(home.dir, 'move-unreadable-dir')
    const lockedDir = path.join(lib, 'locked')
    const oldLocked = path.join(lockedDir, 'secret.jpg')
    const copiedNew = path.join(lib, 'other', 'secret.jpg')
    await makeJpeg(oldLocked, 95)

    await scanOnce(lib, undefined, 1)
    const oldId = rowByKey(oldLocked).id
    copyFileWithMtime(oldLocked, copiedNew)

    const lockedNorm = normalizeKey(path.resolve(lockedDir))
    const origReaddir = fsp.readdir.bind(fsp)
    mock.method(fsp, 'readdir', async (dir: any, opts: any) => {
      if (normalizeKey(path.resolve(String(dir))) === lockedNorm) {
        const err: any = new Error('permission denied')
        err.code = 'EACCES'
        throw err
      }
      return origReaddir(dir, opts)
    })

    try {
      const r = await scanOnce(lib, undefined, 2)
      assert.equal(r.moved, 0)
      assert.equal(r.cleaned, 0)
      assert.equal(r.added, 1)
      assert.deepEqual(r.unreadableDirs, [lockedNorm])
      assert.ok(rowById(oldId), '读不到的子文件夹下的记录不应参与配对或被清理')
    } finally {
      mock.restoreAll()
    }
  })

  it('单个旧文件 stat 报非 ENOENT/ENOTDIR 错误时，不参与配对、不被清理', async () => {
    const lib = path.join(home.dir, 'move-stat-eacces')
    const oldBlocked = path.join(lib, 'a', 'blocked.jpg')
    const copiedNew = path.join(lib, 'b', 'blocked.jpg')
    await makeJpeg(oldBlocked, 110)

    await scanOnce(lib, undefined, 1)
    const oldId = rowByKey(oldBlocked).id
    copyFileWithMtime(oldBlocked, copiedNew)
    fs.unlinkSync(oldBlocked)

    const blockedNorm = normalizeKey(path.resolve(oldBlocked))
    const origStatSync = fs.statSync.bind(fs)
    mock.method(fs, 'statSync', (p: any, opts: any) => {
      if (normalizeKey(path.resolve(String(p))) === blockedNorm) {
        const err: any = new Error('permission denied')
        err.code = 'EACCES'
        throw err
      }
      return origStatSync(p, opts)
    })

    try {
      const r = await scanOnce(lib, undefined, 2)
      assert.equal(r.moved, 0)
      assert.equal(r.cleaned, 0)
      assert.equal(r.added, 1)
      assert.ok(rowById(oldId))
    } finally {
      mock.restoreAll()
    }
  })

  it('挪到另一个图库的不配对', async () => {
    const libA = path.join(home.dir, 'lib-a')
    const libB = path.join(home.dir, 'lib-b')
    const pathA = path.join(libA, 'cross.jpg')
    const pathB = path.join(libB, 'cross.jpg')
    await makeJpeg(pathA, 65)
    fs.mkdirSync(libB, { recursive: true })

    await scanOnce(libA, undefined, 1)
    const idA = rowByKey(pathA).id

    moveFileWithMtime(pathA, pathB)
    const rA = await scanOnce(libA, undefined, 1)
    assert.equal(rA.moved, 0)
    assert.equal(rA.cleaned, 1)
    assert.equal(rowById(idA), undefined)

    const rB = await scanOnce(libB, undefined, 1)
    assert.equal(rB.moved, 0)
    assert.equal(rB.added, 1)
    assert.ok(rowByKey(pathB))
    assert.notEqual(rowByKey(pathB).id, idA)
  })

  it('嵌套图库：扫外层图库时能认出内层图库里挪动的照片，scanRoot 扩到外层', async () => {
    const outer = path.join(home.dir, 'outer-lib')
    const inner = path.join(outer, 'inner-lib')
    const oldPath = path.join(inner, 'sub1', 'nested.jpg')
    const newPath = path.join(inner, 'sub2', 'nested.jpg')
    await makeJpeg(oldPath, 130)

    await scanOnce(inner, undefined, 1)
    const oldRow = rowByKey(oldPath)
    assert.equal(oldRow.scanRoot, normalizeKey(path.resolve(inner)))

    moveFileWithMtime(oldPath, newPath)
    const r = await scanOnce(outer, undefined, 1)
    assert.equal(r.moved, 1)
    assert.equal(r.added, 0)
    assert.equal(r.cleaned, 0)
    const afterRow = rowById(oldRow.id)
    assert.equal(afterRow.storageKey, normalizeKey(path.resolve(newPath)))
    assert.equal(afterRow.scanRoot, normalizeKey(path.resolve(outer)))
  })

  it('第一遍被取消不配对；配对后第二遍中途取消保留已提交的移动记录', async () => {
    const lib = path.join(home.dir, 'move-cancel')
    const oldMoved = path.join(lib, 'a', 'm.jpg')
    const newMoved = path.join(lib, 'b', 'm.jpg')
    const newExtra = path.join(lib, 'b', 'extra.jpg')
    await makeJpeg(oldMoved, 50)
    await scanOnce(lib, undefined, 1)
    const oldId = rowByKey(oldMoved).id

    moveFileWithMtime(oldMoved, newMoved)
    await makeJpeg(newExtra, 180)

    // 第一遍前/配对前取消：不配对
    const r1 = await scanOnce(lib, undefined, 1, () => true)
    assert.equal(r1.cancelled, true)
    assert.equal(r1.moved, 0)
    assert.equal(r1.added, 0)
    assert.equal(r1.cleaned, 0)
    assert.equal(rowById(oldId).storageKey, normalizeKey(path.resolve(oldMoved)))

    // 配对提交后，第二遍处理完第 1 张时取消：移动记录保留
    let processed = 0
    const r2 = await scanOnce(lib, (p) => { processed = p.processed }, 1, () => processed >= 1)
    assert.equal(r2.cancelled, true)
    assert.equal(r2.moved, 1)
    assert.equal(r2.cleaned, 0)
    assert.equal(rowById(oldId).storageKey, normalizeKey(path.resolve(newMoved)))
  })

  it('根目录在配对前不可访问时不配对、不清理', async () => {
    const lib = path.join(home.dir, 'move-root-gone')
    const movedRoot = path.join(home.dir, 'move-root-gone-tmp')
    const oldPath = path.join(lib, 'a', 'x.jpg')
    const newPath = path.join(lib, 'b', 'x.jpg')
    await makeJpeg(oldPath, 70)
    await scanOnce(lib, undefined, 1)
    const oldId = rowByKey(oldPath).id
    moveFileWithMtime(oldPath, newPath)

    const libNorm = normalizeKey(path.resolve(lib))
    const origStatSync = fs.statSync.bind(fs)
    let firstChecked = false
    mock.method(fs, 'statSync', (p: any, opts: any) => {
      if (normalizeKey(path.resolve(String(p))) === libNorm) {
        if (!firstChecked) {
          firstChecked = true
          fs.renameSync(lib, movedRoot)
        }
        const err: any = new Error('ENOENT')
        err.code = 'ENOENT'
        throw err
      }
      return origStatSync(p, opts)
    })

    try {
      const r = await scanOnce(lib, undefined, 1)
      assert.equal(r.moved, 0)
      assert.equal(r.cleaned, 0)
      assert.equal(r.cleanupSkipped, true)
      assert.equal(rowById(oldId).storageKey, normalizeKey(path.resolve(oldPath)))
    } finally {
      mock.restoreAll()
      if (fs.existsSync(movedRoot) && !fs.existsSync(lib)) fs.renameSync(movedRoot, lib)
    }
  })

  it('配对事务任一条失败时整体回滚，按不配对继续扫描', async () => {
    const lib = path.join(home.dir, 'move-tx-fail')
    const oldA = path.join(lib, 'a', 'p1.jpg')
    const oldB = path.join(lib, 'a', 'p2.jpg')
    const newA = path.join(lib, 'b', 'p1.jpg')
    const newB = path.join(lib, 'b', 'p2.jpg')
    await makeJpeg(oldA, 40)
    await makeJpeg(oldB, 140)
    await scanOnce(lib, undefined, 2)
    const idA = rowByKey(oldA).id
    const idB = rowByKey(oldB).id

    moveFileWithMtime(oldA, newA)
    moveFileWithMtime(oldB, newB)

    // 让第二条配对 UPDATE 抛出错误，验证第一条也被回滚
    db.exec(`
      CREATE TRIGGER trg_fail_move_update
      BEFORE UPDATE OF storageKey ON photos
      WHEN NEW.storageKey LIKE '%/b/p2.jpg'
      BEGIN
        SELECT RAISE(ABORT, 'simulated move failure');
      END;
    `)

    const r = await scanOnce(lib, undefined, 2)
    assert.equal(r.moved, 0)
    assert.equal(r.cleaned, 2)
    assert.equal(r.added, 2)
    assert.equal(rowById(idA), undefined)
    assert.equal(rowById(idB), undefined)
    assert.ok(rowByKey(newA))
    assert.ok(rowByKey(newB))
  })

  it('startScanTask 分开报告移动、照片移除和缩略图清理', async () => {
    const lib = path.join(home.dir, 'move-task-summary')
    const oldPath = path.join(lib, 'a', 't.jpg')
    const newPath = path.join(lib, 'b', 't.jpg')
    await makeJpeg(oldPath, 120)
    await scanOnce(lib, undefined, 1)
    moveFileWithMtime(oldPath, newPath)

    const { task } = startScanTask(lib, 1)
    for (let i = 0; i < 200 && getTask(task.id)!.status !== 'done'; i++) await wait(25)
    const done = getTask(task.id)!
    assert.equal(done.status, 'done')
    assert.equal((done.result as any).moved, 1)
    assert.equal((done.result as any).added, 0)
    assert.equal((done.result as any).cleaned, 0)
    assert.equal(done.result?.removed, 0)

    fs.unlinkSync(path.join(PATHS.THUMBS_BASE_PATH, rowByKey(newPath).thumbnailKey))
    fs.unlinkSync(newPath)
    const next = startScanTask(lib, 1).task
    for (let i = 0; i < 200 && getTask(next.id)!.status !== 'done'; i++) await wait(25)
    const removed = getTask(next.id)!
    assert.equal(removed.status, 'done')
    assert.equal(removed.result?.removed, 1)
    assert.equal(removed.result?.cleaned, 0)
  })
})

describe('finishText 扫描移动提示', () => {
  const baseTask = (result: Record<string, any>, status: 'done' | 'cancelled' = 'done') => ({
    id: 't1',
    kind: 'scan' as const,
    target: 'D:/Photos',
    status,
    cancelling: false,
    processed: 1,
    total: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    result,
  })

  it('只挪照片时显示「扫描完成：移动 N 张」', () => {
    assert.deepEqual(finishText(baseTask({ added: 0, moved: 12, updated: 0, cleaned: 0 })), {
      text: '扫描完成：移动 12 张',
      warn: false,
    })
  })

  it('有新增和移动时，「移动」位于「新增」之后、「更新」之前', () => {
    assert.deepEqual(finishText(baseTask({ added: 3, moved: 12, updated: 2, cleaned: 1 })), {
      text: '扫描完成：新增 3 张，移动 12 张，更新 2 张，清理 1 张',
      warn: false,
    })
    assert.deepEqual(finishText(baseTask({ added: 3, moved: 5 })), {
      text: '扫描完成：新增 3 张，移动 5 张',
      warn: false,
    })
  })

  it('moved 为 0 时不显示；取消时不追加移动数', () => {
    assert.deepEqual(finishText(baseTask({ added: 2, moved: 0 })), {
      text: '扫描完成：新增 2 张',
      warn: false,
    })
    assert.deepEqual(finishText(baseTask({ added: 0, moved: 4 }, 'cancelled')), {
      text: '扫描已停止',
      warn: false,
    })
    assert.deepEqual(finishText(baseTask({ added: 2, moved: 4 }, 'cancelled')), {
      text: '扫描已停止：已新增 2 张',
      warn: false,
    })
  })
})
