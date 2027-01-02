import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

// Windows 上 sharp 的文件缓存会占着刚读过的文件，后面测试里改写它会失败
sharp.cache(false)

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库和预览目录才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const sp = await import('../src/services/screenPreview')
const { getPreviewStatus, runPreviewBackfill } = await import('../src/services/previewBackfill')
const { listLibraryMaintSummary, removeLibrary } = await import('../src/services/libraries')
const { setPreviewMode, setPreviewModesBatch } = await import('../src/services/librarySettings')
const storage = await import('../src/services/libraryStorage')
const { scanOnce } = await import('../src/services/scan')
const { PATHS } = await import('../src/config')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

const photosDir = path.join(home.dir, 'photos')
fs.mkdirSync(photosDir, { recursive: true })

// 12.6MP（> 12.5MP 的阈值）的纯色 JPEG；带渐变，避免压得太小看不出差别
async function bigJpeg(file: string, width = 4200, height = 3000, orientation?: number) {
  let img = sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: 160 } } }).jpeg({ quality: 70 })
  if (orientation) img = img.withMetadata({ orientation })
  fs.writeFileSync(file, await img.toBuffer())
}

type Seed = { id: string; file: string; width: number; height: number; mime?: string; scanRoot?: string }
function seed(p: Seed) {
  db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    p.id, p.file.replace(/\\/g, '/'), p.width, p.height, p.mime ?? 'image/jpeg', p.scanRoot ?? null, '2025-01-01T12:00:00.000',
  )
}
const rowOf = (id: string) => db.prepare('SELECT previewKey, previewUrl, previewSize FROM photos WHERE id = ?').get(id) as { previewKey: string | null; previewUrl: string | null; previewSize: number | null }
const previewFiles = () => (fs.existsSync(PATHS.SCREEN_PREVIEWS_BASE_PATH) ? fs.readdirSync(PATHS.SCREEN_PREVIEWS_BASE_PATH) : [])

beforeEach(() => {
  // 默认是按需；本文件的用例从「这些图库常驻」出发
  setPreviewModesBatch([null, '/lib/a', '/lib/b', '/lib/s', path.join(home.dir, 'scan-lib')], 'eager')
  db.exec('DELETE FROM photos')
  fs.rmSync(PATHS.SCREEN_PREVIEWS_BASE_PATH, { recursive: true, force: true })
})
after(async () => {
  await exiftool.end()
  await home.cleanup()
})

it('清理途中同名预览重新生成时保留新文件和记录', async () => {
  const rows = Array.from({ length: 129 }, (_, i) => ({ id: String(i), previewKey: i + '.webp' }))
  const last = rows.at(-1)!
  seed({ id: last.id, file: '/photos/test.jpg', width: 4200, height: 3000 })
  const save = db.prepare('UPDATE photos SET previewKey=?, previewUrl=? WHERE id=?')
  save.run(last.previewKey, '/old', last.id)
  await sp.writeScreenPreview(last.previewKey, Buffer.from('old'))
  const clearing = sp.clearPreviews(rows)
  const writing = sp.writeScreenPreview(last.previewKey, Buffer.from('new'))
  save.run(last.previewKey, '/new', last.id)
  await Promise.all([writing, clearing])
  assert.equal(rowOf(last.id).previewUrl, '/new')
  assert.equal(fs.readFileSync(sp.screenPreviewPath(last.previewKey), 'utf8'), 'new')
})

