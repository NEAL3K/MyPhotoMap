import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库和各目录才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const storage = await import('../src/services/libraryStorage')
const { removeLibrary } = await import('../src/services/libraries')
const { librariesRouter } = await import('../src/routes/libraries')
const { getToken } = await import('../src/services/runtime')
const { enqueueTask } = await import('../src/services/tasks')
const { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } = await import('../src/utils/cacheNames')

prepareDB()
const db = getDB()

after(async () => {
  await home.cleanup()
})

// 写一个指定大小的文件
function put(dir: string, name: string, bytes: number) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes, 1))
}

// 目录第一层所有文件的真实大小之和（独立于被测代码的算法，不进子目录）
function diskTotal(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0
  if (!fs.existsSync(dir)) return { files, bytes }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) continue
    const st = fs.statSync(path.join(dir, e.name))
    if (st.isFile()) {
      files++
      bytes += st.size
    }
  }
  return { files, bytes }
}

type Seed = { id: string; root: string | null; mimeType?: string | null; thumb?: number; mini?: number; heic?: number; screen?: number }
// 写入一张照片和它的各种文件；文件大小用参数指定（不传就不生成该文件）
function seed(p: Seed) {
  const storageKey = `/photos/${p.id}.${p.mimeType === 'image/heic' ? 'heic' : 'jpg'}`
  const thumbName = thumbFileName(p.id)
  const miniName = miniThumbFileName(p.id)
  const previewName = heicPreviewFileName(p.id)
  const screenName = screenPreviewFileName(p.id)
  if (p.thumb) put(PATHS.THUMBS_BASE_PATH, thumbName, p.thumb)
  if (p.mini) put(PATHS.MINI_THUMBS_BASE_PATH, miniName, p.mini)
  if (p.heic) put(PATHS.PREVIEWS_BASE_PATH, previewName, p.heic)
  if (p.screen) put(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenName, p.screen)
  db.prepare('INSERT INTO photos (id, storageKey, mimeType, thumbnailKey, miniThumbnailKey, previewKey, scanRoot, fileSize, dateTaken) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    p.id, storageKey, p.mimeType ?? 'image/jpeg', thumbName, p.mini ? miniName : null, p.screen ? screenName : null, p.root, 1000, '2025-01-01T12:00:00.000',
  )
}

const itemOf = (s: { libraries: { root: string | null }[] }, root: string | null) =>
  s.libraries.find((l) => l.root === root) as any

