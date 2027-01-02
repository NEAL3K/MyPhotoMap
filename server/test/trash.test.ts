import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'
import { rawBytes, twoTone } from './rawFixture'
import type { Recycler, RecycleOutcome } from '../src/services/recycleBin'

/**
 * 垃圾桶与删除。照片都是在临时目录里现做的；除了最后一项（只在 Windows 上）用真的回收站，
 * 其余用假的：成功就把文件挪进临时目录里的 bin，失败就原样不动
 */
const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const { applyRelocate } = await import('../src/services/libraryRelocate')
const { KEEP_DAYS, moveTrashPaths, purgeDeletedPhotos } = await import('../src/services/deletedPhotos')
const { addToTrash, putBack, setDefaultFiles, setTrashFiles, startDelete, trashState } = await import('../src/services/trash')
const { fillPlaces } = await import('../src/services/placeFill')
const { setPlaceName } = await import('../src/services/places')
const { createFavorite, deleteFavorite } = await import('../src/services/favoritePlaces')
const { getTask } = await import('../src/services/tasks')
const { openRecycler } = await import('../src/services/recycleBin')
const { exiftool } = await import('exiftool-vendored')

const lib = path.join(home.dir, 'lib')
const binDir = path.join(home.dir, 'bin')
const at = (name: string) => path.join(lib, name)
const key = (name: string) => normalizeKey(at(name))
const T0 = new Date('2024-05-01T08:00:00.000Z')

let raw: Buffer
async function put(name: string, r = 100) {
  fs.mkdirSync(lib, { recursive: true })
  fs.writeFileSync(at(name), /\.(arw|dng|nef)$/i.test(name) ? raw : await sharp({ create: { width: 90, height: 60, channels: 3, background: { r, g: 90, b: 90 } } }).jpeg().toBuffer())
  fs.utimesSync(at(name), T0, T0)
}
const scan = () => scanOnce(lib, undefined, 2)
const row = (name: string) => getDB().prepare('SELECT * FROM photos WHERE storageKey = ?').get(key(name)) as any
const id = (name: string) => row(name).id as string
const count = (table: string) => getDB().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()
const exists = (name: string) => fs.existsSync(at(name))
const fromBin = (name: string) => fs.renameSync(path.join(binDir, name), at(name))
const inTrash = () => trashState().items.map((i) => i.id)

function fakeBin(fail: Record<string, RecycleOutcome> = {}, onFile?: (name: string) => void): Recycler {
  return {
    async recycle(file) {
      const name = path.basename(file)
      onFile?.(name)
      if (fail[name]) return fail[name]
      fs.renameSync(file, path.join(binDir, name))
      return null
    },
    close: () => {},
  }
}

/** 界面点删除时交的内容：看到的清单版本、这几张、确认框里写的各类文件个数 */
function request(ids: string[]) {
  const { rev, items } = trashState()
  const counts = { jpg: 0, heic: 0, raw: 0, other: 0, mov: 0 }
  for (const i of items) if (ids.includes(i.id)) for (const k of i.remove) counts[k]++
  return { rev, ids, counts }
}

/** files：先把这几张改成要删的文件，再删 */
async function deleteAll(bin: Recycler = fakeBin(), files?: 'both' | 'jpg' | 'raw', ids = inTrash()) {
  if (files) setTrashFiles({ ids, files })
  const { task } = startDelete(request(ids), () => bin)
  while (['queued', 'running'].includes(getTask(task.id)!.status)) await new Promise((r) => setTimeout(r, 5))
  const done = getTask(task.id)!
  assert.notEqual(done.status, 'failed', done.error)
  // 这里没有 HEIC 和实况视频，在 live-photos.test.ts 里测
  const { heic, mov, ...result } = done.result as Record<'jpg' | 'heic' | 'raw' | 'other' | 'mov' | 'deleted' | 'failed', number>
  assert.deepEqual([heic, mov], [0, 0])
  return result
}

/** 主人手动做的数据：放进相册并当封面、有移动记录、标成片、打星、单张地名、整组地名 */
function mark(photoId: string) {
  const db = getDB()
  const now = new Date().toISOString()
  const album = (name: string) => Number(db.prepare('INSERT INTO albums (name, coverPhotoId, createdAt, updatedAt) VALUES (?, ?, ?, ?)').run(name, photoId, now, now).lastInsertRowid)
  const [a, b] = [album('a'), album('b')]
  const join = db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, ?, ?)')
  join.run(a, photoId, -1, now)
  join.run(b, photoId, 1, now)
  db.prepare('INSERT INTO album_moves (photoId, fromAlbumId, toAlbumId, movedAt) VALUES (?, ?, ?, ?)').run(photoId, a, b, now)
  db.prepare("UPDATE photos SET portfolioPick = 1, rating = 4, userTags = json_array('海边'), placeOverride = '湖边' WHERE id = ?").run(photoId)
}
const age = (days: number) => {
  const t = new Date(Date.now() - days * 86_400_000).toISOString()
  getDB().prepare('UPDATE deleted_photos SET deletedAt = ?').run(t)
  getDB().prepare('UPDATE deleted_files SET deletedAt = ?').run(t)
}
function assertMarked(name: string, photoId: string) {
  const r = row(name)
  assert.equal(r.id, photoId)
  assert.equal(r.portfolioPick, 1)
  assert.equal(r.rating, 4)
  assert.equal(r.userTags, '["海边"]')
  assert.equal(r.placeOverride, '湖边')
  assert.deepEqual(getDB().prepare('SELECT photoId, mode FROM album_photos ORDER BY mode').all(), [{ photoId, mode: -1 }, { photoId, mode: 1 }])
  assert.equal(getDB().prepare('SELECT photoId FROM album_moves').pluck().get(), photoId)
  assert.deepEqual(getDB().prepare('SELECT coverPhotoId FROM albums').pluck().all(), [photoId, photoId])
}

