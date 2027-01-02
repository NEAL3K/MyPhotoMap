import assert from 'node:assert/strict'
import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it, mock } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce, normalizeKey, escapeLike, dirPrefix, isUnderDir, checkPhotoFileStatus } = await import('../src/services/scan')
const { heicPreviewFileName, miniThumbFileName, screenPreviewFileName } = await import('../src/utils/cacheNames')
const { PATHS } = await import('../src/config')
const { finishText } = await import('../../web/src/composables/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

async function makeJpeg(filePath: string, r = 100) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  await sharp({ create: { width: 64, height: 48, channels: 3, background: { r, g: 120, b: 160 } } })
    .jpeg()
    .toFile(filePath)
}

function rowByKey(filePath: string) {
  const key = normalizeKey(path.resolve(filePath))
  return db.prepare('SELECT id, storageKey, thumbnailKey, miniThumbnailKey, previewKey FROM photos WHERE storageKey = ?').get(key) as any
}

function allRows() {
  return db.prepare('SELECT id, storageKey, thumbnailKey, miniThumbnailKey, previewKey FROM photos ORDER BY storageKey').all() as any[]
}

function resetState() {
  db.exec('DELETE FROM photos')
  for (const dir of [PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
}

beforeEach(() => {
  resetState()
})

after(async () => {
  mock.restoreAll()
  await exiftool.end()
  await home.cleanup()
})

describe('清理辅助函数', () => {
  it('dirPrefix 对盘符根不重复追加斜杠，对普通目录补一个斜杠', () => {
    assert.equal(dirPrefix('C:/'), 'C:/')
    assert.equal(dirPrefix('/'), '/')
    assert.equal(dirPrefix('D:/x/Photos'), 'D:/x/Photos/')
    assert.equal(dirPrefix('/tmp/my_photos'), '/tmp/my_photos/')
  })

  it('escapeLike 先转义反斜杠再转义 % 和 _', () => {
    assert.equal(escapeLike('D:/My_Photos_100%/a\\b'), 'D:/My\\_Photos\\_100\\%/a\\\\b')
  })

  it('isUnderDir 按目录边界精确匹配', () => {
    assert.equal(isUnderDir('D:/x/Photos/a.jpg', 'D:/x/Photos'), true)
    assert.equal(isUnderDir('D:/x/Photos/sub/a.jpg', 'D:/x/Photos'), true)
    assert.equal(isUnderDir('D:/x/Photos2/a.jpg', 'D:/x/Photos'), false)
    assert.equal(isUnderDir('D:/x/Photos', 'D:/x/Photos'), false)
    assert.equal(isUnderDir('D:/x/photos/a.jpg', 'D:/x/Photos'), false)
    assert.equal(isUnderDir('C:/a.jpg', 'C:/'), true)
  })

  it('checkPhotoFileStatus 仅把 ENOENT/ENOTDIR 当作已删除，其余错误当作读不到', () => {
    const existing = path.join(home.dir, 'stat-check.jpg')
    fs.writeFileSync(existing, 'x')
    assert.equal(checkPhotoFileStatus(existing), 'exists')
    assert.equal(checkPhotoFileStatus(path.join(home.dir, 'not-exist.jpg')), 'deleted')

    const origStatSync = fs.statSync
    for (const code of ['ENOENT', 'ENOTDIR'] as const) {
      mock.method(fs, 'statSync', () => {
        const err: any = new Error(code)
        err.code = code
        throw err
      })
      assert.equal(checkPhotoFileStatus(existing), 'deleted')
      mock.restoreAll()
    }
    for (const code of ['EACCES', 'EPERM', 'EBUSY', 'EIO'] as const) {
      mock.method(fs, 'statSync', () => {
        const err: any = new Error(code)
        err.code = code
        throw err
      })
      assert.equal(checkPhotoFileStatus(existing), 'unreadable')
      mock.restoreAll()
    }
    assert.equal(fs.statSync, origStatSync)
  })
})

describe('扫描清理逻辑', () => {
  it('路径含 _ 和 % 时，删掉照片后记录和四类缓存都被清理', async () => {
    const lib = path.join(home.dir, 'My_Photos_100%')
    const p1 = path.join(lib, 'gone.jpg')
    const p2 = path.join(lib, 'keep.jpg')
    await makeJpeg(p1, 50)
    await makeJpeg(p2, 150)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 2)
    const row1 = rowByKey(p1)
    assert.ok(row1)

    // 模拟四类缓存都存在（含 HEIC 转换图与屏幕预览）
    const thumbPath = path.join(PATHS.THUMBS_BASE_PATH, row1.thumbnailKey)
    const miniPath = path.join(PATHS.MINI_THUMBS_BASE_PATH, row1.miniThumbnailKey || miniThumbFileName(row1.id))
    const heicPreviewKey = heicPreviewFileName(row1.id)
    const screenPreviewKey = screenPreviewFileName(row1.id)
    const heicPreviewPath = path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewKey)
    const screenPreviewPath = path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, screenPreviewKey)
    fs.writeFileSync(heicPreviewPath, 'heic-preview')
    fs.writeFileSync(screenPreviewPath, 'screen-preview')
    db.prepare('UPDATE photos SET previewKey = ? WHERE id = ?').run(screenPreviewKey, row1.id)

    assert.equal(fs.existsSync(thumbPath), true)
    assert.equal(fs.existsSync(miniPath), true)
    assert.equal(fs.existsSync(heicPreviewPath), true)
    assert.equal(fs.existsSync(screenPreviewPath), true)

    fs.unlinkSync(p1)
    const r2 = await scanOnce(lib, undefined, 2)
    assert.equal(r2.cleaned, 1)
    assert.deepEqual(r2.unreadableDirs, [])
    assert.equal(r2.cleanupSkipped, false)
    assert.equal(rowByKey(p1), undefined)
    assert.ok(rowByKey(p2))
    assert.equal(fs.existsSync(thumbPath), false)
    assert.equal(fs.existsSync(miniPath), false)
    assert.equal(fs.existsSync(heicPreviewPath), false)
    assert.equal(fs.existsSync(screenPreviewPath), false)
  })

  it('有同前缀的两个图库 Photos 与 Photos2 时，扫描 Photos 不动 Photos2 的记录和缓存', async () => {
    const photos = path.join(home.dir, 'x', 'Photos')
    const photos2 = path.join(home.dir, 'x', 'Photos2')
    const p1 = path.join(photos, 'a.jpg')
    const p2 = path.join(photos2, 'b.jpg')
    await makeJpeg(p1, 40)
    await makeJpeg(p2, 200)

    await scanOnce(photos, undefined, 1)
    await scanOnce(photos2, undefined, 1)
    const row2 = rowByKey(p2)
    assert.ok(row2)
    const thumb2 = path.join(PATHS.THUMBS_BASE_PATH, row2.thumbnailKey)
    assert.equal(fs.existsSync(thumb2), true)

    // 模拟 Photos2 改名或文件暂时找不到（正等着「重新指定位置」）
    fs.unlinkSync(p2)
    const r = await scanOnce(photos, undefined, 1)
    assert.equal(r.cleaned, 0)
    assert.ok(rowByKey(p2), 'Photos2 的记录不应被扫描 Photos 清理')
    assert.equal(fs.existsSync(thumb2), true, 'Photos2 的缩略图不应被删除')
  })

  it('删掉一个文件和整个子文件夹后重扫，对应记录和缓存照常清理', async () => {
    const lib = path.join(home.dir, 'normal-delete')
    const pKeep = path.join(lib, 'keep.jpg')
    const pFile = path.join(lib, 'deleted.jpg')
    const subDir = path.join(lib, 'removed-sub')
    const pSub = path.join(subDir, 'inside.jpg')
    await makeJpeg(pKeep, 30)
    await makeJpeg(pFile, 80)
    await makeJpeg(pSub, 130)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 3)
    const thumbFile = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pFile).thumbnailKey)
    const thumbSub = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pSub).thumbnailKey)

    fs.unlinkSync(pFile)
    fs.rmSync(subDir, { recursive: true, force: true })

    const r2 = await scanOnce(lib, undefined, 2)
    assert.equal(r2.cleaned, 2)
    assert.deepEqual(r2.unreadableDirs, [])
    assert.equal(r2.cleanupSkipped, false)
    assert.ok(rowByKey(pKeep))
    assert.equal(rowByKey(pFile), undefined)
    assert.equal(rowByKey(pSub), undefined)
    assert.equal(fs.existsSync(thumbFile), false)
    assert.equal(fs.existsSync(thumbSub), false)
  })

  it('子文件夹 readdir 报 EACCES 时保留其下记录和缓存，并报告 unreadableDirs', async () => {
    const lib = path.join(home.dir, 'unreadable-sub')
    const pOk = path.join(lib, 'ok.jpg')
    const lockedDir = path.join(lib, 'locked')
    const pLocked = path.join(lockedDir, 'secret.jpg')
    const pGone = path.join(lib, 'gone.jpg')
    await makeJpeg(pOk, 20)
    await makeJpeg(pLocked, 90)
    await makeJpeg(pGone, 170)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 3)
    const thumbLocked = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pLocked).thumbnailKey)
    const lockedNorm = normalizeKey(path.resolve(lockedDir))

    fs.unlinkSync(pGone)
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
      const r2 = await scanOnce(lib, undefined, 2)
      assert.equal(r2.cleaned, 1)
      assert.equal(r2.cleanupSkipped, false)
      assert.deepEqual(r2.unreadableDirs, [lockedNorm])
      assert.ok(rowByKey(pOk))
      assert.ok(rowByKey(pLocked), '读不到的子文件夹下的照片记录应保留')
      assert.equal(fs.existsSync(thumbLocked), true, '读不到的子文件夹下的缓存应保留')
      assert.equal(rowByKey(pGone), undefined, '其他目录已删除的照片仍应清理')
    } finally {
      mock.restoreAll()
    }
  })

  it('清理前扫描根目录不可访问时整次跳过清理，cleanupSkipped 为 true', async () => {
    const lib = path.join(home.dir, 'disconnect-root')
    const moved = path.join(home.dir, 'disconnect-root-moved')
    const pA = path.join(lib, 'a.jpg')
    const pB = path.join(lib, 'b.jpg')
    await makeJpeg(pA, 60)
    await makeJpeg(pB, 140)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 2)
    const thumbA = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pA).thumbnailKey)

    fs.unlinkSync(pA)
    let renamed = false
    const r2 = await scanOnce(lib, (p) => {
      if (p.stage === 'scanning' && !renamed) {
        fs.renameSync(lib, moved)
        renamed = true
      }
    }, 1)

    try {
      assert.equal(r2.cleanupSkipped, true)
      assert.equal(r2.cleaned, 0)
      assert.equal(allRows().length, 2, '根目录断开时不应删任何记录')
      assert.equal(fs.existsSync(thumbA), true)
    } finally {
      if (fs.existsSync(moved) && !fs.existsSync(lib)) fs.renameSync(moved, lib)
    }
  })

  it('文件 stat 报非 ENOENT/ENOTDIR 错误时只跳过该文件，不记入 unreadableDirs，不影响同目录其他文件清理', async () => {
    const lib = path.join(home.dir, 'stat-eacces')
    const pBlocked = path.join(lib, 'blocked.jpg')
    const pGone = path.join(lib, 'gone.jpg')
    const subDir = path.join(lib, 'nas_sub')
    const pSub = path.join(subDir, 'photo.jpg')
    await makeJpeg(pBlocked, 55)
    await makeJpeg(pGone, 85)
    await makeJpeg(pSub, 110)

    const r1 = await scanOnce(lib, undefined, 2)
    assert.equal(r1.added, 3)
    const thumbBlocked = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pBlocked).thumbnailKey)
    const thumbGone = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pGone).thumbnailKey)
    const thumbSub = path.join(PATHS.THUMBS_BASE_PATH, rowByKey(pSub).thumbnailKey)
    const blockedNorm = normalizeKey(path.resolve(pBlocked))
    const subNorm = normalizeKey(path.resolve(pSub))
    const origStatSync = fs.statSync.bind(fs)

    fs.unlinkSync(pGone)
    mock.method(fs, 'statSync', (p: any, opts: any) => {
      const norm = normalizeKey(path.resolve(String(p)))
      if (norm === blockedNorm) {
        const err: any = new Error('permission denied')
        err.code = 'EACCES'
        throw err
      }
      if (norm === subNorm) {
        const err: any = new Error('I/O error')
        err.code = 'EIO'
        throw err
      }
      return origStatSync(p, opts)
    })

    try {
      const r2 = await scanOnce(lib, undefined, 2)
      assert.equal(r2.cleaned, 1)
      assert.equal(r2.cleanupSkipped, false)
      assert.deepEqual(r2.unreadableDirs, [])
      assert.ok(rowByKey(pBlocked), '根目录单文件 stat 报 EACCES 时记录应保留')
      assert.equal(fs.existsSync(thumbBlocked), true, '根目录单文件 stat 报 EACCES 时缓存应保留')
      assert.equal(rowByKey(pGone), undefined, '同目录已删除的其他文件应照常清理')
      assert.equal(fs.existsSync(thumbGone), false, '同目录已删除的其他文件缓存应照常清理')
      assert.ok(rowByKey(pSub), '子目录单文件 stat 报 EIO 时记录应保留')
      assert.equal(fs.existsSync(thumbSub), true, '子目录单文件 stat 报 EIO 时缓存应保留')
    } finally {
      mock.restoreAll()
    }
  })

  it('被取消的扫描维持不清理且 cleanupSkipped 为 false', async () => {
    const lib = path.join(home.dir, 'cancelled-no-cleanup')
    const pA = path.join(lib, 'a.jpg')
    const pB = path.join(lib, 'b.jpg')
    await makeJpeg(pA, 70)
    await makeJpeg(pB, 180)
    await scanOnce(lib, undefined, 1)
    fs.unlinkSync(pA)

    const r = await scanOnce(lib, undefined, 1, () => true)
    assert.equal(r.cancelled, true)
    assert.equal(r.cleanupSkipped, false)
    assert.equal(r.cleaned, 0)
    assert.equal(allRows().length, 2)
  })
})