beforeEach(() => {
  db.exec('DELETE FROM photos')
  for (const d of [PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) fs.rmSync(d, { recursive: true, force: true })
  storage.resetLibraryStorageCache()
})

describe('按图库统计占用空间', () => {
  it('四类文件按图库分别统计文件数和字节数，与硬盘上的实际大小一致', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100, mini: 30, screen: 5000 })
    seed({ id: 'a2', root: '/photos/A', thumb: 200, mini: 40, screen: 7000 })
    seed({ id: 'a3', root: '/photos/A', thumb: 300 }) // 没有迷你缩略图和屏幕预览
    seed({ id: 'b1', root: '/photos/B', mimeType: 'image/heic', thumb: 50, heic: 4000 })
    seed({ id: 'n1', root: null, thumb: 25 })

    const s = (await storage.computeLibraryStorage())!
    const a = itemOf(s, '/photos/A')
    const b = itemOf(s, '/photos/B')
    const n = itemOf(s, null)
    assert.deepEqual(a.thumbs, { files: 3, bytes: 600 })
    assert.deepEqual(a.miniThumbs, { files: 2, bytes: 70 })
    assert.deepEqual(a.previews, { files: 0, bytes: 0 })
    assert.deepEqual(a.screenPreviews, { files: 2, bytes: 12000 })
    assert.deepEqual(b.thumbs, { files: 1, bytes: 50 })
    assert.deepEqual(b.miniThumbs, { files: 0, bytes: 0 })
    assert.deepEqual(b.previews, { files: 1, bytes: 4000 })
    assert.deepEqual(b.screenPreviews, { files: 0, bytes: 0 })
    assert.deepEqual(n.thumbs, { files: 1, bytes: 25 })

    // 合计等于四个目录在硬盘上的真实大小
    assert.deepEqual(s.total.thumbs, diskTotal(PATHS.THUMBS_BASE_PATH))
    assert.deepEqual(s.total.miniThumbs, diskTotal(PATHS.MINI_THUMBS_BASE_PATH))
    assert.deepEqual(s.total.previews, diskTotal(PATHS.PREVIEWS_BASE_PATH))
    assert.deepEqual(s.total.screenPreviews, diskTotal(PATHS.SCREEN_PREVIEWS_BASE_PATH))
    assert.deepEqual(s.other.thumbs, { files: 0, bytes: 0 })
    assert.deepEqual(s.other.miniThumbs, { files: 0, bytes: 0 })
  })

  it('不属于任何照片的残留文件记在 other 里，不进子目录；非 HEIC 照片同 id 的 previews 文件也算残留', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100, heic: 222 }) // JPEG 照片，previews/a1.jpg 不应被认领
    seed({ id: 'h1', root: '/photos/A', mimeType: 'image/heic', heic: 444 })
    put(PATHS.THUMBS_BASE_PATH, 'orphan.webp', 777)
    put(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'x.jpg.123.tmp', 333) // 中断留下的临时文件
    put(path.join(PATHS.THUMBS_BASE_PATH, 'sub'), 'deep.webp', 11) // 子目录不纳入统计

    const s = await storage.computeLibraryStorage()
    assert.deepEqual(s.other.thumbs, { files: 1, bytes: 777 })
    assert.deepEqual(s.other.previews, { files: 1, bytes: 222 })
    assert.deepEqual(s.other.screenPreviews, { files: 1, bytes: 333 })
    assert.deepEqual(itemOf(s, '/photos/A').thumbs, { files: 1, bytes: 100 })
    assert.deepEqual(itemOf(s, '/photos/A').previews, { files: 1, bytes: 444 })
    assert.deepEqual(s.total.thumbs, diskTotal(PATHS.THUMBS_BASE_PATH))
    assert.deepEqual(s.total.previews, diskTotal(PATHS.PREVIEWS_BASE_PATH))
    assert.deepEqual(s.total.screenPreviews, diskTotal(PATHS.SCREEN_PREVIEWS_BASE_PATH))
  })

  it('数据库里记着但文件不在的不计入；目录不存在时全是 0', async () => {
    seed({ id: 'a1', root: '/photos/A' }) // 记录有，没有任何文件
    db.prepare('UPDATE photos SET previewKey = ? WHERE id = ?').run('missing.jpg', 'a1')
    const s = await storage.computeLibraryStorage()
    assert.equal(s.libraries.length, 0)
    assert.deepEqual(s.total.thumbs, { files: 0, bytes: 0 })
  })

  it('文件名大小写不同也能认领（Windows 文件名不区分大小写）', { skip: process.platform !== 'win32' }, async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100 })
    const name = fs.readdirSync(PATHS.THUMBS_BASE_PATH)[0]
    db.prepare('UPDATE photos SET thumbnailKey = ?').run(name.toUpperCase().replace(/\.WEBP$/, '.webp'))
    const s = await storage.computeLibraryStorage()
    assert.deepEqual(itemOf(s, '/photos/A').thumbs, { files: 1, bytes: 100 })
  })
})