before(async () => {
  prepareDB()
  raw = rawBytes({ embedded: await twoTone(300, 200) })
})
beforeEach(() => {
  getDB().exec('DELETE FROM trash; DELETE FROM deleted_photos; DELETE FROM deleted_files; DELETE FROM album_photos; DELETE FROM album_moves; DELETE FROM albums; DELETE FROM photos; DELETE FROM place_groups; DELETE FROM favorite_places; DELETE FROM settings')
  for (const d of [lib, binDir]) {
    fs.rmSync(d, { recursive: true, force: true })
    fs.mkdirSync(d, { recursive: true })
  }
})
after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('搬家后的垃圾桶和还原记录', () => {
  it('整库换位置后按新路径删除配对文件，已删除的照片还原到新位置也能接回标记', async () => {
    for (const name of ['a.jpg', 'b.jpg', 'b.arw']) await put(name)
    await scan()
    const a = id('a.jpg'), b = id('b.jpg')
    mark(a)
    await addToTrash({ ids: [a, b] })
    await deleteAll(fakeBin(), 'jpg', [a])
    age(15)
    const deletedAt = getDB().prepare('SELECT deletedAt FROM deleted_files').pluck().get()
    const next = path.join(home.dir, 'relocated')
    fs.renameSync(lib, next)
    await applyRelocate(lib, next)
    assert.equal(getDB().prepare('SELECT deletedAt FROM deleted_files').pluck().get(), deletedAt)
    fs.renameSync(path.join(binDir, 'a.jpg'), path.join(next, 'a.jpg'))
    await scanOnce(next, undefined, 2)
    assert.equal(getDB().prepare('SELECT portfolioPick FROM photos WHERE id = ?').pluck().get(a), 1)
    assert.deepEqual(await deleteAll(), { jpg: 1, raw: 1, other: 0, deleted: 1, failed: 0, cancelled: false })
  })

  it('放进垃圾桶时还在补读 RAW，旧请求不能覆盖已经更新的主文件路径', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    const adding = addToTrash({ ids: [a] })
    moveTrashPaths(() => key('next/a.jpg'))
    await adding
    const saved = getDB().prepare('SELECT filesAtAdd FROM trash WHERE photoId = ?').pluck().get(a) as string
    assert.deepEqual(JSON.parse(saved).map((f: { path: string }) => f.path), [key('next/a.jpg')])
  })

  it('搬家不改放入时的大小和修改时间，换过的文件仍拒绝删除', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a] })
    const next = path.join(home.dir, 'replaced')
    fs.mkdirSync(next)
    fs.writeFileSync(path.join(next, 'a.jpg'), 'replacement')
    await applyRelocate(lib, next)
    assert.equal((await deleteAll()).failed, 1)
    assert.equal(fs.readFileSync(path.join(next, 'a.jpg'), 'utf8'), 'replacement')
    assert.deepEqual(inTrash(), [a])
  })

  it('只删 RAW 后移动 JPG，随后删掉 JPG，再还原 RAW 仍能找到原照片', async () => {
    for (const name of ['a.jpg', 'a.arw']) await put(name)
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll(fakeBin(), 'raw')
    await addToTrash({ ids: [a] })
    fs.mkdirSync(at('next'))
    fs.renameSync(at('a.jpg'), at('next/a.jpg'))
    await scan()
    assert.equal(id('next/a.jpg'), a)
    assert.equal((await deleteAll()).jpg, 1)
    fs.renameSync(path.join(binDir, 'a.arw'), at('next/a.arw'))
    await scan()
    assertMarked('next/a.arw', a)
  })

  it('整对移动可以删除；原 RAW 还在时，新目录下即使有相同的 RAW 也不删', async () => {
    for (const name of ['a.jpg', 'a.arw', 'b.jpg', 'b.arw']) await put(name)
    await scan()
    const a = id('a.jpg'), b = id('b.jpg')
    await addToTrash({ ids: [a, b] })
    fs.mkdirSync(at('next'))
    for (const name of ['a.jpg', 'a.arw', 'b.jpg']) fs.renameSync(at(name), at('next/' + name))
    await put('next/b.arw')
    await scan()
    assert.deepEqual(await deleteAll(fakeBin(), 'raw'), { jpg: 0, raw: 1, other: 0, deleted: 1, failed: 1, cancelled: false })
    assert.ok(!exists('next/a.arw') && exists('next/b.arw') && exists('b.arw'))
    assert.deepEqual(inTrash(), [b])
  })
})