describe('finishText 扫描完成提示', () => {
  const baseTask = (result: Record<string, any>) => ({
    id: 't1',
    kind: 'scan' as const,
    target: 'D:/Photos',
    status: 'done' as const,
    cancelling: false,
    processed: 1,
    total: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    result,
  })

  it('单个文件夹读不到时显示最后一段名称且 warn 为 true', () => {
    const res = finishText(baseTask({ added: 2, unreadableDirs: ['D:/My_Photos/locked'], cleanupSkipped: false }))
    assert.deepEqual(res, {
      text: '扫描完成：新增 2 张，文件夹「locked」读不到，里面的照片这次没有清理',
      warn: true,
    })
  })

  it('多个文件夹读不到时显示数量且 warn 为 true', () => {
    const res = finishText(baseTask({ cleaned: 1, unreadableDirs: ['D:/a/one', 'D:/a/two'], cleanupSkipped: false }))
    assert.deepEqual(res, {
      text: '扫描完成：清理 1 张，有 2 个文件夹读不到，里面的照片这次没有清理',
      warn: true,
    })
  })

  it('根目录中途断开时只追加断开提示，不再追加读不到文件夹提示', () => {
    const res = finishText(baseTask({ cleaned: 1, unreadableDirs: ['D:/a/one'], cleanupSkipped: true }))
    assert.deepEqual(res, {
      text: '扫描完成：清理 1 张。图库文件夹在扫描中途断开，清理未完成',
      warn: true,
    })
  })
})

