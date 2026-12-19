import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和预览路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { startScanTask } = await import('../src/services/scanTask')
const { startPreviewTask } = await import('../src/services/previewTask')
const { getPreviewStatus, countPendingPreviews } = await import('../src/services/previewBackfill')
const { screenPreviewPath } = await import('../src/services/screenPreview')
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
    const { task: scan } = startScanTask(lib, 2)
    await until(() => finished(scan.id), '扫描结束')
    assert.equal(getPreviewStatus().eligible, N)
    assert.equal(countPendingPreviews(), 0)
    const r = startPreviewTask()
    assert.equal(r.started, false)
    assert.equal(r.task, undefined)
    assert.equal(previewTasks().length, 0)
  })

  it('登记成 preview 任务，进度和结果摘要都在任务里', async () => {
    resetPreviews()
    assert.equal(countPendingPreviews(), N)
    const seen: number[] = []
    const off = onTaskChange((t) => { if (t.kind === 'preview' && t.status === 'running') seen.push(t.processed) })

    const r = startPreviewTask()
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
    assert.equal(countPendingPreviews(), 0)
    const files = db.prepare('SELECT previewKey FROM photos').all() as { previewKey: string }[]
    for (const f of files) assert.ok(fs.existsSync(screenPreviewPath(f.previewKey)), '预览文件缺失')
  })

  it('读盘车道被占着时排队，不重复登记，轮到后才开始', async () => {
    resetPreviews()
    const b = blockDisk()
    const r = startPreviewTask()
    assert.equal(r.started, true)
    assert.equal(getTask(r.task!.id)!.status, 'queued')

    // 排队中再点：返回已有的任务
    const again = startPreviewTask()
    assert.equal(again.duplicate, true)
    assert.equal(again.task?.id, r.task!.id)
    assert.equal(previewTasks().filter((t) => t.status === 'queued').length, 1)

    b.release()
    await until(() => finished(r.task!.id), '补生成结束')
    assert.equal(getTask(r.task!.id)!.status, 'done')
    assert.equal(countPendingPreviews(), 0)
  })

  it('排队中取消：没有生成任何预览，之后还能再开始', async () => {
    resetPreviews()
    const b = blockDisk()
    const r = startPreviewTask()
    assert.equal(cancelTask(r.task!.id), 'ok')
    assert.equal(getTask(r.task!.id)!.status, 'cancelled')
    b.release()
    await wait(50)
    assert.equal(countPendingPreviews(), N)

    const next = startPreviewTask()
    assert.equal(next.started, true)
    await until(() => finished(next.task!.id), '补生成结束')
    assert.equal(countPendingPreviews(), 0)
  })

  it('运行中取消后停下，已生成的保留，再开始只做剩下的', async () => {
    resetPreviews()
    const r = startPreviewTask()
    // 生成出第一张就取消
    await until(() => (getTask(r.task!.id)?.processed ?? 0) >= 1 || finished(r.task!.id), '生成出第一张')
    cancelTask(r.task!.id)
    await until(() => finished(r.task!.id), '任务停下')

    const t = getTask(r.task!.id)!
    assert.equal(t.status, 'cancelled')
    const generated = Number(t.result?.generated)
    assert.ok(generated >= 1 && generated < N, `取消后应只生成了一部分，实际 ${generated}`)
    assert.equal(t.result?.cancelled, true)
    assert.equal(countPendingPreviews(), N - generated)
    // 取消后不会自己继续
    await wait(150)
    assert.equal(countPendingPreviews(), N - generated)

    const resume = startPreviewTask()
    assert.equal(resume.started, true)
    assert.equal(resume.pending, N - generated)
    await until(() => finished(resume.task!.id), '续跑结束')
    const t2 = getTask(resume.task!.id)!
    assert.equal(t2.status, 'done')
    assert.equal(t2.result?.generated, N - generated)
    assert.equal(countPendingPreviews(), 0)
    assert.equal(getPreviewStatus().done, N)
  })
})
