import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const storage = await import('../src/services/libraryStorage')
const { listLibraryMaintSummary } = await import('../src/services/libraries')
const { getThumbStatus } = await import('../src/services/thumbBackfill')
const { getMiniThumbStatus } = await import('../src/services/miniThumbBackfill')
const { getThumbhashStatus, deleteLibraryThumbhashes } = await import('../src/services/thumbhashBackfill')
const { getHeicStatus, deleteLibraryHeicPreviews } = await import('../src/services/heicBackfill')
const { getPreviewStatus } = await import('../src/services/previewBackfill')
const { setPreviewMode } = await import('../src/services/librarySettings')
const { heicPreviewFileName, miniThumbFileName, screenPreviewFileName, thumbFileName } = await import('../src/utils/cacheNames')

prepareDB()
const db = getDB()
const ROOT = `${home.dir.replace(/\\/g, '/')}/lib`

after(async () => {
  await home.cleanup()
})

function put(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x')
}

const thumbFile = (id: string) => path.join(PATHS.THUMBS_BASE_PATH, thumbFileName(id))

// 一张照片：原图、缩略图、迷你缩略图齐全；HEIC 带转换图；big 带高像素预览
function seed(id: string, opts: { heic?: boolean; big?: boolean } = {}) {
  const storageKey = `${ROOT}/${id}.${opts.heic ? 'heic' : 'jpg'}`
  put(storageKey)
  put(thumbFile(id))
  put(path.join(PATHS.MINI_THUMBS_BASE_PATH, miniThumbFileName(id)))
  if (opts.heic) put(path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(id)))
  if (opts.big) put(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenPreviewFileName(id)))
  db.prepare(
    `INSERT INTO photos (id, storageKey, scanRoot, mimeType, width, height, fileSize, thumbnailKey, miniThumbnailKey, miniThumbnailUrl, thumbhash, previewKey, previewUrl)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'h', ?, ?)`,
  ).run(
    id, storageKey, ROOT, opts.heic ? 'image/heic' : 'image/jpeg', opts.big ? 8000 : 100, opts.big ? 6000 : 100,
    thumbFileName(id), miniThumbFileName(id), '/m', opts.big ? screenPreviewFileName(id) : null, opts.big ? '/p' : null,
  )
}

const summary = () => listLibraryMaintSummary().find((s) => s.root === ROOT)!

/** 各缓存状态接口与图库汇总对同一个图库必须给出相同的张数 */
async function assertSame() {
  const s = summary()
  const t = await getThumbStatus(ROOT)
  const m = await getMiniThumbStatus(ROOT)
  const h = await getThumbhashStatus(ROOT)
  const e = await getHeicStatus(ROOT)
  const p = await getPreviewStatus(ROOT)
  assert.deepEqual(
    [s.thumbDone, s.thumbBlocked, s.miniDone, s.miniBlocked, s.thumbhashDone, s.heicDone, s.heicBlocked, s.previewDone],
    [t.done, t.missingSource, m.done, m.missing, h.done, e.done, e.missingSource, p.done],
  )
}