it('补读拍摄时间实际写入时留下匹配待办', async () => {
  const { refreshCaptureTime } = await import('../src/services/captureTimeUpgrade')
  const { matchingPending } = await import('../src/services/scanMatching')
  const dir = path.join(home.dir, 'refresh-time')
  const file = path.join(dir, 'a.jpg')
  await makeJpeg(file)
  await scanOnce(dir)
  assert.equal(matchingPending(), false)
  db.exec('UPDATE photos SET timePending=1, dateTaken=NULL')
  assert.equal(await refreshCaptureTime(rowByKey(file).id, file), true)
  assert.ok(matchingPending())
})

it('扫描期间别处删记录留下的待办也会触发地点重算', async () => {
  const { removePhotoRecord } = await import('../src/services/scan')
  const dir = path.join(home.dir, 'place-during-scan')
  const other = path.join(home.dir, 'other-library', 'b.jpg')
  await makeJpeg(path.join(dir, 'a.jpg'))
  await makeJpeg(other)
  await scanOnce(path.dirname(other))
  await scanOnce(dir)
  const row = rowByKey(other)
  db.exec('INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng) VALUES (78,1,2,1,2)')
  db.prepare('UPDATE photos SET placeGroupId=78,latitude=1,longitude=2 WHERE id=?').run(row.id)
  await scanOnce(dir, p => {
    if (p.stage === 'scanning') removePhotoRecord(row)
  })
  assert.equal(rowByKey(other), undefined)
  assert.equal(db.prepare('SELECT 1 FROM place_groups WHERE id=78').get(), undefined)
})