describe('垃圾桶', () => {
  it('放进、放回都不动文件；放回后能原样撤销', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a, 'none'] })
    assert.deepEqual(trashState().items, [{ id: a, kinds: ['jpg', 'raw'], files: 'both', remove: ['jpg', 'raw'], error: null }])
    const { undo } = putBack({ ids: [a] })
    assert.deepEqual(inTrash(), [])
    await addToTrash(undo)
    assert.deepEqual(trashState().items[0].kinds, ['jpg', 'raw'])
    assert.ok(exists('a.jpg') && exists('a.arw'))
    await assert.rejects(() => addToTrash({ ids: ['none'] }), /照片不存在/)
  })

  it('撤销放回后，照片回到原来的位置', async () => {
    for (const n of ['a.jpg', 'b.jpg', 'c.jpg']) await put(n)
    await scan()
    const ids = ['a.jpg', 'b.jpg', 'c.jpg'].map(id)
    await addToTrash({ ids })
    await addToTrash(putBack({ ids: [ids[1]] }).undo)
    assert.deepEqual(trashState().items.map((i) => i.id), ids)
  })

  it('旧垃圾桶补列后仍能恢复，重复升级不改变原数据', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    const db = getDB()
    db.exec('DROP TABLE trash; CREATE TABLE trash (photoId TEXT PRIMARY KEY, files TEXT, addedAt TEXT NOT NULL, error TEXT)')
    db.prepare('INSERT INTO trash VALUES (?, ?, ?, NULL)').run(a, 'raw', T0.toISOString())
    prepareDB()
    prepareDB()
    assert.deepEqual(inTrash(), [a])
    // 最早的预览版也记过一列类型，那不是现在这种选择，没记过的一律按整张
    assert.equal(trashState().items[0].files, 'both')
    assert.deepEqual(putBack({ ids: [a] }).undo.ids, [a])
    assert.ok(exists('a.jpg'))
  })

  it('一次删除里每张照片按自己记下的删，改默认选项不影响已经放进来的', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg', 'b.arw', 'c.jpg', 'c.arw', 'd.arw', 'e.jpg', 'e.arw']) await put(n)
    await scan()
    const [a, b, c, d, e] = ['a.jpg', 'b.jpg', 'c.jpg', 'd.arw', 'e.jpg'].map(id)
    await addToTrash({ ids: [a, d], files: 'both' })
    await addToTrash({ ids: [b, e], files: 'jpg' })
    await addToTrash({ ids: [c], files: 'raw' })
    setDefaultFiles({ files: 'raw' })
    assert.deepEqual(trashState().items.map((i) => [i.id, i.files]), [[a, 'both'], [d, 'both'], [b, 'jpg'], [e, 'jpg'], [c, 'raw']])
    // 只处理选中的，e 留着
    assert.deepEqual(await deleteAll(fakeBin(), undefined, [a, b, c, d]), { jpg: 2, raw: 3, other: 0, deleted: 4, failed: 0, cancelled: false })
    assert.deepEqual(fs.readdirSync(lib).sort(), ['b.arw', 'c.jpg', 'e.arw', 'e.jpg'])
    assert.deepEqual(inTrash(), [e])
  })

  it('只删一种时，只有一种文件的照片不放进来；不写要删的文件时用当前选项', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg', 'c.arw']) await put(n)
    await scan()
    const [a, b, c] = [id('a.jpg'), id('b.jpg'), id('c.arw')]
    for (const files of ['raw', 'jpg'] as const) {
      const r = await addToTrash({ ids: [a, b, c], files })
      assert.deepEqual([r.added, r.skipped], [[a], [b, c]])
      assert.deepEqual(trashState().items.map((i) => [i.id, i.files]), [[a, files]])
      putBack({ ids: [a] })
    }
    assert.deepEqual((await addToTrash({ ids: [b, c], files: 'raw' })).items, [])
    setDefaultFiles({ files: 'raw' })
    assert.deepEqual((await addToTrash({ ids: [a, b] })).skipped, [b])
    assert.equal(trashState().items[0].files, 'raw')
    await assert.rejects(() => addToTrash({ ids: [b], files: 'none' }), /files 必须是/)
    // 以前存的「都不删」按整张
    getDB().prepare("UPDATE settings SET value = 'none' WHERE key = 'trashFiles'").run()
    assert.equal(trashState().defaultFiles, 'both')
    assert.throws(() => setDefaultFiles({ files: 'none' }), /files 必须是/)
  })

  it('撤销放进垃圾桶不盖掉另一处改过的选项或重新放入的记录', async () => {
    for (const name of ['a.jpg', 'a.arw']) await put(name)
    await scan()
    const a = id('a.jpg')
    const ids = [a]
    const added = await addToTrash({ ids, files: 'raw' })
    const expected = { addedAt: added.addedAt[a], files: 'raw' as const }
    setTrashFiles({ ids, files: 'jpg' })
    assert.deepEqual(putBack({ ids, expected }).undo.ids, [])
    putBack({ ids })
    await addToTrash({ ids, files: 'raw' })
    assert.deepEqual(putBack({ ids, expected }).undo.ids, [])
    assert.deepEqual(inTrash(), ids)
  })

  it('恢复后清掉记下的；撤销恢复时连同原来记下的一起回来', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg', 'b.arw', 'c.jpg']) await put(n)
    await scan()
    const [a, b, c] = ['a.jpg', 'b.jpg', 'c.jpg'].map(id)
    await addToTrash({ ids: [a], files: 'raw' })
    await addToTrash({ ids: [b], files: 'jpg' })
    await addToTrash({ ids: [c], files: 'both' })
    const { undo } = putBack({ ids: [a, b, c] })
    await addToTrash(undo)
    assert.deepEqual(trashState().items.map((i) => [i.id, i.files]), [[a, 'raw'], [b, 'jpg'], [c, 'both']])
    putBack({ ids: [a] })
    await addToTrash({ ids: [a], files: 'both' })
    assert.equal(trashState().items.find((i) => i.id === a)!.files, 'both')
  })

  it('改要删的文件：只有一种文件的不变；改过以后，之前确认的清单作废', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg']) await put(n)
    await scan()
    const [a, b] = [id('a.jpg'), id('b.jpg')]
    await addToTrash({ ids: [a, b], files: 'both' })
    const before = request([a, b])
    const r = setTrashFiles({ ids: [a, b], files: 'raw' })
    assert.deepEqual([r.changed, r.skipped], [[a], [b]])
    assert.deepEqual(r.items.map((i) => [i.files, i.remove]), [['raw', ['raw']], ['both', ['jpg']]])
    assert.throws(() => startDelete(before, () => fakeBin()), /有变化/)
    // 清单是新的，但确认框里的个数和要删的对不上，或者没有交个数（旧网页），都不删
    const now = request([a, b])
    for (const counts of [before.counts, undefined, { jpg: 1, raw: 0, other: 0 }]) {
      assert.throws(() => startDelete({ ...now, counts }, () => fakeBin()), /不一致/)
    }
    assert.throws(() => setTrashFiles({ ids: ['none'], files: 'raw' }), /不在垃圾桶里/)
    assert.deepEqual(fs.readdirSync(binDir), [])
    assert.ok(exists('a.jpg') && exists('a.arw') && exists('b.jpg'))
  })

  it('排队后又改了要删的文件，这张跳过，不按旧的删', async () => {
    for (const n of ['a.jpg', 'b.jpg', 'b.arw']) await put(n)
    await scan()
    const [a, b] = [id('a.jpg'), id('b.jpg')]
    await addToTrash({ ids: [a, b], files: 'both' })
    const r = await deleteAll(fakeBin({}, () => {
      setTrashFiles({ ids: [b], files: 'raw' })
      assert.throws(() => setTrashFiles({ ids: [a], files: 'raw' }), /正在删除/)
    }))
    assert.deepEqual([r.jpg, r.raw, r.deleted], [1, 0, 1])
    assert.ok(exists('b.jpg') && exists('b.arw'))
    assert.deepEqual(inTrash(), [b])
  })

  it('清单和确认时看到的不一样就不删；确认后恢复的那张不删', async () => {
    for (const n of ['a.jpg', 'b.jpg', 'c.jpg', 'c.arw']) await put(n)
    await scan()
    const [a, b, c] = [id('a.jpg'), id('b.jpg'), id('c.jpg')]
    await addToTrash({ ids: [a, b] })
    const { rev } = trashState()
    await addToTrash({ ids: [c] })
    assert.throws(() => startDelete({ rev }), /有变化/)
    assert.throws(() => startDelete({}), /有变化/)
    const r = await deleteAll(fakeBin({}, (n) => {
      if (n !== 'a.jpg') return
      putBack({ ids: [b] })
      putBack({ ids: [c] })
    }))
    assert.deepEqual(r, { jpg: 1, raw: 0, other: 0, deleted: 1, failed: 0, cancelled: false })
    assert.ok(!exists('a.jpg') && exists('b.jpg') && exists('c.jpg') && exists('c.arw'))
    assert.deepEqual(inTrash(), [])
  })

  it('重新扫描后，单独放进垃圾桶的 RAW 不会让后来配上的 JPG 跟着被删', async () => {
    await put('a.jpg')
    fs.mkdirSync(at('raw'), { recursive: true })
    await put('raw/a.arw')
    await scan()
    await addToTrash({ ids: [id('raw/a.arw')] })
    fs.renameSync(at('raw/a.arw'), at('a.ARW'))
    await scan()
    assert.equal(count('photos'), 1)
    assert.deepEqual(inTrash(), [])
  })
})

