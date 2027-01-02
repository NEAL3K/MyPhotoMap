import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import { thumbHashToRGBA } from 'thumbhash'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { generateThumbnail } = await import('../src/services/thumbnail')
const { startScanTask } = await import('../src/services/scanTask')
const { startThumbhashTask } = await import('../src/services/thumbhashTask')
const { countPendingThumbhashes, getThumbhashStatus } = await import('../src/services/thumbhashBackfill')
const { thumbhashRouter } = await import('../src/routes/thumbhash')
const { photosRouter } = await import('../src/routes/photos')
const { getToken } = await import('../src/services/runtime')
const { cancelTask, enqueueTask, getTask } = await import('../src/services/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

const lib = path.join(home.dir, 'photos')
fs.mkdirSync(lib, { recursive: true })
const N = 8
for (let i = 0; i < N; i++) {
  await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: i * 30, g: 120, b: 200 - i * 20 } } })
    .jpeg({ quality: 80 })
    .toFile(path.join(lib, `p${i}.jpg`))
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

function isValidThumbhash(b64: unknown): boolean {
  if (typeof b64 !== 'string' || b64.length < 10) return false
  const buf = Buffer.from(b64, 'base64')
  const { w, h, rgba } = thumbHashToRGBA(buf)
  return w > 0 && h > 0 && rgba.length === w * h * 4
}

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('thumbhash 生成与补算任务', () => {
  it('generateThumbnail 同时返回有效 thumbhash 并保留平均色 thumbnailHash', async () => {
    const file = path.join(lib, 'p0.jpg')
    const r = await generateThumbnail(file)
    assert.match(r.thumbnailHash, /^avg\(\d+,\d+,\d+\)$/)
    assert.ok(isValidThumbhash(r.thumbhash), `无效 thumbhash: ${r.thumbhash}`)
  })

  it('扫描入库写入 thumbhash 并随 /api/photos 返回，且没有待补算项', async () => {
    const { task: scan } = startScanTask(lib, 2)
    await until(() => finished(scan.id), '扫描结束')

    const status = await getThumbhashStatus()
    assert.equal(status.total, N)
    assert.equal(status.done, N)
    assert.equal(status.pending, 0)
    assert.equal(await countPendingThumbhashes(), 0)

    const app = express()
    app.use('/api/photos', photosRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const port = (server.address() as any).port
      const res = await fetch(`http://127.0.0.1:${port}/api/photos`)
      const photos = (await res.json()) as any[]
      assert.equal(photos.length, N)
      for (const p of photos) {
        assert.match(p.thumbnailHash, /^avg\(\d+,\d+,\d+\)$/)
        assert.ok(isValidThumbhash(p.thumbhash))
      }
    } finally {
      server.close()
    }
  })

  it('补算任务只读 460px 缩略图，原图被移走也能成功补算', async () => {
    db.prepare('UPDATE photos SET thumbhash = NULL').run()
    // 暂时改名原图，确认补算不读取原图
    const moved: [string, string][] = []
    for (let i = 0; i < N; i++) {
      const src = path.join(lib, `p${i}.jpg`)
      const dst = path.join(lib, `p${i}.moved`)
      fs.renameSync(src, dst)
      moved.push([dst, src])
    }
    try {
      assert.equal(await countPendingThumbhashes(), N)
      const r = await startThumbhashTask()
      assert.equal(r.started, true)
      assert.equal(r.task?.kind, 'thumbhash')
      await until(() => finished(r.task!.id), '补算结束')
      const t = getTask(r.task!.id)!
      assert.equal(t.status, 'done')
      assert.equal(t.result?.generated, N)
      assert.equal(t.result?.failed, 0)
      const rows = db.prepare('SELECT thumbhash, thumbnailHash FROM photos').all() as any[]
      for (const row of rows) {
        assert.match(row.thumbnailHash, /^avg\(\d+,\d+,\d+\)$/)
        assert.ok(isValidThumbhash(row.thumbhash))
      }
    } finally {
      for (const [dst, src] of moved) fs.renameSync(dst, src)
    }
  })

  it('缺少缩略图文件的照片计入 missing，不会卡住任务', async () => {
    const first = db.prepare('SELECT id, thumbnailKey FROM photos ORDER BY id LIMIT 1').get() as { id: string; thumbnailKey: string }
    const thumbAbs = path.join(PATHS.THUMBS_BASE_PATH, first.thumbnailKey)
    const bak = thumbAbs + '.bak'
    fs.renameSync(thumbAbs, bak)
    db.prepare('UPDATE photos SET thumbhash = NULL WHERE id = ?').run(first.id)
    try {
      const s = await getThumbhashStatus()
      assert.equal(s.pending, 0)
      assert.equal(s.missing, 1)
      const r = await startThumbhashTask()
      assert.equal(r.started, false)
    } finally {
      fs.renameSync(bak, thumbAbs)
    }
  })

  it('读盘车道被占用时排队，取消排队任务后状态为 cancelled 且路由鉴权正常', async () => {
    db.prepare('UPDATE photos SET thumbhash = NULL').run()
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    enqueueTask({ kind: 'scan', target: '/blocker/th', run: async () => { await gate } })

    const app = express()
    app.use(express.json())
    app.use('/api/thumbhash', thumbhashRouter)
    const server = http.createServer(app)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const port = (server.address() as any).port
      const unauth = await fetch(`http://127.0.0.1:${port}/api/thumbhash/backfill`, { method: 'POST' })
      assert.equal(unauth.status, 401)

      const res = await fetch(`http://127.0.0.1:${port}/api/thumbhash/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
        body: JSON.stringify({}),
      })
      assert.equal(res.status, 202)
      const data = (await res.json()) as any
      assert.equal(data.started, true)
      assert.equal(data.task.status, 'queued')

      const dup = await fetch(`http://127.0.0.1:${port}/api/thumbhash/backfill`, {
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
})