it('核对途中改名的子目录保留照片和星级，只清理扫描前就删除的文件', async () => {
  const dir = path.join(home.dir, 'rename-during-check')
  const sub = path.join(dir, 'sub')
  const gone = path.join(dir, 'gone.jpg')
  const files = ['a', 'b'].map(name => path.join(sub, name + '.jpg'))
  for (const file of [gone, ...files]) await makeJpeg(file)
  await scanOnce(dir)
  db.exec('UPDATE photos SET rating=4')
  fs.unlinkSync(gone)
  const stat = fs.statSync
  let ready = false
  let moved = false
  mock.method(fs, 'statSync', (file: string, ...args: any[]) => {
    if (ready && !moved && (file === gone || files.includes(file))) {
      fs.renameSync(sub, sub + '-moved')
      moved = true
    }
    return (stat as any)(file, ...args)
  })
  try {
    const result = await scanOnce(dir, p => { ready = p.processed === p.total })
    assert.ok(moved)
    assert.equal(result.removed, 1)
    assert.equal(rowByKey(gone), undefined)
    assert.equal(db.prepare('SELECT COUNT(*) FROM photos WHERE rating=4').pluck().get(), 2)
  } finally { mock.restoreAll() }
})

it('核对已删除文件途中图库掉线，保留整批记录和手动标记', async () => {
  const dir = path.join(home.dir, 'disconnect-during-check')
  const files = ['a', 'b', 'c'].map(name => path.join(dir, name + '.jpg'))
  for (const file of files) await makeJpeg(file)
  await scanOnce(dir)
  db.exec('UPDATE photos SET rating=4')
  fs.unlinkSync(files[0])
  const stat = fs.statSync
  let moved = false
  mock.method(fs, 'statSync', (file: string, ...args: any[]) => {
    if (!moved && file === files[0]) {
      fs.renameSync(dir, dir + '-offline')
      moved = true
    }
    return (stat as any)(file, ...args)
  })
  try {
    const result = await scanOnce(dir)
    assert.ok(moved)
    assert.equal(result.cleanupSkipped, true)
    assert.equal(result.removed, 0)
    assert.equal(db.prepare('SELECT COUNT(*) FROM photos WHERE rating=4').pluck().get(), 3)
  } finally { mock.restoreAll() }
})