beforeEach(async () => {
  await storage.flushLibraryStorage()
  db.exec('DELETE FROM photos')
  for (const d of [ROOT, PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    fs.rmSync(d, { recursive: true, force: true })
  }
  storage.resetLibraryStorageCache()
})

describe('缓存张数以硬盘上的文件为准', () => {
  it('统计完成前张数为空（界面显示「统计中」），不拿数据库字段顶替', () => {
    seed('a')
    const s = summary()
    assert.deepEqual([s.thumbDone, s.miniDone, s.heicDone, s.previewDone], [null, null, null, null])
  })

  it('缓存文件在软件外丢失：汇总与状态接口都少一张', async () => {
    seed('a', { big: true })
    seed('b', { big: true })
    seed('c', { heic: true })
    await storage.refreshLibraryStorage()
    await assertSame()
    assert.equal(summary().thumbDone, 3)

    fs.rmSync(thumbFile('a'))
    fs.rmSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, miniThumbFileName('b')))
    fs.rmSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenPreviewFileName('a')))
    fs.rmSync(path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName('c')))
    await storage.refreshLibraryStorage()
    const s = summary()
    assert.deepEqual([s.thumbDone, s.miniDone, s.previewDone, s.heicDone], [2, 2, 1, 0])
    assert.deepEqual([s.thumbBlocked, s.miniBlocked, s.previewBlocked, s.heicBlocked], [0, 0, 0, 0])
    await assertSame()
  })

  it('原图也不在、没法重新生成的单独计数，不算进「待补齐」', async () => {
    setPreviewMode(ROOT, 'eager') // 只有常驻的图库有缺口，才核对预览的原图
    seed('a', { big: true })
    seed('c', { heic: true })
    fs.rmSync(ROOT, { recursive: true, force: true })
    for (const d of [PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
      fs.rmSync(d, { recursive: true, force: true })
    }
    db.exec('UPDATE photos SET thumbhash = NULL')
    await storage.refreshLibraryStorage()
    const s = summary()
    assert.deepEqual([s.thumbBlocked, s.miniBlocked, s.thumbhashBlocked, s.heicBlocked, s.previewBlocked], [2, 2, 2, 1, 1])
    await assertSame()
  })

  for (const [name, clean, read] of [
    ['HEIC 转换', async () => (await deleteLibraryHeicPreviews(ROOT)), () => summary().heicDone],
    ['占位图', async () => (await deleteLibraryThumbhashes(ROOT)), () => summary().thumbhashDone],
  ] as const) {
    it(`清理${name}后，统计完成才通知，收到通知时读到的已是新张数`, async () => {
      seed('c', { heic: true })
      await storage.refreshLibraryStorage()
      const seen: (number | null)[] = []
      const off = storage.onStorageChange(() => seen.push(read()))
      try {
        await clean()
        assert.deepEqual(seen, [], '清理返回时还没有重新统计，不能通知')
        await storage.flushLibraryStorage()
        assert.deepEqual(seen, [0])
      } finally {
        off()
      }
    })
  }
})

describe('手动操作后马上重新统计', () => {
  it('缓存任务一结束就重算，不等防抖；统计开始时间不早于任务结束时间', async () => {
    seed('a')
    await storage.refreshLibraryStorage()
    const off = storage.watchStorageTasks()
    try {
      const { enqueueTask } = await import('../src/services/tasks')
      const notified = new Promise<void>((resolve) => {
        const stop = storage.onStorageChange(() => {
          stop()
          resolve()
        })
      })
      let finishedAt = ''
      const { onTaskChange } = await import('../src/services/tasks')
      const offTask = onTaskChange((t) => {
        if (t.status === 'done') finishedAt = t.finishedAt!
      })
      const began = Date.now()
      enqueueTask({ kind: 'thumbhash', target: ROOT, run: async () => {} })
      await notified
      offTask()
      assert.ok(Date.now() - began < 700, '不应等 800ms 防抖')
      assert.ok(storage.getLibraryStorage().snapshot!.startedAt >= finishedAt)
    } finally {
      off()
    }
  })
})

describe('图库封面', () => {
  it('无扫描时间的图库保留已固定的缺图封面，新挑选时跳过缺图', async () => {
    const { listLibraries } = await import('../src/services/libraries')
    seed('a')
    seed('b')
    await storage.refreshLibraryStorage()
    const covers = async () => (await listLibraries()).find((l) => l.root === ROOT)!.covers.map((c) => c.id).sort()
    assert.deepEqual(await covers(), ['a', 'b'])

    fs.rmSync(thumbFile('a'))
    await storage.refreshLibraryStorage()
    assert.deepEqual(await covers(), ['a', 'b'])

    fs.rmSync(thumbFile('b'))
    await storage.refreshLibraryStorage()
    assert.deepEqual(await covers(), ['a', 'b'])
    db.exec("DELETE FROM auto_covers WHERE kind='library'")
    assert.deepEqual(await covers(), [])

    put(thumbFile('a'))
    await storage.refreshLibraryStorage()
    assert.deepEqual(await covers(), ['a'])
  })
})