describe('生成判定', () => {
  const plan = (width: number | null, height: number | null, mimeType: string | null = 'image/jpeg') => sp.planScreenPreview({ width, height, mimeType })

  it('像素不超过阈值的不生成：12MP 手机照、截图、小图', () => {
    assert.equal(plan(4032, 3024), null) // iPhone 12MP = 12.19MP
    assert.equal(plan(4000, 3000), null)
    assert.equal(plan(3840, 2160, 'image/png'), null) // 4K 截图
    assert.equal(plan(1920, 1080), null)
  })

  it('像素超过阈值的生成：普通照片 2880，宽幅 3840', () => {
    assert.deepEqual(plan(6000, 4000), { edge: 2880 })
    assert.deepEqual(plan(9984, 6656), { edge: 2880 })
    assert.deepEqual(plan(6656, 9984), { edge: 2880 }) // 竖图
    assert.deepEqual(plan(22807, 4745), { edge: 3840 }) // 全景
    assert.deepEqual(plan(4745, 22807), { edge: 3840 }) // 竖向全景
  })

  it('宽高比恰好 2:1 不算宽幅，超过才算', () => {
    assert.deepEqual(plan(8000, 4000), { edge: 2880 })
    assert.deepEqual(plan(8000, 3900), { edge: 3840 })
  })

  it('PNG / WebP 也按像素判断；HEIC、GIF、未知类型和缺尺寸的不生成', () => {
    assert.deepEqual(plan(6000, 4000, 'image/png'), { edge: 2880 })
    assert.deepEqual(plan(6000, 4000, 'image/webp'), { edge: 2880 })
    assert.equal(plan(6000, 4000, 'image/heic'), null) // HEIC 有自己的预览
    assert.equal(plan(6000, 4000, 'image/gif'), null)
    assert.equal(plan(6000, 4000, null), null)
    assert.equal(plan(null, 4000), null)
    assert.equal(plan(0, 0), null)
  })

  it('批量预览地址与逐张相同，照片翻倍只读一次设置', async t => {
    const { briefRows } = await import('../src/services/photoQuery')
    const reads = t.mock.method(db, 'prepare')
    for (const n of [32, 64]) {
      const rows = Array.from({ length: n }, (_, i) => ({ id: String(i), width: 6000, height: 4000, mimeType: 'image/jpeg', scanRoot: null }))
      const expected = rows.map(row => sp.photoPreviewUrl(row))
      reads.mock.resetCalls()
      assert.deepEqual(briefRows(rows as unknown as Parameters<typeof briefRows>[0]).map(row => row.previewUrl), expected)
      assert.equal(reads.mock.callCount(), 1)
    }
  })

  it('SQL 条件与 JS 判定一致', () => {
    const cases: [number, number, string][] = [
      [4032, 3024, 'image/jpeg'], [6000, 4000, 'image/jpeg'], [22807, 4745, 'image/jpeg'], [3840, 2160, 'image/png'],
      [6000, 4000, 'image/png'], [6000, 4000, 'image/heic'], [6000, 4000, 'image/gif'], [8000, 4000, 'image/jpeg'],
    ]
    cases.forEach(([w, h, m], i) => seed({ id: `c${i}`, file: `/x/${i}.jpg`, width: w, height: h, mime: m }))
    db.prepare("INSERT INTO photos (id, storageKey) VALUES ('nodim', '/x/nodim.jpg')").run()
    const sqlIds = (db.prepare(`SELECT p.id FROM photos p WHERE ${sp.previewEligibleSql('p')}`).all() as { id: string }[]).map((r) => r.id).sort()
    const jsIds = cases.map(([w, h, m], i) => [`c${i}`, sp.planScreenPreview({ width: w, height: h, mimeType: m })] as const).filter(([, p]) => p).map(([id]) => id).sort()
    assert.deepEqual(sqlIds, jsIds)
    // 列表里的 previewUrl：需要但没生成的指向现场生成地址，不需要的为空
    const urls = Object.fromEntries((db.prepare('SELECT * FROM photos').all() as Parameters<typeof sp.photoPreviewUrl>[0][]).map((r) => [r.id, sp.photoPreviewUrl(r)]))
    assert.equal(urls.c0, null)
    assert.equal(urls.c1, '/api/photos/c1/screen')
    assert.equal(urls.nodim, null)
  })
})

