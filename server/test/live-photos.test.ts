import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { liveJpeg, liveMov } from './liveFixture'
import { rawBytes, twoTone } from './rawFixture'
import express from 'express'
import type { Recycler, RecycleOutcome } from '../src/services/recycleBin'

/** 实况照片的配对和删除。文件都在临时目录里现做，回收站是假的：成功就把文件挪进 bin */
const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const { applyRelocate } = await import('../src/services/libraryRelocate')
const { addToTrash, putBack, startDelete, trashState } = await import('../src/services/trash')
const { openRecycler } = await import('../src/services/recycleBin')
const { getTask } = await import('../src/services/tasks')
const { photosRouter } = await import('../src/routes/photos')
const { exiftool } = await import('exiftool-vendored')

const lib = path.join(home.dir, 'lib')
const binDir = path.join(home.dir, 'bin')
const at = (name: string) => path.join(lib, name)
const key = (name: string) => normalizeKey(at(name))
const T0 = new Date('2024-05-01T08:00:00.000Z')
const [A, B] = ['11111111-AAAA', '22222222-BBBB']

let raw: Buffer
/** .heic 的内容其实是 JPG，软件按文件名和真实内容分别判断，够这里用 */
async function put(name: string, id: string | null = A, extra = 0) {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true })
  fs.writeFileSync(at(name), /\.mov$/i.test(name) ? liveMov(id, extra) : /\.arw$/i.test(name) ? raw : await liveJpeg(id, 100 + extra))
  fs.utimesSync(at(name), T0, T0)
}
const scan = (dir = lib) => scanOnce(dir, undefined, 2)
const row = (name: string) => getDB().prepare('SELECT * FROM photos WHERE storageKey = ?').get(key(name)) as any
const id = (name: string) => row(name).id as string
const video = (name: string) => row(name).livePhotoVideoKey as string | null
const files = () => (fs.readdirSync(lib, { recursive: true }) as string[]).filter((f) => fs.statSync(at(f)).isFile()).map((f) => f.replace(/\\/g, '/')).sort()
const binned = () => fs.readdirSync(binDir).sort()
const count = () => getDB().prepare('SELECT COUNT(*) FROM photos').pluck().get()