describe('删除', () => {
  for (const [kind, keep] of [['jpg', 'arw'], ['raw', 'jpg']] as const) {
    it(`只删 ${kind} 时，保留文件不在或有变化，整张跳过`, async () => {
      for (const name of ['a.jpg', 'a.arw', 'b.jpg', 'b.arw']) await put(name)
      await scan()
      const ids = [id('a.jpg'), id('b.jpg')]
      await addToTrash({ ids })
      fs.unlinkSync(at('a.' + keep))
      fs.appendFileSync(at('b.' + keep), 'changed')
      assert.equal((await deleteAll(fakeBin(), kind)).failed, 2)
      assert.deepEqual(fs.readdirSync(binDir), [])
      assert.deepEqual(inTrash(), ids)
      assert.deepEqual(trashState().items.map((i) => i.error), ['找不到要保留的文件', '要保留的文件有变化'])
    })
  }

  it('无论保留还是删除，先检查云端占位文件，不读取文件内容', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    await addToTrash({ ids: [id('a.jpg')] })
    for (const kinds of ['jpg', 'raw', 'both'] as const) {
      const bin: Recycler = {
        inspect: async file => file.endsWith('.arw') ? 'cloud-only' : null,
        recycle: async () => assert.fail('不应调用回收站'),
        close() {},
      }
      assert.equal((await deleteAll(bin, kinds)).failed, 1)
      assert.equal(trashState().items[0].error, '文件只在云端，请先下载到本机')
      assert.ok(exists('a.jpg') && exists('a.arw'))
    }
  })

  it('软件外移走 JPG 后重扫改用 RAW，不把已消失的 JPG 误称为要保留的文件', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    await addToTrash({ ids: [id('a.jpg')] })
    fs.renameSync(at('a.jpg'), path.join(binDir, 'outside.jpg'))
    await scan()
    assert.equal((await deleteAll()).failed, 1)
    assert.equal(trashState().items[0].error, '文件配对有变化，请先恢复照片，再放进垃圾桶')
    assert.ok(exists('a.arw'))
  })

  it('只删 RAW 的照片，JPG 在软件外没了、重扫后只剩 RAW：一个都不删，并写明原因', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a], files: 'raw' })
    fs.renameSync(at('a.jpg'), path.join(binDir, 'outside.jpg'))
    await scan()
    const [item] = trashState().items
    assert.deepEqual([item.id, item.kinds, item.files, item.remove], [a, ['raw'], 'raw', []])
    assert.equal(item.error, '文件配对有变化，请先恢复照片，再放进垃圾桶')
    assert.throws(() => startDelete(request([a]), () => fakeBin()), /没有可删除/)
    assert.deepEqual(setTrashFiles({ ids: [a], files: 'both' }).skipped, [a])
    // 撤销恢复也不会变成能删
    await addToTrash(putBack({ ids: [a] }).undo)
    assert.deepEqual(trashState().items[0].remove, [])
    assert.ok(exists('a.arw'))
  })

  it('整张删除的 JPG 后来配上了 RAW：两个都不删', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a] })
    await put('a.arw')
    await scan()
    assert.deepEqual(trashState().items[0].kinds, ['jpg', 'raw'])
    assert.equal((await deleteAll()).failed, 1)
    assert.equal(trashState().items[0].error, '文件配对有变化，请先恢复照片，再放进垃圾桶')
    assert.ok(exists('a.jpg') && exists('a.arw'))
  })

  it('停止时按文件数报告已成功的部分，恢复后可以重新放入', async () => {
    for (const name of ['a.jpg', 'a.arw', 'b.jpg']) await put(name)
    await scan()
    const ids = [id('a.jpg'), id('b.jpg')]
    await addToTrash({ ids })
    const { task } = startDelete(request(ids), () => fakeBin({ 'b.jpg': 'unconfirmed' }))
    while (['queued', 'running'].includes(getTask(task.id)!.status)) await new Promise((r) => setTimeout(r, 5))
    assert.match(getTask(task.id)!.error!, /已放入回收站 2 个文件/)
    putBack({ ids: [ids[1]] })
    await addToTrash({ ids: [ids[1]] })
    assert.equal(trashState().items[0].error, null)
  })

  it('JPG 已进回收站而 RAW 暂时读不了，重试只处理 RAW', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a] })
    const bin = fakeBin({}, (name) => {
      if (name === 'a.jpg') fs.renameSync(at('a.arw'), path.join(binDir, 'aside.arw'))
    })
    assert.equal((await deleteAll(bin)).failed, 1)
    assert.deepEqual(trashState().items[0].kinds, ['raw'])
    assert.equal(id('a.arw'), a)
    fs.renameSync(path.join(binDir, 'aside.arw'), at('a.arw'))
    assert.equal((await deleteAll()).raw, 1)
    assert.deepEqual(inTrash(), [])
  })

  it('空间不足、路径太长、路径末尾有点时分别说明原因，文件都留下', async () => {
    const names = ['a.jpg', 'b.jpg', 'c.jpg']
    for (const name of names) await put(name)
    await scan()
    await addToTrash({ ids: names.map(id) })
    const result = await deleteAll(fakeBin({ 'a.jpg': 'no-space', 'b.jpg': 'too-long', 'c.jpg': 'unsafe-path' }))
    assert.equal(result.deleted, 0)
    assert.equal(result.failed, 3)
    assert.deepEqual(trashState().items.map((i) => i.error), ['Windows 回收站空间不足', '文件路径太长', '文件名或文件夹名以点或空格结尾'])
    assert.ok(names.every(exists))
  })

  it('同路径文件被替换、配对变化或原文件消失时不把新文件送进回收站', async () => {
    for (const name of ['a.jpg', 'a.arw', 'b.jpg', 'c.jpg']) await put(name)
    await scan()
    const ids = ['a.jpg', 'b.jpg', 'c.jpg'].map(id)
    await addToTrash({ ids })
    fs.appendFileSync(at('a.arw'), 'changed')
    fs.appendFileSync(at('a.jpg'), 'changed')
    await put('b.arw')
    await scan()
    fs.unlinkSync(at('c.jpg'))
    const r = await deleteAll(fakeBin(), 'both', [ids[0], ids[2]])
    assert.equal(r.failed, 2)
    assert.equal((await deleteAll(fakeBin(), 'raw', [ids[1]])).failed, 1)
    assert.ok(exists('a.jpg') && exists('a.arw') && exists('b.arw'))
    assert.deepEqual(inTrash(), ids)
    assert.deepEqual(trashState().items.map((i) => i.error), ['文件有变化，请恢复照片并重新扫描', '文件配对有变化，请先恢复照片，再放进垃圾桶', '找不到文件'])
  })

  it('重复提交只执行一次，正在送入回收站的照片不能同时恢复', async () => {
    await put('a.jpg')
    await scan()
    const ids = [id('a.jpg')]
    await addToTrash({ ids })
    const input = request(ids)
    let calls = 0
    const done = deleteAll(fakeBin({}, () => {
      calls++
      assert.throws(() => putBack({ ids }), /正在删除/)
    }))
    assert.throws(() => startDelete(input), /正在删除/)
    assert.equal((await done).deleted, 1)
    assert.equal(calls, 1)
  })

  it('整张删掉：文件进回收站，记录、缩略图清掉，其他照片不受影响', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg']) await put(n)
    await scan()
    const thumb = path.join(PATHS.THUMBS_BASE_PATH, row('a.jpg').thumbnailKey)
    assert.ok(fs.existsSync(thumb))
    await addToTrash({ ids: [id('a.jpg')] })
    assert.deepEqual(await deleteAll(), { jpg: 1, raw: 1, other: 0, deleted: 1, failed: 0, cancelled: false })
    assert.deepEqual(fs.readdirSync(binDir).sort(), ['a.arw', 'a.jpg'])
    assert.ok(!fs.existsSync(thumb) && exists('b.jpg'))
    assert.equal(count('photos'), 1)
    assert.deepEqual(inTrash(), [])
  })

  it('只删 JPG 后暂缓读取 RAW 也会留下待办', async () => {
    const { switchToRaw } = await import('../src/services/scan')
    const { matchingPending } = await import('../src/services/scanMatching')
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    fs.renameSync(at('a.jpg'), path.join(binDir, 'a.jpg'))
    assert.equal(matchingPending(), false)
    assert.equal(await switchToRaw(a, true), false)
    assert.equal(id('a.arw'), a)
    assert.ok(matchingPending())
  })

  it('只删 JPG 改用 RAW 后未收尾，无变化扫描会清除失效的修图配对', async () => {
    const { switchToRaw } = await import('../src/services/scan')
    const { matchingPending } = await import('../src/services/scanMatching')
    await put('a.jpg')
    await put('a.arw')
    await put('b.jpg')
    await scan()
    const a = id('a.jpg')
    getDB().prepare('UPDATE photos SET originalPhotoId=? WHERE id=?').run(a, id('b.jpg'))
    fs.renameSync(at('a.jpg'), path.join(binDir, 'a.jpg'))
    assert.equal(matchingPending(), false)
    assert.equal(await switchToRaw(a), true)
    assert.ok(matchingPending())
    assert.equal(row('b.jpg').originalPhotoId, a)
    const result = await scan()
    assert.equal(result.updated + result.added + result.removed, 0)
    assert.equal(row('b.jpg').originalPhotoId, null)
    assert.equal(matchingPending(), false)
  })

  it('只删 JPG：RAW 不动，照片改用 RAW，编号和手动数据不变', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll(fakeBin(), 'jpg')
    assert.deepEqual(fs.readFileSync(at('a.arw')), raw)
    assert.equal(exists('a.jpg'), false)
    assertMarked('a.arw', a)
    assert.equal(row('a.arw').rawKey, null)
    assert.deepEqual([row('a.arw').width, row('a.arw').mimeType], [300, 'image/x-raw'])
    assert.deepEqual(inTrash(), [])
    // 还原 JPG 后重新扫描，合回同一张
    fromBin('a.jpg')
    await scan()
    assertMarked('a.jpg', a)
    assert.equal(row('a.jpg').rawKey, key('a.arw'))
  })

  it('只删 RAW：JPG 不动，其他都不变', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const before = row('a.jpg')
    const bytes = fs.readFileSync(at('a.jpg'))
    await addToTrash({ ids: [before.id] })
    assert.deepEqual(await deleteAll(fakeBin(), 'raw'), { jpg: 0, raw: 1, other: 0, deleted: 1, failed: 0, cancelled: false })
    assert.deepEqual(fs.readFileSync(at('a.jpg')), bytes)
    assert.equal(exists('a.arw'), false)
    assert.deepEqual(row('a.jpg'), { ...before, rawKey: null })
    assert.deepEqual(inTrash(), [])
  })

  it('放不进回收站：文件仍在原处，照片留在垃圾桶里并写明原因', async () => {
    await put('a.jpg')
    await scan()
    const before = row('a.jpg')
    await addToTrash({ ids: [before.id] })
    assert.deepEqual(await deleteAll(fakeBin({ 'a.jpg': 'no-bin' })), { jpg: 0, raw: 0, other: 0, deleted: 0, failed: 1, cancelled: false })
    assert.ok(exists('a.jpg'))
    assert.deepEqual(row('a.jpg'), before)
    assert.deepEqual(trashState().items, [{ id: before.id, kinds: ['jpg'], files: 'both', remove: ['jpg'], error: '所在位置不支持 Windows 回收站' }])
    assert.equal(count('deleted_photos') as number + (count('deleted_files') as number), 0)
  })

  it('中途失败：没有删掉的仍在垃圾桶里，已经删掉的不受影响', async () => {
    for (const n of ['a.jpg', 'b.jpg', 'c.jpg']) await put(n)
    await scan()
    const b = id('b.jpg')
    const c = id('c.jpg')
    await addToTrash({ ids: [id('a.jpg'), b, c] })
    // 从第二个文件起，回收站进程断了
    let broken = false
    const good = fakeBin()
    const bin: Recycler = { recycle: async (f, stamp) => (broken ? 'failed' : ((broken = true), good.recycle(f, stamp))), close: () => {} }
    assert.deepEqual(await deleteAll(bin), { jpg: 1, raw: 0, other: 0, deleted: 1, failed: 2, cancelled: false })
    assert.ok(!exists('a.jpg') && exists('b.jpg') && exists('c.jpg'))
    assert.deepEqual(inTrash(), [b, c])
    assert.equal(count('photos'), 2)
  })

  for (const issue of ['unconfirmed', 'failed', 'exception'] as const) {
    it(`文件离开原处但无法确认回收（${issue}），停止本张及余下全部照片`, async () => {
      for (const name of ['a.jpg', 'a.arw', 'b.jpg', 'c.jpg']) await put(name)
      await scan()
      const ids = ['a.jpg', 'b.jpg', 'c.jpg'].map(id)
      await addToTrash({ ids })
      const calls: string[] = []
      const { task } = startDelete(request(ids), () => ({
        async recycle(file) {
          calls.push(path.basename(file))
          fs.renameSync(file, path.join(binDir, 'unknown'))
          if (issue === 'exception') throw new Error('进程已退出')
          return issue
        },
        close() {},
      }))
      while (['queued', 'running'].includes(getTask(task.id)!.status)) await new Promise((r) => setTimeout(r, 5))
      const done = getTask(task.id)!
      assert.equal(done.status, 'failed')
      assert.match(done.error!, /删除已停止.*a\.jpg.*回收站.*后续文件未删除/)
      assert.deepEqual(calls, ['a.jpg'])
      assert.deepEqual(inTrash(), ids)
      const warning = trashState().items[0]
      assert.ok(warning.uncertain)
      assert.match(warning.error!, /先查看回收站，再重新扫描图库/)
      assert.match(done.error!, /已放入回收站 0 个文件/)
      assert.ok(exists('a.arw') && exists('b.jpg') && exists('c.jpg'))
      assert.equal(count('deleted_files'), 0)
      const retry = request([ids[0]])
      assert.throws(() => startDelete(retry, () => fakeBin()), /没有可删除/)
      assert.equal((await deleteAll(fakeBin(), 'both', ids.slice(0, 2))).jpg, 1)
      assert.equal((await deleteAll()).jpg, 1)
      assert.deepEqual(trashState().items, [warning])
      assert.ok(exists('a.arw'))
      await scan()
      assert.ok(trashState().items[0].uncertain)
      assert.throws(() => startDelete({ ...retry, rev: trashState().rev }, () => fakeBin()), /没有可删除/)
      assert.ok(exists('a.arw'))
      fs.renameSync(path.join(binDir, 'unknown'), at('a.jpg'))
      await scan()
      assert.equal(trashState().items[0].error, null)
      assert.ok(exists('a.arw'))
    })
  }

  it('第二个文件送入回收站时抛错，已成功的第一个文件照常结算', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    await addToTrash({ ids: [a] })
    const good = fakeBin()
    const result = await deleteAll({
      async recycle(file, stamp) {
        if (file.endsWith('.arw')) throw new Error('回收站暂时不可用')
        return good.recycle(file, stamp)
      },
      close() {},
    })
    assert.deepEqual(result, { jpg: 1, raw: 0, other: 0, deleted: 0, failed: 1, cancelled: false })
    assert.ok(!exists('a.jpg') && exists('a.arw'))
    assert.equal(id('a.arw'), a)
    assert.deepEqual(trashState().items, [{ id: a, kinds: ['raw'], files: 'both', remove: ['raw'], error: '放入 Windows 回收站失败' }])
  })

  it('同名的两个文件只删成一个：另一个还在，照片留在垃圾桶里', async () => {
    for (const n of ['a.jpg', 'a.arw', 'b.jpg', 'b.arw']) await put(n)
    await scan()
    const [a, b] = [id('a.jpg'), id('b.jpg')]
    await addToTrash({ ids: [a, b] })
    await deleteAll(fakeBin({ 'a.arw': 'in-use', 'b.jpg': 'in-use' }))
    assert.deepEqual([exists('a.jpg'), exists('a.arw'), exists('b.jpg'), exists('b.arw')], [false, true, true, false])
    assert.equal(id('a.arw'), a)
    assert.equal(id('b.jpg'), b)
    assert.deepEqual(trashState().items.map((i) => [i.id, i.error]), [[a, '文件正在被其他软件使用'], [b, '文件正在被其他软件使用']])
    await deleteAll()
    assert.equal(count('photos'), 0)
  })
})

