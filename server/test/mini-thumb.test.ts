import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { generateThumbnail } = await import('../src/services/thumbnail')
const { startScanTask } = await import('../src/services/scanTask')
const { startMiniThumbTask } = await import('../src/services/miniThumbTask')
const { countPendingMiniThumbs, getMiniThumbStatus } = await import('../src/services/miniThumbBackfill')
const { miniThumbsRouter } = await import('../src/routes/miniThumbs')
const { photosRouter } = await import('../src/routes/photos')
const { getToken } = await import('../src/services/runtime')
const { cancelTask, enqueueTask, getTask } = await import('../src/services/tasks')
const { resetDatabase } = await import('../src/services/reset')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

const lib = path.join(home.dir, 'photos')
fs.mkdirSync(lib, { recursive: true })
const N = 8
for (let i = 0; i < N; i++) {
  await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: i * 30, g: 120, b: 200 - i * 20 } } })
    .jpeg({ quality: 80 })
    .toFile(path.join(lib, `m${i}.jpg`))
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

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('迷你缩略图生成与补生成任务', () => {
  it('generateThumbnail 同时产出长边 <= 160px 的 WebP 迷你缩略图', async () => {
    const r = await generateThumbnail(path.join(lib, 'm0.jpg'))
    const meta = await sharp(r.miniThumbnailBuffer).metadata()
    assert.equal(meta.format, 'webp')
    assert.ok((meta.width ?? 0) <= 160 && (meta.height ?? 0) <= 160)
    assert.equal(Math.max(meta.width ?? 0, meta.height ?? 0), 160)
    assert.match(r.miniThumbnailVersion, /^[0-9a-f]{10}$/)
  })

  it('扫描入库写出迷你缩略图文件并随 /api/photos 返回', async () => {
    const { task: scan } = startScanTask(lib, 2)
    await until(() => finished(scan.id), '扫描结束')

    const status = await getMiniThumbStatus()
    assert.equal(status.total, N)
    assert.equal(status.done, N)
    assert.equal(status.pending, 0)
    assert.ok(status.bytes > 0)
    assert.equal(await countPendingMiniThumbs(), 0)

    const app = express()
    app.use('/api/photos', photosRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const port = (server.address() as any).port
      const photos = (await (await fetch(`http://127.0.0.1:${port}/api/photos`)).json()) as any[]
      assert.equal(photos.length, N)
      for (const p of photos) {
        assert.match(p.miniThumbnailUrl, /^\/mini-thumb\/.+\.webp\?v=[0-9a-f]{10}$/)
        assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, p.miniThumbnailKey)))
      }
    } finally {
      server.close()
    }
  })

  it('补生成任务只读 460px 缩略图，原图移走也能成功补生成', async () => {
    fs.rmSync(PATHS.MINI_THUMBS_BASE_PATH, { recursive: true, force: true })
    db.prepare('UPDATE photos SET miniThumbnailKey = NULL, miniThumbnailUrl = NULL').run()

    const moved: [string, string][] = []
    for (let i = 0; i < N; i++) {
      const src = path.join(lib, `m${i}.jpg`)
      const dst = path.join(lib, `m${i}.moved`)
      fs.renameSync(src, dst)
      moved.push([dst, src])
    }
    try {
      assert.equal(await countPendingMiniThumbs(), N)
      const r = await startMiniThumbTask()
      assert.equal(r.started, true)
      assert.equal(r.task?.kind, 'mini-thumb')
      await until(() => finished(r.task!.id), '补生成结束')
      const t = getTask(r.task!.id)!
      assert.equal(t.status, 'done')
      assert.equal(t.result?.generated, N)
      assert.equal(t.result?.failed, 0)
      assert.ok(Number(t.result?.bytes) > 0)
      assert.equal((await getMiniThumbStatus()).done, N)
    } finally {
      for (const [dst, src] of moved) fs.renameSync(dst, src)
    }
  })

  it('缺少 460px 缩略图文件计入 missing，不阻塞任务', async () => {
    const first = db.prepare('SELECT id, thumbnailKey, miniThumbnailKey FROM photos ORDER BY id LIMIT 1').get() as {
      id: string; thumbnailKey: string; miniThumbnailKey: string
    }
    const thumbAbs = path.join(PATHS.THUMBS_BASE_PATH, first.thumbnailKey)
    const miniAbs = path.join(PATHS.MINI_THUMBS_BASE_PATH, first.miniThumbnailKey)
    const bak = thumbAbs + '.bak'
    fs.renameSync(thumbAbs, bak)
    fs.rmSync(miniAbs, { force: true })
    db.prepare('UPDATE photos SET miniThumbnailKey = NULL, miniThumbnailUrl = NULL WHERE id = ?').run(first.id)
    try {
      const s = await getMiniThumbStatus()
      assert.equal(s.pending, 0)
      assert.equal(s.missing, 1)
      const r = await startMiniThumbTask()
      assert.equal(r.started, false)
    } finally {
      fs.renameSync(bak, thumbAbs)
    }
  })

  it('读盘车道排队、路由鉴权与取消正常', async () => {
    db.prepare('UPDATE photos SET miniThumbnailKey = NULL, miniThumbnailUrl = NULL').run()
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    enqueueTask({ kind: 'scan', target: '/blocker/mt', run: async () => { await gate } })

    const app = express()
    app.use(express.json())
    app.use('/api/mini-thumbs', miniThumbsRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const port = (server.address() as any).port
      const unauth = await fetch(`http://127.0.0.1:${port}/api/mini-thumbs/backfill`, { method: 'POST' })
      assert.equal(unauth.status, 401)

      const res = await fetch(`http://127.0.0.1:${port}/api/mini-thumbs/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
        body: JSON.stringify({}),
      })
      assert.equal(res.status, 202)
      const data = (await res.json()) as any
      assert.equal(data.started, true)
      assert.equal(data.task.status, 'queued')

      const dup = await fetch(`http://127.0.0.1:${port}/api/mini-thumbs/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
        body: JSON.stringify({}),
      })
      assert.equal(dup.status, 409)

      assert.equal(cancelTask(data.task.id), 'ok')
      assert.equal(getTask(data.task.id)?.status, 'cancelled')
    } finally {
      open()
      server.close()
    }
  })

  it('重置数据库会清空迷你缩略图目录', async () => {
    fs.mkdirSync(PATHS.MINI_THUMBS_BASE_PATH, { recursive: true })
    fs.writeFileSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, 'leftover.webp'), Buffer.alloc(64, 1))
    const r = await resetDatabase()
    assert.equal(r.success, true)
    assert.equal(fs.readdirSync(PATHS.MINI_THUMBS_BASE_PATH).length, 0)
  })
})