describe('缓存与刷新', () => {
  it('没有缓存时立即返回「统计中」，不等硬盘；算完后返回结果', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100 })
    const first = storage.getLibraryStorage()
    assert.equal(first.snapshot, null)
    assert.equal(first.computing, true)

    await storage.refreshLibraryStorage()
    const second = storage.getLibraryStorage()
    assert.equal(second.computing, false)
    assert.deepEqual(itemOf(second.snapshot!, '/photos/A').thumbs, { files: 1, bytes: 100 })
  })

  it('统计途中旧缓存照常可读', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100 })
    await storage.refreshLibraryStorage()
    seed({ id: 'a2', root: '/photos/A', thumb: 200 })
    storage.invalidateLibraryStorage()
    // 还没重算：读到的是旧结果
    assert.deepEqual(itemOf(storage.getLibraryStorage().snapshot!, '/photos/A').thumbs, { files: 1, bytes: 100 })
    await storage.flushLibraryStorage()
    assert.deepEqual(itemOf(storage.getLibraryStorage().snapshot!, '/photos/A').thumbs, { files: 2, bytes: 300 })
  })

  it('移除图库后数字更新：该图库的文件被删，统计里不再有它', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100, mini: 35, screen: 5000 })
    seed({ id: 'b1', root: '/photos/B', mimeType: 'image/heic', thumb: 50, mini: 20, heic: 4000 })
    await storage.refreshLibraryStorage()
    assert.equal(storage.getLibraryStorage().snapshot!.total.thumbs.bytes, 150)
    assert.equal(storage.getLibraryStorage().snapshot!.total.miniThumbs.bytes, 55)

    let notified = 0
    const off = storage.onStorageChange(() => notified++)
    const r = await removeLibrary('/photos/A')
    assert.ok(r)
    await storage.flushLibraryStorage()
    off()

    const s = storage.getLibraryStorage().snapshot!
    assert.equal(itemOf(s, '/photos/A'), undefined)
    assert.deepEqual(s.total.thumbs, { files: 1, bytes: 50 })
    assert.deepEqual(s.total.miniThumbs, { files: 1, bytes: 20 })
    assert.deepEqual(s.total.screenPreviews, { files: 0, bytes: 0 })
    assert.deepEqual(s.total.previews, { files: 1, bytes: 4000 })
    assert.deepEqual(s.other.thumbs, { files: 0, bytes: 0 })
    assert.deepEqual(s.other.miniThumbs, { files: 0, bytes: 0 })
    assert.deepEqual(s.total.thumbs, diskTotal(PATHS.THUMBS_BASE_PATH))
    assert.deepEqual(s.total.miniThumbs, diskTotal(PATHS.MINI_THUMBS_BASE_PATH))
    assert.ok(notified >= 1, '统计更新后要通知界面刷新')
  })

  it('生成预览后数字更新：新增的屏幕预览文件被统计到所属图库', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100 })
    await storage.refreshLibraryStorage()
    assert.deepEqual(itemOf(storage.getLibraryStorage().snapshot!, '/photos/A').screenPreviews, { files: 0, bytes: 0 })

    // 模拟补生成：写文件并登记 previewKey
    const name = screenPreviewFileName('a1')
    put(PATHS.SCREEN_PREVIEWS_BASE_PATH, name, 2048)
    db.prepare('UPDATE photos SET previewKey = ? WHERE id = ?').run(name, 'a1')
    storage.invalidateLibraryStorage()
    await storage.flushLibraryStorage()
    assert.deepEqual(itemOf(storage.getLibraryStorage().snapshot!, '/photos/A').screenPreviews, { files: 1, bytes: 2048 })
  })
})