describe('从回收站还原', () => {
  it('还原时多出同名 NEF，JPG 和原 DNG 分开入库，只能有一张接回旧编号和标记', async () => {
    await put('a.jpg')
    await put('a.dng')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll()
    fromBin('a.jpg')
    fromBin('a.dng')
    await put('a.nef')
    const result = await scan()
    assert.equal(result.errors, 0)
    assert.equal(count('photos'), 2)
    assert.equal(row('a.jpg').rawKey, key('a.nef'))
    assert.notEqual(id('a.jpg'), id('a.dng'))
    assertMarked(id('a.jpg') === a ? 'a.jpg' : 'a.dng', a)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM photos WHERE portfolioPick = 1').pluck().get(), 1)
  })

  it('30 天内：编号、手动成片标记、地名、相册记录都恢复', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    // 编号不等于路径算出来的（换过图库位置的照片）也要认得回来
    getDB().prepare("UPDATE photos SET id = 'moved-id'").run()
    mark('moved-id')
    await addToTrash({ ids: ['moved-id'] })
    await deleteAll()
    assert.equal(count('photos'), 0)
    age(KEEP_DAYS - 1)
    await scan()
    fromBin('a.jpg')
    fromBin('a.arw')
    await scan()
    assertMarked('a.jpg', 'moved-id')
    assert.equal(row('a.jpg').rawKey, key('a.arw'))
    assert.deepEqual([count('deleted_photos'), count('deleted_files')], [0, 0])
  })

  const lake = { lat: 30.25123456, lng: 120.15, name: '湖边', city: '湖城', country: '中国', groupId: null }
  async function deleteWithPlaces() {
    await put('a.jpg')
    await put('b.jpg', 170)
    await scan()
    const ids = [id('a.jpg'), id('b.jpg')]
    fillPlaces([{ photoIds: ids, place: lake }])
    const favorite = createFavorite({ lat: lake.lat, lng: lake.lng, name: '家', radius: 200 }).favorite!
    setPlaceName(ids[0], 'selection', '整组名', ids)
    setPlaceName(ids[0], 'selection', null, [ids[0]])
    assert.equal(row('a.jpg').placeNameMode, 'auto')
    assert.equal(row('b.jpg').placeNameMode, 'group')
    await addToTrash({ ids })
    await deleteAll()
    assert.equal(count('deleted_photos'), 2)
    deleteFavorite(favorite.id)
  }

  for (const days of [KEEP_DAYS - 1, KEEP_DAYS]) {
    it(`自带 GPS 的照片纠偏后第 ${days} 天还原`, async () => {
      await put('gps.jpg')
      await exiftool.write(at('gps.jpg'), { GPSLatitude: 31, GPSLongitude: 121, GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' }, ['-overwrite_original'])
      await scan()
      const ids = [id('gps.jpg')]
      fillPlaces([{ photoIds: ids, place: lake }])
      await addToTrash({ ids })
      await deleteAll()
      age(days)
      purgeDeletedPhotos()
      fromBin('gps.jpg')
      await scan()
      const p = row('gps.jpg')
      assert.deepEqual([p.latitude, p.longitude], [31, 121])
      assert.deepEqual([p.geoLat, p.geoLng, p.manualLat, p.manualLng], days < KEEP_DAYS
        ? [lake.lat, lake.lng, lake.lat, lake.lng] : [31, 121, null, null])
      if (days === KEEP_DAYS) assert.equal(p.gpsArea, null)
    })
  }

  it('第 29 天还原后重新扫描，接回手填地点和组名例外，按当前常用地点重新算显示名', async () => {
    await deleteWithPlaces()
    age(KEEP_DAYS - 1)
    fromBin('a.jpg')
    fromBin('b.jpg')
    await scan()
    await scan()
    const a = row('a.jpg'), b = row('b.jpg')
    assert.ok(a.placeGroupId)
    assert.equal(a.placeGroupId, b.placeGroupId)
    for (const p of [a, b]) {
      assert.deepEqual([p.manualLat, p.manualLng, p.manualName, p.manualCity, p.manualCountry],
        [lake.lat, lake.lng, lake.name, lake.city, lake.country])
      assert.equal(p.favoritePlaceId, null)
    }
    assert.deepEqual([a.placeNameMode, a.locationName], ['auto', lake.name])
    assert.deepEqual([b.placeNameMode, b.locationName], ['group', '整组名'])
    assert.equal(count('deleted_photos'), 0)
  })

  it('满 30 天清掉手填地点和组名例外，再扫到原文件不接回', async () => {
    await deleteWithPlaces()
    age(KEEP_DAYS)
    purgeDeletedPhotos()
    assert.equal(count('deleted_photos'), 0)
    assert.equal(count('deleted_files'), 0)
    fromBin('a.jpg')
    fromBin('b.jpg')
    await scan()
    for (const p of [row('a.jpg'), row('b.jpg')]) {
      for (const key of ['manualLat', 'manualLng', 'manualName', 'manualCity', 'manualCountry', 'placeNameMode', 'placeGroupId', 'locationName']) {
        assert.equal(p[key], null, key)
      }
    }
  })

  it('两个文件分两次删，只还原先删的 JPG 也认得回来', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll(fakeBin(), 'jpg')
    await addToTrash({ ids: [a] })
    await deleteAll()
    fromBin('a.jpg')
    await scan()
    assertMarked('a.jpg', a)
  })

  it('整组的手动地名：组随照片删空了，还原后写回新组', async () => {
    await put('a.jpg')
    await scan()
    const { assignPlaceGroups, resolvePhotos } = await import('../src/services/places')
    const a = id('a.jpg')
    const gps = () => getDB().prepare('UPDATE photos SET latitude = 30.25, longitude = 120.15 WHERE id = ?').run(a)
    gps()
    assignPlaceGroups()
    getDB().prepare("UPDATE place_groups SET overrideName = '断桥'").run()
    await addToTrash({ ids: [a] })
    await deleteAll()
    assert.equal(count('place_groups'), 0)
    fromBin('a.jpg')
    // 测试照片没有 GPS，入库时补上
    getDB().exec("CREATE TRIGGER gps AFTER INSERT ON photos BEGIN UPDATE photos SET latitude = 30.25, longitude = 120.15 WHERE id = NEW.id; END")
    try {
      await scan()
    } finally {
      getDB().exec('DROP TRIGGER gps')
    }
    resolvePhotos()
    assert.equal(getDB().prepare('SELECT overrideName FROM place_groups').pluck().get(), '断桥')
    assert.equal(row('a.jpg').locationName, '断桥')
  })

  it('分开删除的两个文件分别到期，不能因为后来删除 RAW 而延长 JPG 的保留期', async () => {
    await put('a.jpg')
    await put('a.arw')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll(fakeBin(), 'jpg')
    age(KEEP_DAYS)
    await addToTrash({ ids: [a] })
    await deleteAll()
    purgeDeletedPhotos()
    assert.deepEqual(getDB().prepare('SELECT path FROM deleted_files').pluck().all(), [key('a.arw')])
    fromBin('a.arw')
    await scan()
    assertMarked('a.arw', a)
  })

  it('超过 30 天：保留的信息自动清除，再还原当作新照片', async () => {
    for (const n of ['a.jpg', 'b.jpg']) await put(n)
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll()
    age(KEEP_DAYS + 1)
    assert.equal(purgeDeletedPhotos(), 1)
    for (const t of ['deleted_photos', 'deleted_files', 'album_photos', 'album_moves']) assert.equal(count(t), 0, t)
    assert.deepEqual(getDB().prepare('SELECT coverPhotoId FROM albums').pluck().all(), [null, null])
    fromBin('a.jpg')
    await scan()
    assert.deepEqual([row('a.jpg').portfolioPick, row('a.jpg').placeOverride], [null, null])
    assert.equal(count('photos'), 2)
  })

  it('超过 30 天、软件一直没开过：扫描时先清除，不会恢复', async () => {
    await put('a.jpg')
    await scan()
    mark(id('a.jpg'))
    await addToTrash({ ids: [id('a.jpg')] })
    await deleteAll()
    age(KEEP_DAYS + 1)
    fromBin('a.jpg')
    await scan()
    assert.deepEqual([row('a.jpg').portfolioPick, row('a.jpg').placeOverride, count('album_photos'), count('album_moves')], [null, null, 0, 0])
  })

  it('清除只针对软件删除的照片，不动移除图库后留着的相册记录', async () => {
    await put('a.jpg')
    await scan()
    mark(id('a.jpg'))
    getDB().prepare('DELETE FROM photos').run()
    purgeDeletedPhotos()
    assert.equal(count('album_photos'), 2)
  })

  it('原处放进来的是另一张照片：不接手原来那张的标记和相册', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    await deleteAll()
    fs.writeFileSync(at('a.jpg'), await twoTone(80, 40))
    await scan()
    assert.notEqual(id('a.jpg'), a)
    assert.deepEqual([row('a.jpg').portfolioPick, row('a.jpg').rating], [null, null])
  })

  it('文件已进回收站、记录还没删软件就关了：下次扫描照样保留', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    mark(a)
    await addToTrash({ ids: [a] })
    fs.renameSync(at('a.jpg'), path.join(binDir, 'a.jpg'))
    await scan()
    assert.deepEqual([count('photos'), inTrash().length], [0, 0])
    fromBin('a.jpg')
    await scan()
    assertMarked('a.jpg', a)
  })

  it('真的回收站：刚看过、刚扫描过的照片也能放进去', { skip: process.platform !== 'win32' || process.env.PHOTOMAP_TEST_REAL_BIN !== '1' }, async () => {
    await put('photomap-test-real.jpg')
    await put('photomap-test-real.arw')
    await scan()
    const a = id('photomap-test-real.jpg')
    await sharp(at('photomap-test-real.jpg')).toBuffer()
    await addToTrash({ ids: [a], files: 'jpg' })
    assert.deepEqual(await deleteAll(openRecycler()), { jpg: 1, raw: 0, other: 0, deleted: 1, failed: 0, cancelled: false })
    assert.ok(!exists('photomap-test-real.jpg') && exists('photomap-test-real.arw'))
    await addToTrash({ ids: [a] })
    assert.deepEqual(await deleteAll(openRecycler()), { jpg: 0, raw: 1, other: 0, deleted: 1, failed: 0, cancelled: false })
    assert.equal(exists('photomap-test-real.arw'), false)
  })
})

