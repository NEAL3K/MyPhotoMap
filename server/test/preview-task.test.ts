import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和预览路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { startScanTask, libraryKeyOf } = await import('../src/services/scanTask')
const { startPreviewTask } = await import('../src/services/previewTask')
const { getPreviewStatus, countPendingPreviews } = await import('../src/services/previewBackfill')
const { screenPreviewPath } = await import('../src/services/screenPreview')
const { previewsRouter } = await import('../src/routes/previews')
const { getToken } = await import('../src/services/runtime')
const { setPreviewMode, setPreviewModesBatch } = await import('../src/services/librarySettings')
const { cancelTask, enqueueTask, getTask, listTasks, onTaskChange } = await import('../src/services/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

// 10 张超过 1250 万像素的大图：需要预览
const lib = path.join(home.dir, 'big')
fs.mkdirSync(lib, { recursive: true })
const N = 10
for (let i = 0; i < N; i++) {
  await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: i * 30, g: 90, b: 140 } } })
    .jpeg({ quality: 60 })
    .toFile(path.join(lib, `big${i}.jpg`))
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what: string, ms = 15000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`等待超时：${what}`)
    await wait(15)
  }
}
const finished = (id: string) => ['done', 'failed', 'cancelled'].includes(getTask(id)?.status ?? '')
const previewTasks = () => listTasks().filter((t) => t.kind === 'preview')

// 让所有照片回到「还没有预览」的状态（文件也删掉）
function resetPreviews() {
  const rows = db.prepare('SELECT previewKey FROM photos WHERE previewKey IS NOT NULL').all() as { previewKey: string }[]
  for (const r of rows) fs.rmSync(screenPreviewPath(r.previewKey), { force: true })
  db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = NULL').run()
}

// 一个占住读盘车道的任务，用来测试排队
function blockDisk() {
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  const { task } = enqueueTask({ kind: 'scan', target: `/blocker/${Math.random()}`, run: async () => { await gate } })
  return { task, release: open }
}

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('预览补生成任务', () => {
  it('扫描入库后（扫描时已生成预览）没有要补的，不登记任务', async () => {
    setPreviewMode(libraryKeyOf(lib), 'eager')
    const { task: scan } = startScanTask(lib, 2)
    await until(() => finished(scan.id), '扫描结束')
    assert.equal((await getPreviewStatus()).eligible, N)
    assert.equal(await countPendingPreviews(), 0)
    const r = await startPreviewTask()
    assert.equal(r.started, false)
    assert.equal(r.task, undefined)
    assert.equal(previewTasks().length, 0)
  })

  it('登记成 preview 任务，进度和结果摘要都在任务里', async () => {
    resetPreviews()
    assert.equal(await countPendingPreviews(), N)
    const seen: number[] = []
    const off = onTaskChange((t) => { if (t.kind === 'preview' && t.status === 'running') seen.push(t.processed) })

    const r = await startPreviewTask()
    off()
    assert.equal(r.started, true)
    assert.equal(r.pending, N)
    assert.equal(r.task?.kind, 'preview')
    await until(() => finished(r.task!.id), '补生成结束')

    const t = getTask(r.task!.id)!
    assert.equal(t.status, 'done')
    assert.equal(t.total, N)
    assert.equal(t.processed, N)
    assert.equal(t.result?.generated, N)
    assert.equal(t.result?.failed, 0)
    assert.equal(t.result?.cancelled, false)
    assert.ok(Number(t.result?.bytes) > 0, '结果里应有预览占用的空间')
    assert.equal(await countPendingPreviews(), 0)
    const files = db.prepare('SELECT previewKey FROM photos').all() as { previewKey: string }[]
    for (const f of files) assert.ok(fs.existsSync(screenPreviewPath(f.previewKey)), '预览文件缺失')
  })

  it('读盘车道被占着时排队，不重复登记，轮到后才开始', async () => {
    resetPreviews()
    const b = blockDisk()
    const r = await startPreviewTask()
    assert.equal(r.started, true)
    assert.equal(getTask(r.task!.id)!.status, 'queued')

    // 排队中再点：返回已有的任务
    const again = await startPreviewTask()
    assert.equal(again.duplicate, true)
    assert.equal(again.task?.id, r.task!.id)
    assert.equal(previewTasks().filter((t) => t.status === 'queued').length, 1)

    b.release()
    await until(() => finished(r.task!.id), '补生成结束')
    assert.equal(getTask(r.task!.id)!.status, 'done')
    assert.equal(await countPendingPreviews(), 0)
  })

  it('排队中取消：没有生成任何预览，之后还能再开始', async () => {
    resetPreviews()
    const b = blockDisk()
    const r = await startPreviewTask()
    assert.equal(cancelTask(r.task!.id), 'ok')
    assert.equal(getTask(r.task!.id)!.status, 'cancelled')
    b.release()
    await wait(50)
    assert.equal(await countPendingPreviews(), N)

    const next = await startPreviewTask()
    assert.equal(next.started, true)
    await until(() => finished(next.task!.id), '补生成结束')
    assert.equal(await countPendingPreviews(), 0)
  })

  it('运行中取消后停下，已生成的保留，再开始只做剩下的', async () => {
    resetPreviews()
    const r = await startPreviewTask()
    // 生成出第一张就取消
    await until(() => (getTask(r.task!.id)?.processed ?? 0) >= 1 || finished(r.task!.id), '生成出第一张')
    cancelTask(r.task!.id)
    await until(() => finished(r.task!.id), '任务停下')

    const t = getTask(r.task!.id)!
    assert.equal(t.status, 'cancelled')
    const generated = Number(t.result?.generated)
    assert.ok(generated >= 1 && generated < N, `取消后应只生成了一部分，实际 ${generated}`)
    assert.equal(t.result?.cancelled, true)
    assert.equal(await countPendingPreviews(), N - generated)
    // 取消后不会自己继续
    await wait(150)
    assert.equal(await countPendingPreviews(), N - generated)

    const resume = await startPreviewTask()
    assert.equal(resume.started, true)
    assert.equal(resume.pending, N - generated)
    await until(() => finished(resume.task!.id), '续跑结束')
    const t2 = getTask(resume.task!.id)!
    assert.equal(t2.status, 'done')
    assert.equal(t2.result?.generated, N - generated)
    assert.equal(await countPendingPreviews(), 0)
    assert.equal((await getPreviewStatus()).done, N)
  })
})