describe('生成尺寸与方向', () => {
  it('普通照片长边 2880，宽幅 3840，JPEG', async () => {
    const f = path.join(photosDir, 'a.jpg')
    await bigJpeg(f, 6000, 4200)
    const normal = await sp.generateScreenPreview(f, 2880)
    const m = await sharp(normal.buffer).metadata()
    assert.equal(m.format, 'jpeg')
    assert.equal(m.width, 2880)
    assert.equal(m.height, 2016)

    await bigJpeg(f, 8000, 2000)
    const wide = await sp.generateScreenPreview(f, 3840)
    const wm = await sharp(wide.buffer).metadata()
    assert.equal(wm.width, 3840)
    assert.equal(wm.height, 960)
    assert.match(wide.version, /^[0-9a-f]{10}$/)
  })

  it('不放大原图', async () => {
    const f = path.join(photosDir, 'small.jpg')
    await bigJpeg(f, 2000, 1000)
    const m = await sharp((await sp.generateScreenPreview(f, 2880)).buffer).metadata()
    assert.equal(m.width, 2000)
    assert.equal(m.height, 1000)
  })

  it('按 EXIF 方向转正：像素 4200×3000、方向 6 的照片，预览是竖的', async () => {
    const f = path.join(photosDir, 'rot.jpg')
    await bigJpeg(f, 4200, 3000, 6)
    const m = await sharp((await sp.generateScreenPreview(f, 2880)).buffer).metadata()
    assert.equal(m.height, 2880)
    assert.equal(m.width, 2057)
    assert.ok(!m.orientation || m.orientation === 1)
  })
})

describe('现场生成', () => {
  it('第一次生成并存下，之后直接复用；文件丢了重新生成', async () => {
    const f = path.join(photosDir, 'one.jpg')
    await bigJpeg(f)
    seed({ id: 'one', file: f, width: 4200, height: 3000 })

    const r1 = await sp.ensureScreenPreview('one')
    assert.equal(r1.status, 'generated')
    const row = rowOf('one')
    assert.ok(row.previewKey && row.previewUrl && row.previewSize)
    assert.match(row.previewUrl!, /^\/screen\/.+\.jpg\?v=[0-9a-f]{10}$/)
    const file = sp.screenPreviewPath(row.previewKey!)
    assert.equal(fs.statSync(file).size, row.previewSize)
    const mtime = fs.statSync(file).mtimeMs

    const r2 = await sp.ensureScreenPreview('one')
    assert.equal(r2.status, 'exists')
    assert.equal(fs.statSync(file).mtimeMs, mtime)

    fs.rmSync(file)
    const r3 = await sp.ensureScreenPreview('one')
    assert.equal(r3.status, 'generated')
    assert.ok(fs.existsSync(file))
  })

  it('同一张同时被要求多次只生成一次', async () => {
    const f = path.join(photosDir, 'dup.jpg')
    await bigJpeg(f)
    seed({ id: 'dup', file: f, width: 4200, height: 3000 })
    const rs = await Promise.all([sp.ensureScreenPreview('dup'), sp.ensureScreenPreview('dup'), sp.ensureScreenPreview('dup')])
    // 同一个 Promise：三个调用拿到的是同一份结果，只生成了一次
    assert.equal(rs[0].status, 'generated')
    assert.equal(rs[1], rs[0])
    assert.equal(rs[2], rs[0])
    assert.equal(previewFiles().length, 1)
  })

  it('排队中的请求已经没人要（请求断开）就不再生成；其余照常', async () => {
    const ids: string[] = []
    for (let i = 0; i < 7; i++) {
      const f = path.join(photosDir, `q${i}.jpg`)
      await bigJpeg(f)
      seed({ id: `q${i}`, file: f, width: 4200, height: 3000 })
      ids.push(`q${i}`)
    }
    const ctrl = new AbortController()
    // 同时最多 4 张在生成：q4–q6 要排队，其中 q5、q6 的要求者在排队时放弃了
    const rs = ids.map((id, i) => sp.ensureScreenPreview(id, { priority: 'high', signal: i >= 5 ? ctrl.signal : undefined }))
    ctrl.abort()
    const out = await Promise.all(rs)
    assert.deepEqual(out.map((r) => r.status), ['generated', 'generated', 'generated', 'generated', 'generated', 'cancelled', 'cancelled'])
    assert.equal(previewFiles().length, 5)
    // 放弃了的不留记录，之后再要求照常生成
    assert.equal(rowOf('q6').previewKey, null)
    assert.equal((await sp.ensureScreenPreview('q6', { priority: 'high' })).status, 'generated')
  })

  it('不需要预览的照片：not-needed，不产生文件', async () => {
    const f = path.join(photosDir, 'small2.jpg')
    await bigJpeg(f, 3000, 2000)
    seed({ id: 'small', file: f, width: 3000, height: 2000 })
    assert.equal((await sp.ensureScreenPreview('small')).status, 'not-needed')
    assert.equal((await sp.ensureScreenPreview('nope')).status, 'missing')
    assert.equal(previewFiles().length, 0)
    assert.equal(rowOf('small').previewUrl, null)
  })

  it('原图读不了：返回 error，不写记录，也不抛出', async () => {
    seed({ id: 'gone', file: path.join(photosDir, 'not-there.jpg'), width: 4200, height: 3000 })
    assert.equal((await sp.ensureScreenPreview('gone')).status, 'error')
    assert.equal(rowOf('gone').previewKey, null)
  })

  it('照片被改成不再需要预览（尺寸变小）：旧文件和记录一起清掉', async () => {
    const f = path.join(photosDir, 'shrunk.jpg')
    await bigJpeg(f)
    seed({ id: 'shrunk', file: f, width: 4200, height: 3000 })
    await sp.ensureScreenPreview('shrunk')
    const key = rowOf('shrunk').previewKey!
    assert.ok(fs.existsSync(sp.screenPreviewPath(key)))
    db.prepare('UPDATE photos SET width = 3000, height = 2000 WHERE id = ?').run('shrunk')
    assert.equal((await sp.ensureScreenPreview('shrunk')).status, 'not-needed')
    assert.ok(!fs.existsSync(sp.screenPreviewPath(key)))
    assert.equal(rowOf('shrunk').previewKey, null)
    assert.equal(rowOf('shrunk').previewSize, null)
  })
})

