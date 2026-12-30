import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce } = await import('../src/services/scan')
const { PATHS } = await import('../src/config')
const { normalizeKey } = await import('../src/utils/keys')
const { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } = await import('../src/utils/cacheNames')
const { checkRelocate, applyRelocate, RelocateError } = await import('../src/services/libraryRelocate')
const { getPreviewMode, setPreviewMode, setLastScanAt, getLastScanAt } = await import('../src/services/librarySettings')
const { enqueueTask, cancelTask } = await import('../src/services/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

const key = (p: string) => normalizeKey(path.resolve(p))

async function makeLibrary(root: string) {
  fs.mkdirSync(path.join(root, '2025', 'sub'), { recursive: true })
  const names = ['a.jpg', 'b.jpg', path.join('2025', 'c.jpg'), path.join('2025', 'sub', 'd.jpg')]
  for (let i = 0; i < names.length; i++) {
    // 前两张做成大图（超过 1250 万像素），扫描时会同时生成高像素预览
    const big = i < 2
    await sharp({ create: { width: big ? 4200 : 64, height: big ? 3200 : 48, channels: 3, background: { r: 30 * i + 20, g: 90, b: 140 } } })
      .jpeg({ quality: 30 })
      .toFile(path.join(root, names[i]))
  }
  return names
}

type Row = Record<string, any>
const photosOf = (root: string) => db.prepare('SELECT * FROM photos WHERE scanRoot = ? ORDER BY storageKey').all(root) as Row[]

describe('重新指定图库位置', () => {
  const oldDir = path.join(home.dir, 'disk1', 'Trip')
  const newDir = path.join(home.dir, 'disk2', 'moved', 'Trip')
  const oldRoot = key(oldDir)
  const newRoot = key(newDir)
  let idByRel: Record<string, string> = {}
  let albumId = 0

  it('准备：扫描旧位置的图库，并留下相册里的手动记录、文件夹条件、图库设置', async () => {
    await makeLibrary(oldDir)
    setPreviewMode(oldRoot, 'eager') // 要让扫描生成高像素预览
    const r = await scanOnce(oldDir, undefined, 2)
    assert.equal(r.added, 4)

    const rows = photosOf(oldRoot)
    assert.equal(rows.length, 4)
    assert.ok(rows.some((p) => p.previewKey), '大图应生成了高像素预览')
    for (const p of rows) idByRel[p.storageKey.slice(oldRoot.length + 1)] = p.id

    const now = new Date().toISOString()
    albumId = Number(
      db
        .prepare('INSERT INTO albums (name, coverPhotoId, filter, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
        .run('旅行', idByRel['a.jpg'], JSON.stringify({ folders: [`${oldRoot}/2025`, 'E:/其他/不动'] }), now, now).lastInsertRowid,
    )
    db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, 1, ?)').run(albumId, idByRel['b.jpg'], now)
    db.prepare('INSERT INTO album_moves (photoId, fromAlbumId, toAlbumId, movedAt) VALUES (?, ?, ?, ?)').run(idByRel['b.jpg'], albumId, albumId, now)
    db.prepare('INSERT INTO dismissed_suggestions (presetId, title, dateFrom, dateTo, filter, dismissedAt) VALUES (?, ?, ?, ?, ?, ?)').run(
      'trip', 't', '2025-01-01', '2025-01-02', JSON.stringify({ folders: [oldRoot] }), now,
    )

    setPreviewMode(oldRoot, 'on-demand')
    setLastScanAt(oldRoot, '2026-12-20T09:00:00.000Z')
  })

  it('搬家：文件夹移到新位置，其中一张被删掉', () => {
    fs.mkdirSync(path.dirname(newDir), { recursive: true })
    fs.renameSync(oldDir, newDir)
    fs.rmSync(path.join(newDir, '2025', 'sub', 'd.jpg'))
  })

  it('核对：按相对路径统计找到几张，不改数据', async () => {
    const before = JSON.stringify(photosOf(oldRoot))
    const r = await checkRelocate(oldRoot, newDir)
    assert.equal(r.total, 4)
    assert.equal(r.found, 3)
    assert.equal(r.oldRoot, oldRoot)
    assert.equal(r.newRoot, newRoot)
    assert.equal(JSON.stringify(photosOf(oldRoot)), before)
  })

  it('找到 0 张时拒绝应用，数据不变；就是原位置、不存在的文件夹也拒绝', async () => {
    const empty = path.join(home.dir, 'empty')
    fs.mkdirSync(empty, { recursive: true })
    const c = await checkRelocate(oldRoot, empty)
    assert.equal(c.found, 0)
    assert.equal(c.total, 4)

    const before = JSON.stringify(photosOf(oldRoot))
    await assert.rejects(applyRelocate(oldRoot, empty), (e: any) => e instanceof RelocateError && e.code === 'empty')
    assert.equal(JSON.stringify(photosOf(oldRoot)), before)

    await assert.rejects(checkRelocate(oldRoot, oldRoot), (e: any) => e.code === 'same')
    await assert.rejects(checkRelocate(oldRoot, path.join(home.dir, 'nope')), (e: any) => e.code === 'not-dir')
    await assert.rejects(checkRelocate(oldRoot + '/不存在的图库', newDir), (e: any) => e.code === 'no-library')
  })

  it('有后台任务在跑时拒绝', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { task } = enqueueTask({ kind: 'geocode', target: oldRoot, run: async () => void (await gate) })
    try {
      await assert.rejects(applyRelocate(oldRoot, newDir), (e: any) => e.code === 'busy')
    } finally {
      release()
      cancelTask(task.id)
      await new Promise((r) => setTimeout(r, 20))
    }
  })

  it('和别的图库重叠时拒绝', async () => {
    const other = path.join(home.dir, 'disk2', 'other')
    fs.mkdirSync(other, { recursive: true })
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#789' } }).jpeg().toFile(path.join(other, 'o.jpg'))
    await scanOnce(other, undefined, 1)
    // 新位置落在别的图库里面 / 把别的图库包在里面
    await assert.rejects(checkRelocate(oldRoot, other), (e: any) => e.code === 'overlap' && /other/.test(e.message))
    await assert.rejects(checkRelocate(oldRoot, path.join(home.dir, 'disk2')), (e: any) => e.code === 'overlap')
    db.prepare('DELETE FROM photos WHERE scanRoot = ?').run(key(other))
  })

  let thumbBefore: { id: string; name: string; mtimeMs: number }[] = []

  it('应用：路径、扫描根目录改到新位置，照片 id、相册记录和缓存文件名均不变', async () => {
    const olds = photosOf(oldRoot)
    thumbBefore = olds.map((p) => ({ id: p.id, name: p.thumbnailKey, mtimeMs: fs.statSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)).mtimeMs }))

    const r = await applyRelocate(oldRoot, newDir)
    assert.equal(r.relocated, 4)
    assert.equal(r.found, 3)
    assert.equal(photosOf(oldRoot).length, 0)

    const rows = photosOf(newRoot)
    assert.equal(rows.length, 4)
    for (const p of rows) {
      const rel = p.storageKey.slice(newRoot.length + 1)
      const prev = olds.find((x) => x.id === p.id)!
      assert.equal(p.id, idByRel[rel], `${rel} 的 id 应保持不变`)
      assert.equal(p.scanRoot, newRoot)
      assert.equal(p.originalUrl, `/local-image/${encodeURIComponent(p.storageKey)}`)
      // 缓存文件名由照片 id 推出，搬家后不变、也没有被改名
      assert.equal(p.thumbnailKey, thumbFileName(p.id))
      assert.equal(p.thumbnailUrl, prev.thumbnailUrl)
      assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)), '缩略图应原地保留')
      assert.equal(p.miniThumbnailKey, miniThumbFileName(p.id))
      assert.equal(p.miniThumbnailUrl, prev.miniThumbnailUrl)
      assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, p.miniThumbnailKey)), '迷你缩略图应原地保留')
      if (p.previewKey) {
        assert.equal(p.previewKey, screenPreviewFileName(p.id))
        assert.equal(p.previewUrl, prev.previewUrl)
        assert.ok(fs.existsSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, p.previewKey)), '高像素预览应原地保留')
      }
      assert.equal(
        fs.statSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)).mtimeMs,
        thumbBefore.find((t) => t.id === p.id)!.mtimeMs,
      )
    }

    // 相册手动记录、封面、移动记录按照片 id 记，原样对得上
    assert.equal((db.prepare('SELECT photoId FROM album_photos WHERE albumId = ?').get(albumId) as any).photoId, idByRel['b.jpg'])
    assert.equal((db.prepare('SELECT coverPhotoId FROM albums WHERE id = ?').get(albumId) as any).coverPhotoId, idByRel['a.jpg'])
    assert.equal((db.prepare('SELECT photoId FROM album_moves').get() as any).photoId, idByRel['b.jpg'])

    // 按文件夹路径写的条件换到新位置，别处的路径不动
    const f = JSON.parse((db.prepare('SELECT filter FROM albums WHERE id = ?').get(albumId) as any).filter)
    assert.deepEqual(f.folders, [`${newRoot}/2025`, 'E:/其他/不动'])
    const d = JSON.parse((db.prepare('SELECT filter FROM dismissed_suggestions').get() as any).filter)
    assert.deepEqual(d.folders, [newRoot])

    // 图库设置跟着换到新根
    assert.equal(getPreviewMode(newRoot), 'on-demand')
    assert.equal(getPreviewMode(oldRoot), 'on-demand') // 旧位置的记录已搬走，回到默认
    assert.equal(getLastScanAt(newRoot), '2026-12-20T09:00:00.000Z')
    assert.equal(getLastScanAt(oldRoot), null)
  })

  it('改位置后再扫描：已有照片判为未变化，不重复入库、不重新生成；没找到的按已删除处理', async () => {
    const before = photosOf(newRoot)
    const stamps = before.map((p) => fs.statSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)).mtimeMs)

    const r = await scanOnce(newDir, undefined, 2)
    assert.equal(r.added, 0, '不能把照片重复插入一遍')
    assert.equal(r.updated, 0, '不能重新生成')
    assert.equal(r.existingPhotos, 3)
    assert.equal(r.cleaned, 1)

    const after = photosOf(newRoot)
    assert.equal(after.length, 3, '没找到的那张按已删除处理')
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM photos').get() as any).n, 3)
    for (const p of after) {
      const b = before.find((x) => x.id === p.id)!
      assert.equal(p.thumbnailKey, b.thumbnailKey)
      assert.equal(p.previewUrl, b.previewUrl)
      assert.equal(p.thumbnailUrl, b.thumbnailUrl)
      assert.equal(fs.statSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)).mtimeMs, stamps[before.indexOf(b)])
    }
    // 相册里的手动记录与封面仍然对得上
    assert.ok(after.some((p) => p.id === idByRel['a.jpg']))
    assert.ok(after.some((p) => p.id === idByRel['b.jpg']))
  })

  it('旧位置之后又放进新照片：生成不同的 id，不和已搬走的照片撞车', async () => {
    fs.mkdirSync(oldDir, { recursive: true })
    await sharp({ create: { width: 40, height: 40, channels: 3, background: '#a33' } }).jpeg().toFile(path.join(oldDir, 'a.jpg'))
    const r = await scanOnce(oldDir, undefined, 1)
    assert.equal(r.added, 1)
    assert.equal(r.errors, 0)
    const fresh = photosOf(oldRoot)
    assert.equal(fresh.length, 1)
    assert.notEqual(fresh[0].id, idByRel['a.jpg'])
    assert.equal(photosOf(newRoot).length, 3)
    // 新旧两个位置的缓存文件互不覆盖
    assert.notEqual(fresh[0].thumbnailKey, photosOf(newRoot)[0].thumbnailKey)
    assert.ok(photosOf(newRoot).every((p) => fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey))))
  })
})