describe('按图库预览补生成、排队与接口', async () => {
  const libA = path.join(home.dir, 'libA')
  const libB = path.join(home.dir, 'libB')
  const orphanDir = path.join(home.dir, 'orphan')
  fs.mkdirSync(libA, { recursive: true })
  fs.mkdirSync(libB, { recursive: true })
  fs.mkdirSync(orphanDir, { recursive: true })
  const rootA = libraryKeyOf(libA)
  const rootB = libraryKeyOf(libB)
  setPreviewModesBatch([rootA, rootB, null], 'eager')

  const NA = 5
  const NB = 4
  const NO = 2

  for (let i = 0; i < NA; i++) {
    await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: 20 + i * 25, g: 110, b: 160 } } })
      .jpeg({ quality: 60 })
      .toFile(path.join(libA, `a${i}.jpg`))
  }
  // libA 里加一张小图，不应算进需要预览的张数
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 80, g: 80, b: 80 } } })
    .jpeg({ quality: 60 })
    .toFile(path.join(libA, 'a-small.jpg'))

  for (let i = 0; i < NB; i++) {
    await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: 160, g: 70 + i * 25, b: 90 } } })
      .jpeg({ quality: 60 })
      .toFile(path.join(libB, `b${i}.jpg`))
  }
  for (let i = 0; i < NO; i++) {
    await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: 120, g: 120, b: 60 + i * 30 } } })
      .jpeg({ quality: 60 })
      .toFile(path.join(orphanDir, `o${i}.jpg`))
  }

  // 清空前面用例的照片，建立多图库（A、B + 未归属）数据
  function setupLibraries() {
    resetPreviews()
    db.exec('DELETE FROM photos')
    for (let i = 0; i < NA; i++) {
      const f = path.join(libA, `a${i}.jpg`).replace(/\\/g, '/')
      db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 4200, 3000, ?, ?, ?)').run(
        `a${i}`, f, 'image/jpeg', rootA, '2025-02-01T10:00:00.000',
      )
    }
    db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 3000, 2000, ?, ?, ?)').run(
      'a-small', path.join(libA, 'a-small.jpg').replace(/\\/g, '/'), 'image/jpeg', rootA, '2025-02-01T10:00:00.000',
    )
    for (let i = 0; i < NB; i++) {
      const f = path.join(libB, `b${i}.jpg`).replace(/\\/g, '/')
      db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 4200, 3000, ?, ?, ?)').run(
        `b${i}`, f, 'image/jpeg', rootB, '2025-02-02T10:00:00.000',
      )
    }
    for (let i = 0; i < NO; i++) {
      const f = path.join(orphanDir, `o${i}.jpg`).replace(/\\/g, '/')
      db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 4200, 3000, ?, NULL, ?)').run(
        `o${i}`, f, 'image/jpeg', '2025-02-03T10:00:00.000',
      )
    }
  }

  it('按图库统计只算自己图库的大图和占用空间，不传 root 时保持全库', async () => {
    setupLibraries()
    const stAll = await getPreviewStatus()
    assert.deepEqual(
      { eligible: stAll.eligible, done: stAll.done, pending: stAll.pending, bytes: stAll.bytes },
      { eligible: NA + NB + NO, done: 0, pending: NA + NB + NO, bytes: 0 },
    )
    const stA = await getPreviewStatus(rootA)
    assert.deepEqual(
      { eligible: stA.eligible, done: stA.done, pending: stA.pending, bytes: stA.bytes },
      { eligible: NA, done: 0, pending: NA, bytes: 0 },
    )
    const stB = await getPreviewStatus(rootB)
    assert.deepEqual(
      { eligible: stB.eligible, done: stB.done, pending: stB.pending, bytes: stB.bytes },
      { eligible: NB, done: 0, pending: NB, bytes: 0 },
    )
    const stNull = await getPreviewStatus(null)
    assert.deepEqual(
      { eligible: stNull.eligible, done: stNull.done, pending: stNull.pending, bytes: stNull.bytes },
      { eligible: NO, done: 0, pending: NO, bytes: 0 },
    )
  })

  it('按图库生成：只处理该图库的照片，target 记为图库路径，其他图库和未归属不动', async () => {
    setupLibraries()
    const rA = await startPreviewTask(rootA)
    assert.equal(rA.started, true)
    assert.equal(rA.pending, NA)
    assert.equal(rA.task?.target, rootA)

    await until(() => finished(rA.task!.id), '图库 A 补生成结束')
    const tA = getTask(rA.task!.id)!
    assert.equal(tA.status, 'done')
    assert.equal(tA.result?.generated, NA)
    assert.equal(tA.result?.done, NA)
    assert.equal(tA.result?.eligible, NA)

    const stA = await getPreviewStatus(rootA)
    assert.equal(stA.done, NA)
    assert.equal(stA.pending, 0)
    assert.ok(stA.bytes > 0)

    // B 和未归属完全没动
    const stB = await getPreviewStatus(rootB)
    assert.equal(stB.done, 0)
    assert.equal(stB.pending, NB)
    assert.equal(stB.bytes, 0)
    const stNull = await getPreviewStatus(null)
    assert.equal(stNull.done, 0)
    assert.equal(stNull.pending, NO)
    assert.equal(stNull.bytes, 0)
    assert.equal((await getPreviewStatus()).done, NA)

    // 单独为未归属图库生成
    const rNull = await startPreviewTask(null)
    assert.equal(rNull.started, true)
    assert.equal(rNull.pending, NO)
    assert.equal(rNull.task?.target, null)
    await until(() => finished(rNull.task!.id), '未归属图库补生成结束')
    assert.equal((await getPreviewStatus(null)).done, NO)
    assert.equal((await getPreviewStatus(rootB)).done, 0)
  })

  it('同一图库重复点合并返回，不同图库预览与扫描在 disk 车道排队且一次只跑一个', async () => {
    setupLibraries()
    const b = blockDisk()
    let maxDiskRunning = 0
    const off = onTaskChange(() => {
      const n = listTasks().filter((t) => t.status === 'running' && (t.kind === 'scan' || t.kind === 'preview')).length
      if (n > maxDiskRunning) maxDiskRunning = n
    })

    const rA1 = await startPreviewTask(rootA)
    const rA2 = await startPreviewTask(rootA)
    const rB = await startPreviewTask(rootB)
    const scanDir = path.join(home.dir, 'scan-empty')
    fs.mkdirSync(scanDir, { recursive: true })
    const s = startScanTask(scanDir, 1)

    assert.equal(rA1.started, true)
    assert.equal(rA2.duplicate, true)
    assert.equal(rA2.task?.id, rA1.task!.id)
    assert.equal(rB.started, true)
    assert.equal(rB.duplicate, false)
    assert.notEqual(rB.task?.id, rA1.task!.id)
    assert.equal(getTask(rA1.task!.id)?.status, 'queued')
    assert.equal(getTask(rB.task!.id)?.status, 'queued')
    assert.equal(getTask(s.task.id)?.status, 'queued')

    b.release()
    await until(() => finished(rA1.task!.id) && finished(rB.task!.id) && finished(s.task.id), '全部 disk 任务结束')
    off()

    assert.equal(maxDiskRunning, 1, 'disk 车道一次只能跑一个任务')
    assert.equal(getTask(rA1.task!.id)?.status, 'done')
    assert.equal(getTask(rB.task!.id)?.status, 'done')
    assert.equal((await getPreviewStatus(rootA)).done, NA)
    assert.equal((await getPreviewStatus(rootB)).done, NB)
    assert.equal((await getPreviewStatus(null)).done, 0)
  })

  it('按图库取消后只保留已生成的，再开始只补剩下这个图库的照片', async () => {
    setupLibraries()
    const rA = await startPreviewTask(rootA)
    await until(() => (getTask(rA.task!.id)?.processed ?? 0) >= 1 || finished(rA.task!.id), '图库 A 生成第一张')
    cancelTask(rA.task!.id)
    await until(() => finished(rA.task!.id), '图库 A 停下')

    const tA = getTask(rA.task!.id)!
    assert.equal(tA.status, 'cancelled')
    const gen = Number(tA.result?.generated)
    assert.ok(gen >= 1 && gen < NA, `取消后应只生成一部分，实际 ${gen}`)
    assert.equal(await countPendingPreviews(rootA), NA - gen)
    assert.equal(await countPendingPreviews(rootB), NB)

    const resumeA = await startPreviewTask(rootA)
    assert.equal(resumeA.started, true)
    assert.equal(resumeA.pending, NA - gen)
    await until(() => finished(resumeA.task!.id), '图库 A 续跑结束')
    assert.equal(getTask(resumeA.task!.id)?.result?.generated, NA - gen)
    assert.equal((await getPreviewStatus(rootA)).pending, 0)
    assert.equal((await getPreviewStatus(rootB)).pending, NB)
  })

  it('HTTP 接口 GET /status 和 POST /backfill 支持按 root 过滤、409 重复和不传 root 全库', async () => {
    setupLibraries()
    const app = express()
    app.use(express.json())
    app.use('/api/previews', previewsRouter)
    const server = http.createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    const base = `http://127.0.0.1:${addr.port}/api/previews`

    try {
      const token = getToken()
      const headers = { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token }

      // GET 按 root 查询（指定图库、未归属、全库）
      const sA = await (await fetch(`${base}/status?root=${encodeURIComponent(rootA)}`)).json()
      assert.equal(sA.eligible, NA)
      assert.equal(sA.pending, NA)

      const sNull = await (await fetch(`${base}/status?root=`)).json()
      assert.equal(sNull.eligible, NO)

      const sAll = await (await fetch(`${base}/status`)).json()
      assert.equal(sAll.eligible, NA + NB + NO)

      // 校验非法参数
      const bad = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: '' }) })
      assert.equal(bad.status, 400)

      // POST 按 root 触发图库 A，重复请求返回 409
      const b = blockDisk()
      const resA1 = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootA }) })
      assert.equal(resA1.status, 202)
      const dataA1 = await resA1.json()
      assert.equal(dataA1.started, true)
      assert.equal(dataA1.task.target, rootA)

      const resA2 = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootA }) })
      assert.equal(resA2.status, 409)
      const dataA2 = await resA2.json()
      assert.equal(dataA2.task.id, dataA1.task.id)

      // 图库 B 可以同时排队
      const resB = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootB }) })
      assert.equal(resB.status, 202)
      const dataB = await resB.json()
      assert.equal(dataB.task.target, rootB)

      b.release()
      await until(() => finished(dataA1.task.id) && finished(dataB.task.id), 'HTTP 触发的任务结束')

      // 完成后 A/B 已生成，未归属仍未生成；不传 root 触发全库只补未归属
      const resAll = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({}) })
      assert.equal(resAll.status, 202)
      const dataAll = await resAll.json()
      assert.equal(dataAll.task.target, null)
      await until(() => finished(dataAll.task.id), '全库补充结束')
      assert.equal(getTask(dataAll.task.id)?.result?.generated, NO)
      assert.equal((await getPreviewStatus()).pending, 0)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