describe('清理残留缓存', () => {
  const sumParts = (p: { thumbs: { files: number; bytes: number }; miniThumbs: { files: number; bytes: number }; previews: { files: number; bytes: number }; screenPreviews: { files: number; bytes: number } }) => ({
    files: p.thumbs.files + p.miniThumbs.files + p.previews.files + p.screenPreviews.files,
    bytes: p.thumbs.bytes + p.miniThumbs.bytes + p.previews.bytes + p.screenPreviews.bytes,
  })

  it('只删四个目录第一层里未被照片引用的文件，保留引用文件（含 HEIC 转换图）和子目录，不改数据库', async () => {
    seed({ id: 'j1', root: '/photos/A', thumb: 100, mini: 20, screen: 300, heic: 55 }) // JPEG：previews/j1.jpg 是残留
    seed({ id: 'h1', root: '/photos/A', mimeType: 'image/heic', thumb: 110, mini: 25, heic: 400 }) // HEIC：previews/h1.jpg 要保留
    put(PATHS.THUMBS_BASE_PATH, 'orphan-thumb.webp', 11)
    put(PATHS.MINI_THUMBS_BASE_PATH, 'orphan-mini.webp', 22)
    put(PATHS.PREVIEWS_BASE_PATH, 'orphan-preview.jpg', 33)
    put(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'orphan-screen.jpg', 44)
    put(path.join(PATHS.THUMBS_BASE_PATH, 'sub'), 'keep-me.webp', 99) // 子目录及内部文件都不动

    const dbBefore = db.prepare('SELECT * FROM photos ORDER BY id').all()
    const before = await storage.refreshLibraryStorage()
    const otherBefore = sumParts(before!.other)
    assert.deepEqual(otherBefore, { files: 5, bytes: 55 + 11 + 22 + 33 + 44 })

    const res = await storage.cleanOrphanCache()
    assert.deepEqual(res, { deletedFiles: 5, freedBytes: 165, failedFiles: 0 })

    // 残留文件全没了
    for (const [d, name] of [
      [PATHS.THUMBS_BASE_PATH, 'orphan-thumb.webp'],
      [PATHS.MINI_THUMBS_BASE_PATH, 'orphan-mini.webp'],
      [PATHS.PREVIEWS_BASE_PATH, 'orphan-preview.jpg'],
      [PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName('j1')],
      [PATHS.SCREEN_PREVIEWS_BASE_PATH, 'orphan-screen.jpg'],
    ]) {
      assert.equal(fs.existsSync(path.join(d, name)), false, `应删除 ${name}`)
    }

    // 被照片引用的文件（含 HEIC 转换图）和子目录全部保留
    for (const [d, name] of [
      [PATHS.THUMBS_BASE_PATH, thumbFileName('j1')],
      [PATHS.MINI_THUMBS_BASE_PATH, miniThumbFileName('j1')],
      [PATHS.SCREEN_PREVIEWS_BASE_PATH, screenPreviewFileName('j1')],
      [PATHS.THUMBS_BASE_PATH, thumbFileName('h1')],
      [PATHS.MINI_THUMBS_BASE_PATH, miniThumbFileName('h1')],
      [PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName('h1')],
      [path.join(PATHS.THUMBS_BASE_PATH, 'sub'), 'keep-me.webp'],
    ]) {
      assert.equal(fs.existsSync(path.join(d, name)), true, `应保留 ${name}`)
    }

    // 数据库未变动，刷新统计后残留归 0
    assert.deepEqual(db.prepare('SELECT * FROM photos ORDER BY id').all(), dbBefore)
    await storage.flushLibraryStorage()
    const after = storage.getLibraryStorage().snapshot!
    assert.deepEqual(sumParts(after.other), { files: 0, bytes: 0 })
  })

  it('删除失败的文件跳过并计数，其余残留文件照常删除', async () => {
    put(PATHS.THUMBS_BASE_PATH, 'fail.webp', 100)
    put(PATHS.THUMBS_BASE_PATH, 'ok.webp', 200)
    const failPath = path.join(PATHS.THUMBS_BASE_PATH, 'fail.webp')
    const origUnlink = fs.promises.unlink
    fs.promises.unlink = (async (p: fs.PathLike) => {
      if (path.resolve(String(p)) === path.resolve(failPath)) {
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      }
      return origUnlink(p)
    }) as typeof fs.promises.unlink

    try {
      const res = await storage.cleanOrphanCache()
      assert.deepEqual(res, { deletedFiles: 1, freedBytes: 200, failedFiles: 1 })
      assert.equal(fs.existsSync(failPath), true)
      assert.equal(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'ok.webp')), false)
    } finally {
      fs.promises.unlink = origUnlink
    }
  })

  it('有后台任务排队或运行中时拒绝清理，不删文件', async () => {
    put(PATHS.THUMBS_BASE_PATH, 'orphan.webp', 50)
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let entered!: () => void
    const running = new Promise<void>((r) => { entered = r })
    const t1 = enqueueTask({
      kind: 'preview',
      target: '/photos/A',
      run: async () => {
        entered()
        await gate
      },
    })
    const t2 = enqueueTask({
      kind: 'thumb',
      target: '/photos/B',
      run: async () => {
        await gate
      },
    })
    await running
    try {
      assert.equal(t1.duplicate, false)
      assert.equal(t2.duplicate, false)
      await assert.rejects(() => storage.cleanOrphanCache(), storage.OrphanCleanupBusyError)
      assert.equal(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'orphan.webp')), true)
    } finally {
      release()
      // 等任务队列完全清空，避免影响后续测试
      await new Promise((r) => setTimeout(r, 30))
    }
  })

  it('DELETE /api/libraries/orphan-cache：校验令牌、任务冲突返回 409、正常清理返回 200', async () => {
    put(PATHS.THUMBS_BASE_PATH, 'orphan-api.webp', 64)
    const app = express()
    app.use(express.json())
    app.use('/api/libraries', librariesRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address() as { port: number }
    const url = `http://127.0.0.1:${addr.port}/api/libraries/orphan-cache`

    try {
      // 无令牌 -> 401
      const r401 = await fetch(url, { method: 'DELETE' })
      assert.equal(r401.status, 401)
      assert.equal(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'orphan-api.webp')), true)

      // 有后台任务 -> 409
      let release!: () => void
      const gate = new Promise<void>((r) => { release = r })
      let entered!: () => void
      const running = new Promise<void>((r) => { entered = r })
      enqueueTask({
        kind: 'geocode',
        target: '/photos/A',
        run: async () => {
          entered()
          await gate
        },
      })
      await running
      try {
        const r409 = await fetch(url, {
          method: 'DELETE',
          headers: { 'X-PhotoMap-Token': getToken() },
        })
        assert.equal(r409.status, 409)
        const d409 = (await r409.json()) as { error: string }
        assert.equal(d409.error, '有任务在进行，完成后再清理')
        assert.equal(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'orphan-api.webp')), true)
      } finally {
        release()
        await new Promise((r) => setTimeout(r, 30))
      }

      // 正常清理 -> 200
      const r200 = await fetch(url, {
        method: 'DELETE',
        headers: { 'X-PhotoMap-Token': getToken() },
      })
      assert.equal(r200.status, 200)
      assert.deepEqual(await r200.json(), { deletedFiles: 1, freedBytes: 64, failedFiles: 0 })
      assert.equal(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, 'orphan-api.webp')), false)
      await storage.flushLibraryStorage()
      assert.deepEqual(sumParts(storage.getLibraryStorage().snapshot!.other), { files: 0, bytes: 0 })
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  })
})

