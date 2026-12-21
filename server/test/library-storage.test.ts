import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库和各目录才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const storage = await import('../src/services/libraryStorage')
const { removeLibrary } = await import('../src/services/libraries')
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

// 目录里所有文件的真实大小之和（独立于被测代码的算法）
function diskTotal(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        files++
        bytes += fs.statSync(p).size
      }
    }
  }
  walk(dir)
  return { files, bytes }
}

type Seed = { id: string; root: string | null; thumb?: number; mini?: number; heic?: number; screen?: number }
// 写入一张照片和它的各种文件；文件大小用参数指定（不传就不生成该文件）
function seed(p: Seed) {
  const storageKey = `/photos/${p.id}.jpg`
  const thumbName = thumbFileName(p.id)
  const miniName = miniThumbFileName(p.id)
  const previewName = heicPreviewFileName(p.id)
  const screenName = screenPreviewFileName(p.id)
  if (p.thumb) put(PATHS.THUMBS_BASE_PATH, thumbName, p.thumb)
  if (p.mini) put(PATHS.MINI_THUMBS_BASE_PATH, miniName, p.mini)
  if (p.heic) put(PATHS.PREVIEWS_BASE_PATH, previewName, p.heic)
  if (p.screen) put(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenName, p.screen)
  db.prepare('INSERT INTO photos (id, storageKey, thumbnailKey, miniThumbnailKey, previewKey, scanRoot, fileSize, dateTaken) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    p.id, storageKey, thumbName, p.mini ? miniName : null, p.screen ? screenName : null, p.root, 1000, '2025-01-01T12:00:00.000Z',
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
    seed({ id: 'b1', root: '/photos/B', thumb: 50, heic: 4000 })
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

  it('不属于任何照片的残留文件记在 other 里，也计入合计', async () => {
    seed({ id: 'a1', root: '/photos/A', thumb: 100 })
    put(PATHS.THUMBS_BASE_PATH, 'orphan.webp', 777)
    put(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'x.jpg.123.tmp', 333) // 中断留下的临时文件
    fs.mkdirSync(path.join(PATHS.THUMBS_BASE_PATH, 'sub'), { recursive: true })
    put(path.join(PATHS.THUMBS_BASE_PATH, 'sub'), 'deep.webp', 11) // 子目录里的文件也是真实占用

    const s = await storage.computeLibraryStorage()
    assert.deepEqual(s.other.thumbs, { files: 2, bytes: 788 })
    assert.deepEqual(s.other.screenPreviews, { files: 1, bytes: 333 })
    assert.deepEqual(itemOf(s, '/photos/A').thumbs, { files: 1, bytes: 100 })
    assert.deepEqual(s.total.thumbs, diskTotal(PATHS.THUMBS_BASE_PATH))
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
    seed({ id: 'b1', root: '/photos/B', thumb: 50, mini: 20, heic: 4000 })
    await storage.refreshLibraryStorage()
    assert.equal(storage.getLibraryStorage().snapshot!.total.thumbs.bytes, 150)
    assert.equal(storage.getLibraryStorage().snapshot!.total.miniThumbs.bytes, 55)

    let notified = 0
    const off = storage.onStorageChange(() => notified++)
    const r = removeLibrary('/photos/A')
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