it('删除前复核恢复的文件和已改路径的记录，只清理仍缺失的两张', async () => {
  const dir = path.join(home.dir, 'recheck')
  const files = ['a', 'b', 'c', 'd', 'e'].map(name => path.join(dir, name + '.jpg'))
  for (const file of files) await makeJpeg(file)
  await scanOnce(dir)
  const changed = rowByKey(files[1]).id
  for (const file of files.slice(0, 4)) fs.unlinkSync(file)
  const stat = fs.statSync
  const seen = new Set<string>()
  mock.method(fs, 'statSync', (file: string, ...args: any[]) => {
    if (seen.has(file)) {
      if (file === files[0]) fs.copyFileSync(files[4], file)
      if (file === files[1]) db.prepare('UPDATE photos SET storageKey=? WHERE id=?').run(normalizeKey(files[1]) + '.new', changed)
    }
    seen.add(file)
    return (stat as any)(file, ...args)
  })
  try {
    const result = await scanOnce(dir)
    assert.equal(result.removed, 2)
    assert.ok(rowByKey(files[0]))
    assert.ok(rowByKey(files[1] + '.new'))
    assert.ok(rowByKey(files[4]))
  } finally { mock.restoreAll() }
})

it('扫描外删记录后，无变化扫描补算原片配对和空地点组', async () => {
  const { removePhotoRecord } = await import('../src/services/scan')
  const { matchingPending } = await import('../src/services/scanMatching')
  const dir = path.join(home.dir, 'resume-delete')
  const original = path.join(dir, 'original.jpg')
  const edited = path.join(dir, 'edited.jpg')
  await makeJpeg(original)
  await makeJpeg(edited)
  await scanOnce(dir)
  const row = rowByKey(original)
  db.exec('INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng) VALUES (77,1,2,1,2)')
  db.prepare('UPDATE photos SET placeGroupId=77,latitude=1,longitude=2 WHERE id=?').run(row.id)
  db.prepare('UPDATE photos SET originalPhotoId=? WHERE id=?').run(row.id, rowByKey(edited).id)
  fs.unlinkSync(original)
  removePhotoRecord(row)
  assert.ok(matchingPending())
  const result = await scanOnce(dir)
  assert.equal(result.existingPhotos, 1)
  assert.equal(result.added + result.updated + result.removed, 0)
  assert.equal(db.prepare('SELECT originalPhotoId FROM photos').pluck().get(), null)
  assert.equal(db.prepare('SELECT 1 FROM place_groups WHERE id=77').get(), undefined)
  assert.equal(matchingPending(), false)
})