it('移除未归属图库只删除空值，保留空字符串根目录', async () => {
  seed({ id: 'none', root: null })
  seed({ id: 'empty', root: '' })
  assert.equal((await removeLibrary(null))?.removedPhotos, 1)
  assert.deepEqual(db.prepare('SELECT id,scanRoot FROM photos').all(), [{ id: 'empty', scanRoot: '' }])
  seed({ id: 'unassigned', root: null })
  assert.equal((await removeLibrary(''))?.removedPhotos, 1)
  assert.deepEqual(db.prepare('SELECT id,scanRoot FROM photos').all(), [{ id: 'unassigned', scanRoot: null }])
})

it('随机图库分批移除与一次删除的成员、识别进度、相册和文件一致', async () => {
  const { createAlbum, addPhotos, getAlbum } = await import('../src/services/albums')
  const { listLibraries } = await import('../src/services/libraries')
  const { countByRoot, photo, writeResult } = await import('../src/services/ai/store')
  const model = { task: 'clip', modelName: 'test', dimension: 2, revision: '1', preprocessing: 'rgb', normalization: 'l2', device: 'cpu', ready: true } as const
  let state = 8321
  const random = () => (state = state * 16807 % 2147483647) % 3
  const rows = Array.from({ length: 420 }, (_, i) => ({
    id: 'sample-' + i, root: random() ? '/photos/A' : '/photos/B', thumb: random(), mini: random(), screen: random(), heic: random(),
  }))
  db.transaction(() => {
    for (const r of rows) {
      seed(r)
      if (random()) writeResult(model, photo(r.id)!, Buffer.alloc(8), null)
    }
  })()
  const album = createAlbum({ name: '风景' })
  addPhotos(album.id, { ids: rows.map(r => r.id) })
  const snapshot = () => ({
    photos: db.prepare('SELECT id, storageKey, scanRoot, thumbnailKey, miniThumbnailKey, previewKey FROM photos ORDER BY id').all(),
    results: db.prepare('SELECT * FROM ai_results ORDER BY photoId').all(),
    counts: countByRoot('clip', model),
    album: getAlbum(album.id, false).photoCount,
  })
  snapshot()
  db.exec("SAVEPOINT original; DELETE FROM photos WHERE scanRoot='/photos/A'")
  const expected = snapshot()
  db.exec('ROLLBACK TO original; RELEASE original')
  const result = await removeLibrary('/photos/A')
  assert.deepEqual(snapshot(), expected)
  const kept = rows.filter(r => r.root === '/photos/B')
  assert.equal(result?.removedPhotos, rows.length - kept.length)
  assert.deepEqual((await listLibraries(false)).map(l => [l.root, l.photoCount]), [['/photos/B', kept.length]])
  for (const [dir, key, name] of [
    [PATHS.THUMBS_BASE_PATH, 'thumb', thumbFileName], [PATHS.MINI_THUMBS_BASE_PATH, 'mini', miniThumbFileName],
    [PATHS.SCREEN_PREVIEWS_BASE_PATH, 'screen', screenPreviewFileName], [PATHS.PREVIEWS_BASE_PATH, 'heic', heicPreviewFileName],
  ] as const) assert.deepEqual(fs.readdirSync(dir).sort(), kept.filter(r => r[key]).map(r => name(r.id)).sort())
})