describe('补生成与断点续跑', () => {
  async function seedMany(n: number) {
    for (let i = 0; i < n; i++) {
      const f = path.join(photosDir, `bf${i}.jpg`)
      await bigJpeg(f)
      seed({ id: `bf${i}`, file: f, width: 4200, height: 3000 })
    }
    // 再放一张不需要预览的：不应出现在待处理里
    const s = path.join(photosDir, 'bf-small.jpg')
    await bigJpeg(s, 3000, 2000)
    seed({ id: 'bf-small', file: s, width: 3000, height: 2000 })
  }

  it('中断后再开始，只做没做的，已做的不重做', async () => {
    await seedMany(6)
    assert.deepEqual(
      (({ eligible, done, pending }) => ({ eligible, done, pending }))((await getPreviewStatus())),
      { eligible: 6, done: 0, pending: 6 },
    )

    // 第一次：做了 2 张就请求中断（并发 1，保证中断点确定）
    const ac = new AbortController()
    const first = await runPreviewBackfill({
      concurrency: 1,
      signal: ac.signal,
      onProgress: (run) => { if (run.processed >= 2) ac.abort() },
    })
    assert.equal(first.stopped, true)
    assert.equal(first.generated, 2)
    let st = (await getPreviewStatus())
    assert.equal(st.done, 2)
    assert.equal(st.pending, 4)
    assert.equal(st.running, false)
    assert.ok(st.bytes > 0)
    assert.equal(previewFiles().length, 2)
    const done = previewFiles().map((n) => [n, fs.statSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, n)).mtimeMs] as const)

    // 第二次：只做剩下 4 张
    const second = await runPreviewBackfill({ concurrency: 2 })
    assert.equal(second.stopped, false)
    assert.equal(second.total, 4)
    assert.equal(second.generated, 4)
    st = (await getPreviewStatus())
    assert.deepEqual({ eligible: st.eligible, done: st.done, pending: st.pending }, { eligible: 6, done: 6, pending: 0 })
    assert.equal(previewFiles().length, 6)
    for (const [n, m] of done) assert.equal(fs.statSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, n)).mtimeMs, m)

    // 全做完后再跑：没有待处理
    const third = await runPreviewBackfill()
    assert.equal(third.total, 0)
  })

  it('maxItems 只做一部分；预览文件被删的照片会被重新列入待处理；遗留的临时文件被清掉', async () => {
    await seedMany(3)
    await runPreviewBackfill({ maxItems: 2 })
    assert.equal((await getPreviewStatus()).done, 2)
    await runPreviewBackfill()
    assert.equal((await getPreviewStatus()).pending, 0)

    const key = (db.prepare('SELECT previewKey FROM photos WHERE id = ?').get('bf0') as { previewKey: string }).previewKey
    fs.rmSync(sp.screenPreviewPath(key))
    fs.writeFileSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'x.jpg.123.tmp'), 'half')
    const r = await runPreviewBackfill()
    assert.equal(r.total, 1)
    assert.equal(r.generated, 1)
    assert.ok(!previewFiles().some((n) => n.endsWith('.tmp')))
  })

  it('原图读不了的照片计入失败，不影响其他照片，下次还会再试', async () => {
    await seedMany(2)
    fs.rmSync(path.join(photosDir, 'bf0.jpg'))
    const r = await runPreviewBackfill()
    assert.equal(r.failed, 1)
    assert.equal(r.generated, 1)
    assert.equal((await getPreviewStatus()).pending, 1)
  })
})