function fakeBin(fail: Record<string, RecycleOutcome> = {}, onFile?: (name: string) => void, inspect: Record<string, RecycleOutcome> = {}): Recycler {
  return {
    inspect: async (file) => inspect[path.basename(file)] ?? null,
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
async function runDelete(bin: Recycler = fakeBin()) {
  const { rev, items } = trashState()
  const counts = { jpg: 0, heic: 0, raw: 0, other: 0, mov: 0 }
  for (const i of items) for (const k of i.remove) counts[k]++
  const { task } = startDelete({ rev, ids: items.map((i) => i.id), counts }, () => bin)
  while (['queued', 'running'].includes(getTask(task.id)!.status)) await new Promise((r) => setTimeout(r, 5))
  return { ...getTask(task.id)!, counts }
}
const errors = () => trashState().items.map((i) => i.error)
/** 让别的程序占着这个文件，读不了内容，仍能看到大小和修改时间。返回放开它的函数 */
async function lock(name: string): Promise<() => Promise<unknown>> {
  if (process.platform !== 'win32') {
    fs.chmodSync(at(name), 0)
    return async () => fs.chmodSync(at(name), 0o644)
  }
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$f = [IO.File]::Open($env:LOCK_FILE, 'Open', 'Read', 'None'); [Console]::Out.WriteLine('ready'); [void][Console]::In.ReadLine(); $f.Close()"],
    { env: { ...process.env, LOCK_FILE: at(name) }, stdio: ['pipe', 'pipe', 'inherit'] })
  assert.match(String((await once(child.stdout, 'data'))[0]), /ready/)
  return () => {
    const closed = once(child, 'exit')
    child.stdin.end('\n')
    return closed
  }
}

before(async () => {
  prepareDB()
  raw = rawBytes({ embedded: await twoTone(300, 200) })
})
beforeEach(() => {
  getDB().exec('DELETE FROM trash; DELETE FROM deleted_photos; DELETE FROM deleted_files; DELETE FROM photos; DELETE FROM settings')
  for (const d of [lib, binDir]) {
    fs.rmSync(d, { recursive: true, force: true })
    fs.mkdirSync(d, { recursive: true })
  }
})
after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('配对', () => {
  it('同名而且编号一样才配对；编号不同、有一边没有编号的不配对，MOV 不单独入库', async () => {
    await put('a.heic'); await put('A.MOV')
    await put('b.jpg'); await put('b.mov', B)
    await put('c.jpg', null); await put('c.mov')
    await put('d.jpg'); await put('d.mov', null)
    await put('e.jpg'); await put('other/e.mov')
    const r = await scan()
    assert.equal(count(), 5)
    assert.equal(r.errors, 0)
    assert.deepEqual([video('a.heic'), row('a.heic').isLivePhoto], [key('A.MOV'), 1])
    for (const n of ['b.jpg', 'c.jpg', 'd.jpg', 'e.jpg']) assert.deepEqual([video(n), row(n).isLivePhoto], [null, 0], n)
  })

  it('后来才放进来的 MOV 下次扫描配上；换成别的或没了就取消，照片不变', async () => {
    await put('a.jpg')
    await scan()
    const a = id('a.jpg')
    assert.equal(video('a.jpg'), null)
    await put('a.mov')
    assert.equal((await scan()).updated, 0)
    assert.equal(video('a.jpg'), key('a.mov'))
    await put('a.mov', B, 5)
    await scan()
    assert.equal(video('a.jpg'), null)
    await put('a.mov', A, 9)
    await scan()
    assert.equal(video('a.jpg'), key('a.mov'))
    fs.unlinkSync(at('a.mov'))
    await scan()
    assert.deepEqual([video('a.jpg'), row('a.jpg').isLivePhoto, id('a.jpg')], [null, 0, a])
  })

  it('只在有同名 MOV 时读编号，文件没变就不再读', async (t) => {
    await put('a.jpg'); await put('a.mov')
    await put('b.jpg'); await put('b.mov', B)
    await put('c.jpg')
    await scan()
    const read = t.mock.method(exiftool, 'readRaw')
    await scan()
    assert.equal(read.mock.callCount(), 0)
    assert.equal(video('a.jpg'), key('a.mov'))
    await put('c.mov')
    await scan()
    assert.deepEqual(read.mock.calls.map((c) => path.basename(c.arguments[0] as string)).sort(), ['c.jpg', 'c.mov'])
  })

  it('同名的 HEIC 和 JPG 编号一样时，视频只归 HEIC；配了 RAW 的 JPG 照样有视频', async () => {
    await put('a.heic'); await put('a.jpg', A, 9); await put('a.mov')
    await put('b.jpg'); await put('b.arw'); await put('b.mov')
    await scan()
    assert.deepEqual([video('a.heic'), video('a.jpg')], [key('a.mov'), null])
    assert.deepEqual([row('b.jpg').rawKey, video('b.jpg')], [key('b.arw'), key('b.mov')])
  })

  it('文件夹搬走、一起改名、图库换位置，配对都还在；在垃圾桶里搬走的也能删', async () => {
    await put('x/a.jpg'); await put('x/a.mov')
    await scan()
    const a = id('x/a.jpg')
    await addToTrash({ ids: [a] })
    fs.renameSync(at('x'), at('y'))
    await scan()
    assert.deepEqual([id('y/a.jpg'), video('y/a.jpg')], [a, key('y/a.mov')])
    fs.renameSync(at('y/a.jpg'), at('y/n.jpg'))
    fs.renameSync(at('y/a.mov'), at('y/n.mov'))
    await scan()
    assert.equal(video('y/n.jpg'), key('y/n.mov'))
    await addToTrash({ ids: [id('y/n.jpg')] })
    fs.renameSync(at('y'), at('z'))
    await scan()
    const next = path.join(home.dir, 'relocated')
    fs.renameSync(lib, next)
    try {
      await applyRelocate(lib, next)
      assert.equal(getDB().prepare('SELECT livePhotoVideoKey FROM photos').pluck().get(), normalizeKey(path.join(next, 'z/n.mov')))
      const done = await runDelete()
      assert.equal(done.status, 'done')
      assert.deepEqual(binned(), ['n.jpg', 'n.mov'])
    } finally {
      fs.rmSync(next, { recursive: true, force: true })
    }
  })

  it('只搬走照片、视频留在原处：取消配对，两个文件都不会被删', async () => {
    await put('x/a.jpg'); await put('x/a.mov')
    await scan()
    await addToTrash({ ids: [id('x/a.jpg')] })
    fs.mkdirSync(at('y'))
    fs.renameSync(at('x/a.jpg'), at('y/a.jpg'))
    await scan()
    assert.equal(video('y/a.jpg'), null)
    await runDelete()
    assert.deepEqual(errors(), ['文件配对有变化，请先恢复照片，再放进垃圾桶'])
    assert.deepEqual(files(), ['x/a.mov', 'y/a.jpg'])
  })
})

describe('删除', () => {
  it('整张删除和只删 JPG 时视频一起走，只删 RAW 时留下；没配对的 MOV 不动', async () => {
    for (const n of ['a', 'b', 'c']) { await put(n + '.jpg'); await put(n + '.arw'); await put(n + '.mov') }
    await put('d.jpg'); await put('d.mov', B)
    await scan()
    await addToTrash({ ids: [id('a.jpg'), id('d.jpg')], files: 'both' })
    await addToTrash({ ids: [id('b.jpg')], files: 'jpg' })
    await addToTrash({ ids: [id('c.jpg')], files: 'raw' })
    const b = id('b.jpg')
    const done = await runDelete()
    assert.deepEqual(done.counts, { jpg: 3, heic: 0, raw: 2, other: 0, mov: 2 })
    assert.deepEqual(done.result, { ...done.counts, deleted: 4, failed: 0, cancelled: false })
    assert.deepEqual(files(), ['b.arw', 'c.jpg', 'c.mov', 'd.mov'])
    assert.deepEqual([row('b.arw').id, video('b.arw'), row('b.arw').isLivePhoto], [b, null, 0])
    assert.equal(video('c.jpg'), key('c.mov'))
  })

  it('只有 HEIC 加 MOV 的算一种文件：只删一种时跳过，放进去就是整张删除', async () => {
    await put('a.heic'); await put('a.mov')
    await scan()
    const a = id('a.heic')
    for (const one of ['raw', 'jpg'] as const) assert.deepEqual((await addToTrash({ ids: [a], files: one })).skipped, [a])
    await addToTrash({ ids: [a], files: 'both' })
    assert.deepEqual(trashState().items, [{ id: a, kinds: ['heic', 'mov'], files: 'both', remove: ['heic', 'mov'], error: null }])
    // 恢复再撤销，视频还算在里面
    await addToTrash(putBack({ ids: [a] }).undo)
    const { rev } = trashState()
    // 旧网页的确认框没有数视频，不删
    assert.throws(() => startDelete({ rev, ids: [a], counts: { jpg: 0, heic: 1, raw: 0, other: 0 } }, () => fakeBin()), /不一致/)
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), binned(), count()], [[], ['a.heic', 'a.mov'], 0])
  })

  it('视频没了、换过、或已经不是这张照片的，照片和视频都不删，写明原因', async () => {
    for (const n of ['a', 'b', 'c', 'd']) { await put(n + '.jpg'); await put(n + '.mov') }
    await put('e.jpg')
    await scan()
    // 放进垃圾桶之前就换了、还没重新扫描的，也要认出来
    await put('d.mov', B, 7)
    await addToTrash({ ids: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'].map(id) })
    fs.unlinkSync(at('a.mov'))
    await put('b.mov', A, 3)
    // 大小和修改时间都一样，只有编号不同
    await put('c.mov', A.replace('1', '3'))
    // 扫描以后才放进来的视频，不能留在文件夹里不说
    await put('e.mov')
    const before = files()
    assert.deepEqual((await runDelete()).result, { jpg: 0, heic: 0, raw: 0, other: 0, mov: 0, deleted: 0, failed: 5, cancelled: false })
    const changed = '实况视频有变化，请恢复照片并重新扫描'
    assert.deepEqual(errors(), ['找不到实况视频', changed, changed, changed, '旁边有这张照片的实况视频，请恢复照片并重新扫描'])
    assert.deepEqual([files(), binned()], [before, []])
  })

  it('放进垃圾桶后来了编号相同的 HEIC：视频该归它，JPG 不删；重新扫描后各删各的', async () => {
    const setup = async () => {
      await put('a.jpg', A, 9); await put('a.mov')
      await scan()
      await addToTrash({ ids: [id('a.jpg')] })
      await put('a.heic')
    }
    await setup()
    await runDelete()
    assert.deepEqual(errors(), ['实况视频属于另一张同名照片，请恢复照片并重新扫描'])
    assert.deepEqual([files(), binned()], [['a.heic', 'a.jpg', 'a.mov'], []])
    // 扫描后视频归 HEIC，JPG 是普通照片，只删它自己
    putBack({ ids: [id('a.jpg')] })
    await scan()
    assert.deepEqual([video('a.heic'), video('a.jpg')], [key('a.mov'), null])
    await addToTrash({ ids: [id('a.jpg')] })
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), binned(), video('a.heic')], [['a.heic', 'a.mov'], ['a.jpg'], key('a.mov')])
    // 换成删 HEIC：视频跟着走，JPG 留下
    await put('a.jpg', A, 9)
    await scan()
    await addToTrash({ ids: [id('a.heic')] })
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), errors()], [['a.jpg'], []])
  })

  it('同名的 HEIC 编号不同时，不影响删 JPG 和它的视频', async () => {
    await put('a.jpg'); await put('a.mov')
    await scan()
    await addToTrash({ ids: [id('a.jpg')] })
    await put('a.heic', B)
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), errors()], [['a.heic'], []])
  })

  it('编号读不到不等于不是一对：照片和视频都不删，放开以后可以再删', async () => {
    // a、b、c 已配对，读不了的分别是视频、照片自己、后来的同名 HEIC；d、e 没配对，读不了的是视频、照片
    for (const n of ['a', 'b', 'c']) { await put(n + '.jpg'); await put(n + '.mov') }
    await put('d.jpg'); await put('e.jpg')
    await scan()
    await addToTrash({ ids: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'].map(id) })
    await put('c.heic', B); await put('d.mov', B); await put('e.mov', B)
    const before = files()
    const locks = await Promise.all(['a.mov', 'b.jpg', 'c.heic', 'd.mov', 'e.jpg'].map(lock))
    try {
      await runDelete()
    } finally {
      await Promise.all(locks.map((free) => free()))
    }
    assert.deepEqual(errors(), ['无法读取同名的视频', '无法读取这张照片', '无法读取另一张同名照片', '无法读取同名的视频', '无法读取这张照片'])
    assert.deepEqual([files(), binned()], [before, []])
    // 都能读了：配对的视频跟着走，编号不同的留下
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), errors()], [['c.heic', 'd.mov', 'e.mov'], []])
  })

  it('前面的 HEIC 坏了没入库、编号仍相同：视频归它，JPG 单独删掉', async () => {
    await put('a.jpg', A, 9); await put('a.mov'); await put('a.heic')
    // 编号在文件开头，截掉后面的画面后还读得出来
    fs.truncateSync(at('a.heic'), fs.readFileSync(at('a.heic')).indexOf(Buffer.from(A)) + A.length + 100)
    await scan()
    assert.deepEqual([row('a.heic'), video('a.jpg')], [undefined, null])
    await addToTrash({ ids: [id('a.jpg')] })
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), binned(), errors()], [['a.heic', 'a.mov'], ['a.jpg'], []])
  })

  it('旁边有漏掉的视频、前面的 HEIC 读不到或只在云端：JPG 不删，原因指向 HEIC', async () => {
    for (const n of ['a', 'b', 'c']) await put(n + '.jpg')
    await scan()
    await addToTrash({ ids: ['a.jpg', 'b.jpg', 'c.jpg'].map(id) })
    for (const n of ['a', 'b', 'c']) { await put(n + '.heic', B); await put(n + '.mov') }
    const before = files()
    const free = await lock('a.heic')
    try {
      await runDelete(fakeBin({}, undefined, { 'b.heic': 'cloud-only' }))
    } finally {
      await free()
    }
    // c 的 HEIC 读得到、编号不同：视频是 JPG 漏掉的
    assert.deepEqual(errors(), ['无法读取另一张同名照片', '文件只在云端，请先下载到本机', '旁边有这张照片的实况视频，请恢复照片并重新扫描'])
    assert.deepEqual([files(), binned()], [before, []])
  })

  it('照片里没有编号：旁边的 MOV 读不到或只在云端，照片照常删，MOV 留下', async () => {
    await put('a.jpg', null); await put('b.jpg', null)
    await scan()
    await addToTrash({ ids: [id('a.jpg'), id('b.jpg')] })
    await put('a.mov'); await put('b.mov')
    const free = await lock('a.mov')
    try {
      assert.equal((await runDelete(fakeBin({}, undefined, { 'b.mov': 'cloud-only' }))).status, 'done')
    } finally {
      await free()
    }
    assert.deepEqual([files(), binned(), errors()], [['a.mov', 'b.mov'], ['a.jpg', 'b.jpg'], []])
  })

  it('旁边的视频或同名照片只在云端：不打开它，照片不删', async (t) => {
    await put('a.jpg')
    await put('b.jpg'); await put('b.mov')
    await scan()
    await addToTrash({ ids: [id('a.jpg'), id('b.jpg')] })
    await put('a.mov'); await put('b.heic')
    const before = files()
    const read = t.mock.method(exiftool, 'readRaw')
    await runDelete(fakeBin({}, undefined, { 'a.mov': 'cloud-only', 'b.heic': 'cloud-only' }))
    assert.deepEqual(errors(), ['文件只在云端，请先下载到本机', '文件只在云端，请先下载到本机'])
    const opened = read.mock.calls.map((c) => path.basename(c.arguments[0] as string))
    assert.deepEqual(opened.filter((n) => n === 'a.mov' || n === 'b.heic'), [])
    assert.deepEqual([files(), binned()], [before, []])
  })

  it('照片有变化时，视频也不先进回收站', async () => {
    await put('a.jpg'); await put('a.mov')
    await scan()
    await addToTrash({ ids: [id('a.jpg')] })
    fs.appendFileSync(at('a.jpg'), 'changed')
    await runDelete()
    assert.deepEqual(errors(), ['文件有变化，请恢复照片并重新扫描'])
    assert.deepEqual(binned(), [])
  })

  it('视频放不进回收站，照片不动；照片放不进时写明原因，可以再删', async () => {
    for (const n of ['a', 'b']) { await put(n + '.jpg'); await put(n + '.arw'); await put(n + '.mov') }
    await scan()
    const [a, b] = [id('a.jpg'), id('b.jpg')]
    await addToTrash({ ids: [a, b], files: 'jpg' })
    const done = await runDelete(fakeBin({ 'a.mov': 'in-use', 'b.jpg': 'in-use' }))
    assert.deepEqual([(done.result as any).jpg, (done.result as any).mov, (done.result as any).failed], [0, 1, 2])
    assert.deepEqual(files(), ['a.arw', 'a.jpg', 'a.mov', 'b.arw', 'b.jpg'])
    assert.deepEqual([id('a.jpg'), video('a.jpg')], [a, key('a.mov')])
    // b 的视频已经在回收站里，照片还是 JPG，不再标着实况
    assert.deepEqual([id('b.jpg'), video('b.jpg'), row('b.jpg').rawKey], [b, null, key('b.arw')])
    assert.deepEqual(errors(), ['文件正在被其他软件使用', '文件正在被其他软件使用'])
    assert.equal((await runDelete()).status, 'done')
    assert.deepEqual([files(), trashState().items.length], [['a.arw', 'b.arw'], 0])
  })

  it('视频离开原处但无法确认回收：立即停止，照片还在', async () => {
    await put('a.jpg'); await put('a.mov')
    await scan()
    await addToTrash({ ids: [id('a.jpg')] })
    const done = await runDelete({ recycle: async (file) => { fs.renameSync(file, path.join(binDir, 'unknown')); return 'unconfirmed' }, close() {} })
    assert.equal(done.status, 'failed')
    assert.match(done.error!, /a\.mov/)
    assert.deepEqual(files(), ['a.jpg'])
    assert.ok(trashState().items[0].uncertain)
    fs.renameSync(path.join(binDir, 'unknown'), at('a.mov'))
    await scan()
    assert.deepEqual([trashState().items[0].error, video('a.jpg')], [null, key('a.mov')])
  })

  it('从回收站还原两个文件再扫描：认回原来的照片，重新配上', async () => {
    await put('a.jpg'); await put('a.mov')
    await scan()
    const a = id('a.jpg')
    getDB().prepare('UPDATE photos SET portfolioPick = 1').run()
    await addToTrash({ ids: [a] })
    await runDelete()
    assert.equal(count(), 0)
    for (const n of ['a.jpg', 'a.mov']) fs.renameSync(path.join(binDir, n), at(n))
    await scan()
    assert.deepEqual([id('a.jpg'), row('a.jpg').portfolioPick, video('a.jpg')], [a, 1, key('a.mov')])
  })

  it('真的回收站：照片和视频一起放进去', { skip: process.platform !== 'win32' || process.env.PHOTOMAP_TEST_REAL_BIN !== '1' }, async () => {
    await put('photomap-test-live.jpg'); await put('photomap-test-live.mov')
    await scan()
    await addToTrash({ ids: [id('photomap-test-live.jpg')] })
    const done = await runDelete(openRecycler())
    assert.equal(done.status, 'done', done.error)
    assert.deepEqual([(done.result as any).mov, (done.result as any).jpg, files()], [1, 1, []])
  })
})