describe('重新指定图库位置：HEIC 转换图与新旧路径互相嵌套', () => {
  it('HEIC 转换图和缩略图按 id 命名，搬进旧根子目录后文件名和 originalUrl 均不变且互不覆盖', async () => {
    const rootA = key(path.join(home.dir, 'nest', 'P'))
    fs.mkdirSync(path.join(rootA, 'P'), { recursive: true })
    fs.mkdirSync(PATHS.PREVIEWS_BASE_PATH, { recursive: true })
    fs.mkdirSync(PATHS.THUMBS_BASE_PATH, { recursive: true })

    // 旧根下有 x.heic 和 P/x.heic；整体搬进旧根自己的子文件夹 P 之后，路径发生嵌套，但缓存按 id 命名完全不动
    const mk = (id: string, rel: string) => {
      const storageKey = `${rootA}/${rel}`
      const jpg = heicPreviewFileName(id)
      const thumb = thumbFileName(id)
      fs.writeFileSync(path.join(PATHS.PREVIEWS_BASE_PATH, jpg), `heic-preview:${rel}`)
      fs.writeFileSync(path.join(PATHS.THUMBS_BASE_PATH, thumb), `thumb:${rel}`)
      db.prepare('INSERT INTO photos (id, storageKey, thumbnailKey, thumbnailUrl, originalUrl, mimeType, scanRoot) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id, storageKey, thumb, `/thumb/${thumb}?v=1`, `/preview/${encodeURIComponent(jpg)}`, 'image/heic', rootA,
      )
      fs.mkdirSync(path.dirname(storageKey), { recursive: true })
    }
    mk('h1', 'x.heic')
    mk('h2', 'P/x.heic')
    // 新位置：把文件放到 P 下面（x.heic → P/x.heic，P/x.heic → P/P/x.heic）
    fs.mkdirSync(path.join(rootA, 'P', 'P'), { recursive: true })
    fs.writeFileSync(path.join(rootA, 'P', 'x.heic'), 'a')
    fs.writeFileSync(path.join(rootA, 'P', 'P', 'x.heic'), 'b')

    const newDir = path.join(rootA, 'P')
    const r = await applyRelocate(rootA, newDir)
    assert.equal(r.relocated, 2)

    const rows = Object.fromEntries((db.prepare('SELECT * FROM photos WHERE scanRoot = ?').all(`${rootA}/P`) as Row[]).map((p) => [p.id, p]))
    for (const [id, rel] of [['h1', 'x.heic'], ['h2', 'P/x.heic']] as const) {
      const p = rows[id]
      assert.equal(p.storageKey, `${rootA}/P/${rel}`)
      const jpg = heicPreviewFileName(id)
      assert.equal(p.originalUrl, `/preview/${encodeURIComponent(jpg)}`)
      assert.equal(fs.readFileSync(path.join(PATHS.PREVIEWS_BASE_PATH, jpg), 'utf8'), `heic-preview:${rel}`, `${rel} 的转换图内容应对得上`)
      assert.equal(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey), 'utf8'), `thumb:${rel}`)
    }
  })
})

it('重新指定图库位置只保护换根照片，另一图库的移出仍可撤销', async () => {
  const { createAlbum, removePhotos, addPhotos } = await import('../src/services/albums')
  const { listMoveBatches, undoSplit } = await import('../src/services/albumMoves')
  const old = key(path.join(home.dir, 'before')), dest = key(path.join(home.dir, 'after'))
  fs.mkdirSync(dest)
  fs.writeFileSync(path.join(dest, 'one.jpg'), 'sample')
  const put = db.prepare('INSERT INTO photos (id,storageKey,scanRoot) VALUES (?,?,?)')
  put.run('one', old + '/one.jpg', old)
  put.run('two', dest + '-other/two.jpg', dest + '-other')
  const { id } = createAlbum({ name: 'A', filter: { folders: [old] } })
  addPhotos(id, { ids: ['one', 'two'] })
  removePhotos(id, { ids: ['one', 'two'] })
  await applyRelocate(old, dest)
  const [batch] = listMoveBatches(id).moves
  assert.deepEqual(batch.safeIds, ['two'])
  assert.equal(undoSplit(id, batch.undo).restored, 1)
})