for (const action of ['垃圾桶删除', '移除图库']) {
  it(action + '完成时已经解除原片配对和连拍，并清掉空地点组', async () => {
    const { removeLibrary } = await import('../src/services/libraries')
    const { recomputeSequenceGroups } = await import('../src/services/sequenceGroups')
    const { settlePlaces } = await import('../src/services/places')
    const { matchingPending } = await import('../src/services/scanMatching')
    await put('a.jpg')
    await put('b.jpg')
    await scan()
    const db = getDB()
    const a = id('a.jpg')
    db.prepare("UPDATE photos SET burstUuid='burst',subSecTimeOriginal=CASE WHEN id=? THEN '1' ELSE '2' END").run(a)
    db.prepare("UPDATE photos SET latitude=1,longitude=2 WHERE id=?").run(a)
    db.prepare("UPDATE photos SET originalPhotoId=?,scanRoot=? WHERE id<>?").run(a, normalizeKey(path.join(home.dir, 'other')), a)
    recomputeSequenceGroups()
    settlePlaces()
    assert.ok(row('b.jpg').seqGroupId)
    assert.equal(count('place_groups'), 1)
    if (action === '垃圾桶删除') {
      await addToTrash({ ids: [a] })
      await deleteAll(fakeBin())
    } else {
      await removeLibrary(lib)
    }
    assert.equal(count('photos'), 1)
    assert.equal(count('place_groups'), 0)
    assert.equal(row('b.jpg').originalPhotoId, null)
    assert.equal(row('b.jpg').seqGroupId, null)
    assert.equal(matchingPending(), false)
  })
}