it('移除中拒绝其他图库写入，失败后可继续，再扫描能重新加入', async () => {
  const { changingLibrary, guardPickWrite } = await import('../src/routes/picks')
  const { scanOnce } = await import('../src/services/scan')
  const sharp = (await import('sharp')).default
  const root = path.join(home.dir, 'again').replace(/\\/g, '/')
  fs.mkdirSync(root)
  const original = path.join(root, 'original.jpg')
  await sharp({ create: { width: 20, height: 20, channels: 3, background: 'white' } }).jpeg().toFile(original)
  db.transaction(() => { for (let i = 0; i < 520; i++) seed({ id: 'sample-' + i, root }) })()
  const left = () => db.prepare('SELECT count(*) FROM photos').pluck().get() as number
  const running = changingLibrary(() => removeLibrary(root), 'exclusive')
  const partial = left()
  assert.ok(partial > 0 && partial < 520)
  db.exec("CREATE TEMP TRIGGER simulate_failure BEFORE DELETE ON photos BEGIN SELECT RAISE(ABORT,'interrupted'); END")
  let status = 0
  guardPickWrite({ method: 'POST', path: '/' } as express.Request,
    { status(code: number) { status = code; return this }, json() {} } as express.Response,
    () => assert.fail('移除中不能开始扫描'))
  for (const path of ['/open', '/scan-errors/reveal', '/relocate/check', '/preview-mode/eviction-estimate',
    '/geocode/estimate', '/cover/available', '/storage/refresh', '/validate']) {
    let allowed = false
    guardPickWrite({ method: 'POST', path, baseUrl: path === '/validate' ? '/api/scan' : '/api/libraries' } as express.Request,
      {} as express.Response, () => { allowed = true })
    assert.ok(allowed, path)
  }
  assert.equal(status, 409)
  await assert.rejects(running, /interrupted/)
  db.exec('DROP TRIGGER simulate_failure')
  assert.equal(left(), partial)
  assert.equal((await removeLibrary(root))?.removedPhotos, partial)
  assert.ok(fs.existsSync(original))
  await scanOnce(root)
  assert.equal(left(), 1)
  await (await import('exiftool-vendored')).exiftool.end()
})

