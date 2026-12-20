import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import express from 'express'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { libraryKeyOf } = await import('../src/services/scanTask')
const { setPreviewMode } = await import('../src/services/librarySettings')
const { startPreviewTask } = await import('../src/services/previewTask')
const { countPendingPreviews, getPreviewStatus, runPreviewBackfill } = await import('../src/services/previewBackfill')
const { ensureScreenPreview, screenPreviewPath } = await import('../src/services/screenPreview')
const { previewsRouter } = await import('../src/routes/previews')
const { getToken } = await import('../src/services/runtime')
const { getTask } = await import('../src/services/tasks')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

// 两个图库各 3 张超过 1250 万像素的大图：A「查看时生成」，B「预先生成」
const libA = path.join(home.dir, 'libA')
const libB = path.join(home.dir, 'libB')
fs.mkdirSync(libA, { recursive: true })
fs.mkdirSync(libB, { recursive: true })
const rootA = libraryKeyOf(libA)
const rootB = libraryKeyOf(libB)
const N = 3
for (let i = 0; i < N; i++) {
  for (const [dir, prefix] of [[libA, 'a'], [libB, 'b']] as const) {
    await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: 30 + i * 40, g: 100, b: 150 } } })
      .jpeg({ quality: 60 })
      .toFile(path.join(dir, `${prefix}${i}.jpg`))
  }
}

function setup() {
  const rows = db.prepare('SELECT previewKey FROM photos WHERE previewKey IS NOT NULL').all() as { previewKey: string }[]
  for (const r of rows) fs.rmSync(screenPreviewPath(r.previewKey), { force: true })
  db.exec('DELETE FROM photos')
  const ins = db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 4200, 3000, ?, ?, ?)')
  for (let i = 0; i < N; i++) {
    ins.run(`a${i}`, path.join(libA, `a${i}.jpg`).replace(/\\/g, '/'), 'image/jpeg', rootA, '2025-02-01T10:00:00.000Z')
    ins.run(`b${i}`, path.join(libB, `b${i}.jpg`).replace(/\\/g, '/'), 'image/jpeg', rootB, '2025-02-01T10:00:00.000Z')
  }
}
const countWithPreview = (root: string) =>
  (db.prepare('SELECT COUNT(*) AS n FROM photos WHERE scanRoot = ? AND previewKey IS NOT NULL').get(root) as { n: number }).n

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('批量补齐 / 重新生成的规则：只处理「预先生成」的图库', () => {
  it('「查看时生成」的图库不计入待处理张数，状态里说明跳过原因', () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    assert.equal(countPendingPreviews(rootA), 0)
    assert.equal(countPendingPreviews(rootA, 'rebuild'), 0)
    assert.equal(countPendingPreviews(rootB), N)
    assert.equal(countPendingPreviews(rootB, 'rebuild'), N)
    // 不指定图库：只算预先生成的那个
    assert.equal(countPendingPreviews(), N)
    assert.equal(countPendingPreviews(undefined, 'rebuild'), N)

    const sA = getPreviewStatus(rootA)
    assert.equal(sA.skipReason, 'on-demand')
    assert.equal(sA.eligible, N, '需要预览的张数照实统计')
    assert.equal(sA.pending, 0, '被跳过的图库「还差」为 0')
    const sB = getPreviewStatus(rootB)
    assert.equal(sB.skipReason, null)
    assert.equal(sB.pending, N)
    const sAll = getPreviewStatus()
    assert.equal(sAll.skipReason, null)
    assert.equal(sAll.eligible, N * 2)
    assert.equal(sAll.pending, N)
  })

  it('补齐与重新生成都不会为「查看时生成」的图库生成预览，也不登记任务', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    for (const mode of ['fill', 'rebuild'] as const) {
      const r = startPreviewTask(rootA, mode)
      assert.equal(r.started, false, `${mode} 不应登记任务`)
      assert.equal(r.task, undefined)
      const run = await runPreviewBackfill({ root: rootA, mode, concurrency: 1 })
      assert.equal(run.total, 0)
      assert.equal(run.generated, 0)
    }
    assert.equal(countWithPreview(rootA), 0)
  })

  it('不指定图库的全库补齐只处理预先生成的图库，重新生成同样', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    const fill = await runPreviewBackfill({ mode: 'fill', concurrency: 1 })
    assert.equal(fill.total, N)
    assert.equal(fill.generated, N)
    assert.equal(countWithPreview(rootA), 0, '查看时生成的图库没有被补')
    assert.equal(countWithPreview(rootB), N)

    const rebuild = await runPreviewBackfill({ mode: 'rebuild', concurrency: 1 })
    assert.equal(rebuild.total, N)
    assert.equal(rebuild.generated, N)
    assert.equal(countWithPreview(rootA), 0)
  })

  it('后端兜底：即使直接要求批量生成（含 force），「查看时生成」的图库照片也不生成；打开照片时才生成', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    const batch = await ensureScreenPreview('a0', { force: true, batch: true })
    assert.equal(batch.status, 'not-needed')
    assert.equal(countWithPreview(rootA), 0)

    // 预先生成的图库照常
    const ok = await ensureScreenPreview('b0', { force: true, batch: true })
    assert.equal(ok.status, 'generated')

    // 打开照片（非批量）时现场生成
    const view = await ensureScreenPreview('a0', { priority: 'high' })
    assert.equal(view.status, 'generated')
    assert.equal(countWithPreview(rootA), 1)
  })

  it('改回「预先生成」后又会被补齐', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    assert.equal(countPendingPreviews(rootA), 0)
    setPreviewMode(rootA, 'eager')
    assert.equal(countPendingPreviews(rootA), N)
    const run = await runPreviewBackfill({ root: rootA, mode: 'fill', concurrency: 1 })
    assert.equal(run.generated, N)
  })

  it('接口：对「查看时生成」的图库发起补齐 / 重新生成，返回未开始并带跳过原因', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    const app = express()
    app.use(express.json())
    app.use('/api/previews', previewsRouter)
    const server = http.createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const base = `http://127.0.0.1:${port}/api/previews`
      const headers = { 'content-type': 'application/json', 'x-photomap-token': getToken() }
      for (const mode of ['fill', 'rebuild']) {
        const res = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootA, mode }) })
        assert.equal(res.status, 200)
        const body = await res.json()
        assert.equal(body.started, false)
        assert.equal(body.skipReason, 'on-demand')
        assert.equal(body.pending, 0)
      }
      assert.equal(countWithPreview(rootA), 0)

      const resB = await fetch(`${base}/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootB }) })
      assert.equal(resB.status, 202)
      const bodyB = await resB.json()
      assert.equal(bodyB.started, true)
      const t0 = Date.now()
      while (!['done', 'failed', 'cancelled'].includes(getTask(bodyB.task.id)?.status ?? '')) {
        if (Date.now() - t0 > 15000) throw new Error('等待补齐结束超时')
        await new Promise((r) => setTimeout(r, 20))
      }
      assert.equal(countWithPreview(rootB), N)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