it('地点整理失败仍报告删除成功、通知页面，下一轮扫描补做', async () => {
  const { onAppEvent } = await import('../src/services/websocket')
  const { settlePlaces } = await import('../src/services/places')
  const { matchingPending } = await import('../src/services/scanMatching')
  await put('a.jpg')
  await scan()
  const db = getDB()
  db.exec("UPDATE photos SET latitude=1,longitude=2")
  settlePlaces()
  await addToTrash({ ids: [id('a.jpg')] })
  db.exec("CREATE TEMP TRIGGER reject_group BEFORE DELETE ON place_groups BEGIN SELECT RAISE(ABORT,'place failure'); END")
  const events: string[] = []
  const off = onAppEvent(e => events.push(e.type))
  try {
    assert.equal((await deleteAll(fakeBin())).deleted, 1)
    assert.equal(count('photos'), 0)
    for (const kind of ['trash-changed', 'photos-changed', 'albums-changed']) assert.ok(events.includes(kind))
    assert.equal(count('place_pending_groups'), 1)
    assert.equal(matchingPending(), false)
  } finally {
    off()
    db.exec('DROP TRIGGER reject_group')
  }
  await scan()
  assert.equal(count('place_groups'), 0)
  assert.equal(count('place_pending_groups'), 0)
})