it('移除只拒绝本图库和全库缓存任务，其他图库补齐时仍能移除', async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/libraries', librariesRouter)
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/libraries`
  const root = '/photos/A'
  seed({ id: 'a', root })
  const remove = () => fetch(url, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
    body: JSON.stringify({ root }),
  })
  try {
    for (const target of [root, null, '/photos/B']) {
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      enqueueTask({ kind: 'thumb', target, run: () => gate })
      try { assert.equal((await remove()).status, target === '/photos/B' ? 200 : 409) }
      finally {
        release()
        await new Promise(resolve => setImmediate(resolve))
      }
    }
  } finally { server.close() }
})

it('按图库统计大小只核对选中范围的文件', async t => {
  const { listDir } = await import('../src/services/cacheFiles')
  const dir = PATHS.THUMBS_BASE_PATH
  put(dir, 'selected.webp', 5)
  put(dir, 'other.webp', 2)
  const stat = t.mock.method(fs.promises, 'stat')
  for (const keys of [['selected.webp'], ['selected.webp', ...Array.from({ length: 520 }, (_, i) => i + '.webp')]]) {
    stat.mock.resetCalls()
    const files = await listDir(dir, true, keys)
    assert.equal(files.get('selected.webp')?.size, 5)
    assert.deepEqual(stat.mock.calls.map(call => path.basename(String(call.arguments[0]))), ['selected.webp'])
  }
})

it('同时清理迷你缩略图和占位图，按先后执行且两项都成功', async t => {
  const { miniThumbsRouter } = await import('../src/routes/miniThumbs')
  const { thumbhashRouter } = await import('../src/routes/thumbhash')
  const app = express()
  app.use(express.json())
  app.use('/mini', miniThumbsRouter)
  app.use('/hash', thumbhashRouter)
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const clean = async (path: string) => {
    const res = await fetch(base + path, { method: 'DELETE', headers: { 'X-PhotoMap-Token': getToken() } })
    assert.equal(res.status, 200)
    const { finishedAt, ...counts } = await res.json()
    return counts
  }
  const setup = () => {
    db.exec('DELETE FROM photos')
    seed({ root: '/photos/A', id: 'both', mini: 12 })
    db.exec("UPDATE photos SET thumbhash='abc'")
  }
  const read = () => db.prepare('SELECT miniThumbnailKey,thumbhash FROM photos').all()
  let release!: () => void
  try {
    setup()
    const expected = [await clean('/mini'), await clean('/hash'), read()]
    setup()
    const gate = new Promise<void>(resolve => { release = resolve })
    let entered!: () => void
    const waiting = new Promise<void>(resolve => { entered = resolve })
    const unlink = fs.promises.unlink
    t.mock.method(fs.promises, 'unlink', async file => { entered(); await gate; return unlink(file) })
    const first = clean('/mini')
    await waiting
    const second = clean('/hash')
    const both = Promise.all([first, second])
    setTimeout(release, 30)
    assert.deepEqual([...(await both), read()], expected)
  } finally { release?.(); server.close() }
})

it('真实路由按顺序执行补齐核对和清理，轮到清理时再查全库任务', async t => {
  const { miniThumbsRouter } = await import('../src/routes/miniThumbs')
  const { thumbsRouter } = await import('../src/routes/thumbs')
  const { thumbhashRouter } = await import('../src/routes/thumbhash')
  const app = express()
  app.use(express.json())
  const root = '/photos/A'
  seed({ root, id: 'queued', thumb: 12 })
  const { AsyncLocalStorage } = await import('node:async_hooks')
  const request = new AsyncLocalStorage<string>()
  const arrived = new Map<string, () => void>()
  app.use((req, _res, next) => {
    const step = String(req.query.step)
    arrived.get(step)?.()
    request.run(step, next)
  })
  app.use('/mini', miniThumbsRouter)
  app.use('/thumbs', thumbsRouter)
  app.use('/hash', thumbhashRouter)
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const send = (step: string, fill = false) => fetch(base + (fill ? '/thumbs/backfill' : step === 'first' ? '/mini' : '/hash') + '?step=' + step, {
    method: fill ? 'POST' : 'DELETE', body: JSON.stringify({ root }),
    headers: { 'X-PhotoMap-Token': getToken(), 'Content-Type': 'application/json' },
  }).then(r => r.status)
  const stat = fs.promises.stat
  for (const sequence of ['fill-clean', 'clean-fill-clean', 'busy']) {
    const busy = sequence === 'busy'
    db.exec("UPDATE photos SET thumbhash='kept'")
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const queued = Promise.withResolvers<void>()
    arrived.set('last', queued.resolve)
    const mock = t.mock.method(fs.promises, 'stat', async file => {
      // 后台占用统计也会读取同一文件，只暂停本次补齐的核对。
      if (request.getStore() === sequence && String(file).endsWith('queued.webp')) { entered.resolve(); await release.promise }
      return stat(file)
    })
    const deleting = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const unlink = fs.promises.unlink
    const pause = t.mock.method(fs.promises, 'unlink', async file => {
      deleting.resolve()
      await proceed.promise
      return unlink(file)
    })
    if (sequence === 'clean-fill-clean') seed({ root, id: 'before', thumb: 12, mini: 5 })
    const first = sequence === 'clean-fill-clean' ? send('first') : undefined
    if (first) await deleting.promise
    const checking = Promise.withResolvers<void>()
    arrived.set(sequence, checking.resolve)
    const fill = send(sequence, true)
    await (first ? checking.promise : entered.promise)
    const last = send('last')
    await queued.promise
    proceed.resolve()
    await entered.promise
    pause.mock.restore()
    const done = Promise.withResolvers<void>()
    try {
      if (busy) enqueueTask({ kind: 'thumb', target: null, run: () => done.promise })
      else assert.equal(db.prepare("SELECT thumbhash FROM photos WHERE id='queued'").pluck().get(), 'kept')
      release.resolve()
      if (first) assert.equal(await first, 200)
      assert.equal(await fill, 200)
      assert.equal(await last, busy ? 409 : 200)
    } finally { release.resolve(); done.resolve(); mock.mock.restore() }
  }
})