describe('清理', () => {
  it('移除图库时，该图库照片的预览一起删除，其他图库的不动', async () => {
    const a = path.join(photosDir, 'lib-a.jpg')
    const b = path.join(photosDir, 'lib-b.jpg')
    await bigJpeg(a)
    await bigJpeg(b)
    seed({ id: 'la', file: a, width: 4200, height: 3000, scanRoot: '/lib/a' })
    seed({ id: 'lb', file: b, width: 4200, height: 3000, scanRoot: '/lib/b' })
    await sp.ensureScreenPreview('la')
    await sp.ensureScreenPreview('lb')
    const keyA = rowOf('la').previewKey!
    const keyB = rowOf('lb').previewKey!

    const r = await removeLibrary('/lib/a')
    assert.equal(r?.previewsDeleted, 1)
    assert.ok(!fs.existsSync(sp.screenPreviewPath(keyA)))
    assert.ok(fs.existsSync(sp.screenPreviewPath(keyB)))
  })
})

describe('扫描', () => {
  it('新照片：大图生成预览，小图和 PNG 不生成；改动后重新生成；删除后清理', async () => {
    const dir = path.join(home.dir, 'scan-lib')
    fs.mkdirSync(dir, { recursive: true })
    const big = path.join(dir, 'big.jpg')
    const small = path.join(dir, 'small.jpg')
    const png = path.join(dir, 'shot.png')
    await bigJpeg(big, 4200, 3000)
    await bigJpeg(small, 3000, 2000)
    fs.writeFileSync(png, await sharp({ create: { width: 3840, height: 2160, channels: 3, background: '#223' } }).png().toBuffer())

    const r1 = await scanOnce(dir)
    assert.equal(r1.added, 3)
    const byTitle = (t: string) => db.prepare('SELECT id, previewKey, previewUrl, previewSize FROM photos WHERE title = ?').get(t) as { id: string; previewKey: string | null; previewUrl: string | null; previewSize: number | null }
    const b1 = byTitle('big')
    assert.ok(b1.previewKey && b1.previewUrl)
    assert.ok(fs.existsSync(sp.screenPreviewPath(b1.previewKey!)))
    assert.equal(byTitle('small').previewKey, null)
    assert.equal(byTitle('shot').previewKey, null)
    assert.equal(previewFiles().length, 1)

    // 原图被换成另一张内容（尺寸也变了）：重新扫描后预览重新生成，URL 的版本号变化
    await bigJpeg(big, 5000, 3600)
    const r2 = await scanOnce(dir)
    assert.equal(r2.updated, 1)
    const b2 = byTitle('big')
    assert.notEqual(b2.previewUrl, b1.previewUrl)
    const m = await sharp(sp.screenPreviewPath(b2.previewKey!)).metadata()
    assert.equal(m.width, 2880)

    // 改成小图：旧预览被清掉
    await bigJpeg(big, 3000, 2000)
    await scanOnce(dir)
    assert.equal(byTitle('big').previewKey, null)
    assert.equal(previewFiles().length, 0)

    // 再改回大图后删除文件：重新扫描的清理步骤把预览一并删掉
    await bigJpeg(big, 4200, 3000)
    await scanOnce(dir)
    assert.equal(previewFiles().length, 1)
    fs.rmSync(big)
    await scanOnce(dir)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM photos WHERE title = ?').get('big')?.['n' as never], 0)
    assert.equal(previewFiles().length, 0)
  })
})