describe('取视频', () => {
  const server = http.createServer(express().use('/api/photos', photosRouter))
  let base = ''
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/photos`
  })
  after(() => { server.closeAllConnections(); server.close() })
  const get = (photoId: string, range?: string) => fetch(`${base}/${encodeURIComponent(photoId)}/live`, { headers: range ? { Range: range } : {} })

  it('配对的视频能整段读，也能分段读，不让浏览器缓存', async () => {
    await put('.hidden/a # 100%.heic'); await put('.hidden/a # 100%.MOV')
    await scan()
    const bytes = fs.readFileSync(at('.hidden/a # 100%.MOV'))
    const photo = id('.hidden/a # 100%.heic')
    const all = await get(photo)
    assert.deepEqual([all.status, all.headers.get('content-type'), all.headers.get('cache-control')], [200, 'video/quicktime', 'no-store'])
    assert.deepEqual(Buffer.from(await all.arrayBuffer()), bytes)
    const part = await get(photo, 'bytes=10-19')
    assert.deepEqual([part.status, part.headers.get('content-range')], [206, `bytes 10-19/${bytes.length}`])
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(10, 20))
    assert.equal((await get(photo, `bytes=${bytes.length + 5}-`)).status, 416)
  })

  it('没有配对的照片、不存在的照片、把路径当编号，都取不到文件', async () => {
    await put('a.jpg'); await put('a.mov', B)
    await scan()
    const res = await get(id('a.jpg'))
    assert.deepEqual([res.status, await res.json()], [404, { error: '这张照片没有实况视频' }])
    for (const x of ['nope', key('a.mov'), '../a.mov']) {
      const r = await get(x)
      assert.deepEqual([r.status, await r.json()], [404, { error: '照片不存在' }], x)
    }
  })

  it('视频不见了：写明找不到', async () => {
    await put('a.jpg'); await put('a.mov')
    await scan()
    fs.unlinkSync(at('a.mov'))
    const res = await get(id('a.jpg'), 'bytes=0-0')
    assert.deepEqual([res.status, await res.json()], [404, { error: '找不到实况视频' }])
  })
})
