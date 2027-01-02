import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缩略图路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce } = await import('../src/services/scan')
const { startScanTask } = await import('../src/services/scanTask')
const { getTask, cancelTask } = await import('../src/services/tasks')
const { PATHS } = await import('../src/config')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

// 一个 12 张小图的测试图库
const lib = path.join(home.dir, 'lib')
fs.mkdirSync(lib, { recursive: true })
const TOTAL = 12
for (let i = 0; i < TOTAL; i++) {
  await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 20, g: 80, b: 120 } } })
    .jpeg()
    .toFile(path.join(lib, `p${String(i).padStart(2, '0')}.jpg`))
}

const rows = () => db.prepare('SELECT id, thumbnailKey, width, height, dateTaken, storageKey FROM photos').all() as any[]
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('扫描取消', () => {
  it('取消后已入库的照片都完整（缩略图在、字段齐），之后再扫补齐剩下的', async () => {
    let seen = 0
    // 每批 2 张；处理满 4 张后取消
    const r1 = await scanOnce(lib, (p) => { seen = p.processed }, 2, () => seen >= 4)
    assert.equal(r1.cancelled, true)
    assert.ok(r1.added >= 4 && r1.added < TOTAL, `取消后应只入库一部分，实际 ${r1.added}`)

    const got = rows()
    assert.equal(got.length, r1.added)
    for (const p of got) {
      assert.ok(p.width && p.height && p.dateTaken && p.storageKey, '记录字段不完整')
      assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, p.thumbnailKey)), '缩略图缺失')
    }

    // 再扫一次：已入库的跳过，剩下的补齐
    const r2 = await scanOnce(lib, undefined, 2)
    assert.equal(r2.cancelled, false)
    assert.equal(r2.added, TOTAL - r1.added)
    assert.equal(r2.existingPhotos, r1.added)
    assert.equal(rows().length, TOTAL)
  })

  it('已经全部处理完时，最后才发出的取消不算取消', async () => {
    let seen = 0
    const r = await scanOnce(lib, (p) => { seen = p.processed }, 4, () => seen >= TOTAL)
    assert.equal(r.cancelled, false)
  })

  it('一开始就取消：不写任何记录', async () => {
    const other = path.join(home.dir, 'lib2')
    fs.mkdirSync(other)
    fs.copyFileSync(path.join(lib, 'p00.jpg'), path.join(other, 'only.jpg'))
    const r = await scanOnce(other, undefined, 2, () => true)
    assert.equal(r.cancelled, true)
    assert.equal(r.added, 0)
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM photos WHERE storageKey LIKE '%only.jpg'").get() as any).n, 0)
  })

  it('经任务机制取消：任务变 cancelled，结果摘要带已新增的数量，重复扫描被拒', async () => {
    db.exec('DELETE FROM photos')
    for (const f of fs.readdirSync(PATHS.THUMBS_BASE_PATH)) fs.unlinkSync(path.join(PATHS.THUMBS_BASE_PATH, f))
    const { task, duplicate } = startScanTask(lib, 1)
    assert.equal(duplicate, false)
    assert.equal(startScanTask(lib, 1).duplicate, true)
    // 等到至少入库了一张再取消
    for (let i = 0; i < 200 && getTask(task.id)!.processed < 1; i++) await wait(25)
    assert.equal(cancelTask(task.id), 'ok')
    for (let i = 0; i < 200 && getTask(task.id)!.status === 'running'; i++) await wait(25)
    const t = getTask(task.id)!
    assert.equal(t.status, 'cancelled')
    const added = (t.result as any).added as number
    assert.equal(added, rows().length)
    assert.ok(added >= 1 && added < TOTAL)
    // 摘要里不带文件名清单
    assert.equal((t.result as any).fileDetails, undefined)
  })
})
it('入库后中断保留缩略图和匹配待办，再扫无变化也补齐，之后不重复更新', async () => {
  const folder = path.join(home.dir, 'interrupted')
  fs.mkdirSync(folder)
  fs.copyFileSync(path.join(lib, 'p00.jpg'), path.join(folder, 'interrupted.jpg'))
  const { getSetting } = await import('../src/db')
  const { listLibraries } = await import('../src/services/libraries')
  await listLibraries()
  await assert.rejects(scanOnce(folder, p => {
    if (p.processed === 1) throw new Error('interrupted')
  }, 1), /interrupted/)
  const row = db.prepare("SELECT id, thumbnailKey FROM photos WHERE title='interrupted'").get() as { id: string; thumbnailKey: string }
  assert.ok(fs.existsSync(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey)))
  assert.ok(getSetting('scanMatchingPending'))
  const resume = await scanOnce(folder)
  assert.equal(resume.existingPhotos, 1)
  assert.equal(resume.added, 0)
  assert.equal(getSetting('scanMatchingPending'), null)
  assert.equal(db.prepare('SELECT isEdited FROM photos WHERE id=?').pluck().get(row.id), 0)
  const count = async () => (await listLibraries()).find(r => r.root?.endsWith('/interrupted'))?.photoCount
  assert.equal(await count(), 1)
  assert.equal(await count(), 1)
  db.exec("CREATE TEMP TRIGGER forbid_match BEFORE UPDATE OF isEdited ON photos BEGIN SELECT RAISE(ABORT,'unexpected match'); END")
  try {
    assert.equal((await scanOnce(folder)).existingPhotos, 1)
  } finally {
    db.exec('DROP TRIGGER forbid_match')
  }
})

it('地点写回失败后仍发出完成通知、记录扫描时间并保留待办', async () => {
  const { markMatchingPending, matchingPending } = await import('../src/services/scanMatching')
  const { getLastScanAt } = await import('../src/services/librarySettings')
  const { onTaskChange } = await import('../src/services/tasks')
  const folder = path.join(home.dir, 'place-error')
  fs.mkdirSync(folder)
  fs.copyFileSync(path.join(lib, 'p00.jpg'), path.join(folder, 'sample.jpg'))
  // 纯新增的无坐标照片无需写回，另外留下实际待处理的坐标变化。
  db.exec('UPDATE photos SET latitude=1, longitude=2, favoritePlaceId=-1 WHERE rowid=(SELECT MIN(rowid) FROM photos)')
  markMatchingPending()
  db.exec("CREATE TEMP TRIGGER reject_place BEFORE UPDATE OF favoritePlaceId ON photos BEGIN SELECT RAISE(ABORT,'place failure'); END")
  const events: string[] = []
  const off = onTaskChange(t => { if (t.kind === 'scan' && t.finishedAt) events.push(t.status) })
  try {
    const { task } = startScanTask(folder, 1)
    for (let i = 0; i < 200 && !getTask(task.id)?.finishedAt; i++) await wait(25)
    assert.deepEqual(events, ['done'])
    assert.ok(getLastScanAt(task.target))
    assert.ok(matchingPending())
    assert.equal((getTask(task.id)?.result as any).added, 1)
  } finally {
    off()
    db.exec('DROP TRIGGER reject_place')
  }
  await scanOnce(folder)
  assert.equal(matchingPending(), false)
})