describe('占用口径统一与重算合并', () => {
  it('getPreviewStatus 与 listLibraryMaintSummary 都忽略 previewKey 为空的残留 previewSize', async () => {
    seed({ id: 'keep', file: '/x/keep.jpg', width: 4200, height: 3000, scanRoot: '/lib/s' })
    seed({ id: 'ghost', file: '/x/ghost.jpg', width: 4200, height: 3000, scanRoot: '/lib/s' })
    db.prepare('UPDATE photos SET previewKey = ?, previewUrl = ?, previewSize = ? WHERE id = ?').run('keep.jpg', '/screen/keep.jpg?v=1', 5000, 'keep')
    db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = ? WHERE id = ?').run(9999, 'ghost')

    const status = await getPreviewStatus('/lib/s')
    const sum = listLibraryMaintSummary().find((x) => x.root === '/lib/s')!
    assert.equal(status.bytes, 5000)
    assert.equal(sum.previewBytes, 5000)
    assert.equal(sum.heicDone, null)
  })

  it('usedBytes 展示口径只算按需图库：快照就绪时用快照（含 0），快照为 null 时回退查库', async () => {
    storage.resetLibraryStorageCache()
    setPreviewMode('/lib/e', 'eager')
    setPreviewMode('/lib/o', 'on-demand')
    setPreviewMode('/lib/x', 'off')
    const fe = path.join(photosDir, 'ue.jpg')
    const fo = path.join(photosDir, 'uo.jpg')
    const fx = path.join(photosDir, 'ux.jpg')
    await bigJpeg(fe)
    await bigJpeg(fo)
    await bigJpeg(fx)
    seed({ id: 'ue', file: fe, width: 4200, height: 3000, scanRoot: '/lib/e' })
    seed({ id: 'uo', file: fo, width: 4200, height: 3000, scanRoot: '/lib/o' })
    seed({ id: 'ux', file: fx, width: 4200, height: 3000, scanRoot: '/lib/x' })
    const re = await sp.ensureScreenPreview('ue')
    const ro = await sp.ensureScreenPreview('uo')
    assert.equal(re.status, 'generated')
    assert.equal(ro.status, 'generated')
    // 给已关闭图库塞一条带 previewSize 的记录，不应计入按需 usedBytes
    db.prepare('UPDATE photos SET previewKey = ?, previewUrl = ?, previewSize = ? WHERE id = ?').run('ux.jpg', '/screen/ux.jpg?v=1', 7777, 'ux')

    // 快照为 null：回退查库，仍只算按需图库
    storage.resetLibraryStorageCache()
    const dbBytes = await sp.getOnDemandPreviewBytes()
    assert.equal(dbBytes, (ro as { bytes: number }).bytes)
    assert.equal(sp.sumOnDemandPreviewBytes({
      computedAt: new Date().toISOString(),
      libraries: [
        { root: '/lib/e', thumbs: { files: 0, bytes: 0 }, miniThumbs: { files: 0, bytes: 0 }, previews: { files: 0, bytes: 0 }, screenPreviews: { files: 1, bytes: 1111 } },
        { root: '/lib/o', thumbs: { files: 0, bytes: 0 }, miniThumbs: { files: 0, bytes: 0 }, previews: { files: 0, bytes: 0 }, screenPreviews: { files: 1, bytes: 2222 } },
        { root: '/lib/x', thumbs: { files: 0, bytes: 0 }, miniThumbs: { files: 0, bytes: 0 }, previews: { files: 0, bytes: 0 }, screenPreviews: { files: 1, bytes: 3333 } },
      ],
      other: { thumbs: { files: 0, bytes: 0 }, miniThumbs: { files: 0, bytes: 0 }, previews: { files: 0, bytes: 0 }, screenPreviews: { files: 0, bytes: 0 } },
      total: { thumbs: { files: 0, bytes: 0 }, miniThumbs: { files: 0, bytes: 0 }, previews: { files: 0, bytes: 0 }, screenPreviews: { files: 3, bytes: 6666 } },
    }), 2222)

    // 快照算完后：展示口径直接读快照
    await storage.refreshLibraryStorage()
    assert.equal(await sp.getOnDemandPreviewDisplayBytes(), (ro as { bytes: number }).bytes)
  })

  it('doEnsure 连续生成多张预览时会合并快照重算（最多每 5 秒触发一次）', async () => {
    storage.resetLibraryStorageCache()
    await storage.refreshLibraryStorage()
    let runs = 0
    const off = storage.onStorageChange(() => { runs++ })
    try {
      for (let i = 0; i < 4; i++) {
        const f = path.join(photosDir, `coal-${i}.jpg`)
        await bigJpeg(f)
        seed({ id: `coal-${i}`, file: f, width: 4200, height: 3000, scanRoot: '/lib/c' })
        const r = await sp.ensureScreenPreview(`coal-${i}`)
        assert.equal(r.status, 'generated')
      }
      // 等过首次 800ms 防抖（远小于 5 秒节流窗口）
      await new Promise((r) => setTimeout(r, 1100))
      assert.equal(runs, 1)
    } finally {
      off()
      storage.resetLibraryStorageCache()
    }
  })
})