it('只剩越界待办时无变化扫描也要通知一次，结果相同不通知，地点出错不新建匹配待办', async () => {
  const { onAppEvent } = await import('../src/services/websocket')
  const { settlePlaces } = await import('../src/services/places')
  const { matchingPending } = await import('../src/services/scanMatching')
  const dir = path.join(home.dir, 'pending-place')
  fs.mkdirSync(dir)
  db.exec(`DELETE FROM place_groups;
    INSERT INTO photos(id,storageKey,latitude,longitude) VALUES('a','a',1,2),('b','b',1,2),('c','c',1,2)`)
  settlePlaces()
  db.exec("UPDATE photos SET latitude=CASE WHEN id='a' THEN 0.997 ELSE 1.003 END")
  settlePlaces()
  assert.deepEqual(db.prepare('SELECT id FROM place_pending').pluck().all(), ['a'])
  const events: string[] = []
  const off = onAppEvent(event => { if (event.type === 'photos-changed') events.push(event.type) })
  try {
    const result = await scanOnce(dir)
    assert.equal(result.added + result.updated + result.removed + result.moved, 0)
    assert.deepEqual(events, ['photos-changed'])
    db.exec("UPDATE photos SET latitude=latitude WHERE id='a'")
    await scanOnce(dir)
    assert.equal(events.length, 1)
    db.exec("UPDATE photos SET placeOverride='公园' WHERE id='a'; CREATE TEMP TRIGGER reject_names BEFORE UPDATE OF locationName ON photos BEGIN SELECT RAISE(ABORT,'failure'); END")
    await scanOnce(dir)
    assert.equal(matchingPending(), false)
    db.exec('DROP TRIGGER reject_names')
    await scanOnce(dir)
    assert.equal(db.prepare("SELECT locationName FROM photos WHERE id='a'").pluck().get(), '公园')
  } finally {
    off()
    db.exec('DROP TRIGGER IF EXISTS reject_names')
  }
})

it('移除图库让出执行机会后立即重扫，保留重新入库的照片', async () => {
  const { removeLibrary } = await import('../src/services/libraries')
  const dir = path.join(home.dir, 'remove-rescan')
  const file = path.join(dir, 'a.jpg')
  await makeJpeg(file)
  await scanOnce(dir)
  const removing = removeLibrary(dir)
  assert.equal(rowByKey(file), undefined)
  const scanning = scanOnce(dir)
  const [removed, scanned] = await Promise.all([removing, scanning])
  assert.equal(removed?.removedPhotos, 1)
  assert.equal(scanned.added, 1)
  assert.ok(rowByKey(file))
  assert.equal(db.prepare('SELECT isEdited FROM photos').pluck().get(), 0)
})