it('文件丢失时按照片编号重新生成预览，关闭、无需生成或引用不符时直接返回 404', async t => {
  const express = (await import('express')).default
  const { imagesRouter } = await import('../src/routes/images')
  const { photosRouter } = await import('../src/routes/photos')
  const app = express()
  app.use('/api/photos', photosRouter)
  app.use(imagesRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const file = path.join(photosDir, 'recover.jpg')
  await bigJpeg(file)
  seed({ id: 'recover', file, width: 4200, height: 3000, scanRoot: '/recover' })
  db.exec("UPDATE photos SET previewKey='recover.jpg', previewUrl='/screen/recover.jpg?v=old' WHERE id='recover'")
  const url = base + '/screen/recover.jpg?v=old'
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.ok(response.redirected)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(sp.screenPreviewPath('recover.jpg')))
  fs.unlinkSync(sp.screenPreviewPath('recover.jpg'))
  const status = async () => (await fetch(url, { redirect: 'manual' })).status
  setPreviewMode('/recover', 'off')
  assert.equal(await status(), 404)
  setPreviewMode('/recover', 'on-demand')
  db.exec("UPDATE photos SET width=1 WHERE id='recover'")
  assert.equal(await status(), 404)
  db.exec("UPDATE photos SET width=4200, previewKey='other.jpg' WHERE id='recover'")
  assert.equal(await status(), 404)
})

it('越界预览只清记录，后面的有效文件仍删除', async () => {
  const rows = [{ id: 'bad', previewKey: '../bad.jpg' }, { id: 'good', previewKey: 'good.jpg' }]
  for (const r of rows) {
    seed({ id: r.id, file: r.id + '.jpg', width: 4200, height: 3000 })
    db.prepare('UPDATE photos SET previewKey=? WHERE id=?').run(r.previewKey, r.id)
  }
  await sp.writeScreenPreview('good.jpg', Buffer.from('test'))
  const result = await sp.clearPreviews(rows)
  assert.equal(result.cleared, 2)
  assert.equal(result.deletedFiles, 1)
  assert.equal(rowOf('bad').previewKey, null)
  assert.ok(!fs.existsSync(sp.screenPreviewPath('good.jpg')))
})
