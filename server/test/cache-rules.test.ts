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
const { setPreviewMode, setPreviewModesBatch, setFeatureDisabled, getDisabledFeatures } = await import('../src/services/librarySettings')
const { runThumbBackfill } = await import('../src/services/thumbBackfill')
const { countPendingMiniThumbs, getMiniThumbStatus, runMiniThumbBackfill } = await import('../src/services/miniThumbBackfill')
const { countPendingThumbhashes, getThumbhashStatus, runThumbhashBackfill } = await import('../src/services/thumbhashBackfill')
const { countPendingHeic, getHeicStatus } = await import('../src/services/heicBackfill')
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
  // 默认是按需；本文件的用例从「两个图库都常驻」出发
  setPreviewModesBatch([rootA, rootB], 'eager')
  const rows = db.prepare('SELECT previewKey FROM photos WHERE previewKey IS NOT NULL').all() as { previewKey: string }[]
  for (const r of rows) fs.rmSync(screenPreviewPath(r.previewKey), { force: true })
  db.exec('DELETE FROM photos')
  const ins = db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot, dateTaken) VALUES (?, ?, 4200, 3000, ?, ?, ?)')
  for (let i = 0; i < N; i++) {
    ins.run(`a${i}`, path.join(libA, `a${i}.jpg`).replace(/\\/g, '/'), 'image/jpeg', rootA, '2025-02-01T10:00:00.000')
    ins.run(`b${i}`, path.join(libB, `b${i}.jpg`).replace(/\\/g, '/'), 'image/jpeg', rootB, '2025-02-01T10:00:00.000')
  }
}
const countWithPreview = (root: string) =>
  (db.prepare('SELECT COUNT(*) AS n FROM photos WHERE scanRoot = ? AND previewKey IS NOT NULL').get(root) as { n: number }).n

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

describe('批量补齐 / 重新生成的规则：只处理「预先生成」的图库', () => {
  it('「查看时生成」的图库不计入待处理张数，状态里说明跳过原因', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    assert.equal(await countPendingPreviews(rootA), 0)
    assert.equal(await countPendingPreviews(rootA, 'rebuild'), 0)
    assert.equal(await countPendingPreviews(rootB), N)
    assert.equal(await countPendingPreviews(rootB, 'rebuild'), N)
    // 不指定图库：只算预先生成的那个
    assert.equal(await countPendingPreviews(), N)
    assert.equal(await countPendingPreviews(undefined, 'rebuild'), N)

    const sA = await getPreviewStatus(rootA)
    assert.equal(sA.skipReason, 'on-demand')
    assert.equal(sA.eligible, N, '需要预览的张数照实统计')
    assert.equal(sA.pending, 0, '被跳过的图库「还差」为 0')
    const sB = await getPreviewStatus(rootB)
    assert.equal(sB.skipReason, null)
    assert.equal(sB.pending, N)
    const sAll = await getPreviewStatus()
    assert.equal(sAll.skipReason, null)
    assert.equal(sAll.eligible, N * 2)
    assert.equal(sAll.pending, N)
  })

  it('补齐与重新生成都不会为「查看时生成」的图库生成预览，也不登记任务', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    for (const mode of ['fill', 'rebuild'] as const) {
      const r = await startPreviewTask(rootA, mode)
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

  it('后端兜底：即使直接要求批量生成（含 force），「查看时生成」的图库照片也不生成；打开照片时才生成并安排保存排版索引', async t => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    const batch = await ensureScreenPreview('a0', { force: true, batch: true })
    assert.equal(batch.status, 'not-needed')
    assert.equal(countWithPreview(rootA), 0)

    // 预先生成的图库照常
    const ok = await ensureScreenPreview('b0', { force: true, batch: true })
    assert.equal(ok.status, 'generated')

    const { photoIndex, invalidatePhotoIndex } = await import('../src/services/photoIndex')
    invalidatePhotoIndex()
    await photoIndex()
    const saved = () => db.prepare('SELECT 1 FROM gallery_layout WHERE body IS NOT NULL').pluck().get()
    assert.equal(saved(), 1)
    t.mock.timers.enable({ apis: ['setTimeout'] })
    // 打开照片（非批量）时现场生成
    const view = await ensureScreenPreview('a0', { priority: 'high' })
    assert.equal(view.status, 'generated')
    t.mock.timers.tick(59_999)
    assert.equal(saved(), undefined)
    t.mock.timers.tick(1)
    const { setTimeout: wait } = await import('node:timers/promises')
    for (let i = 0; i < 100 && !saved(); i++) await wait(5)
    assert.equal(saved(), 1)
    assert.equal(countWithPreview(rootA), 1)
  })

  it('改回「预先生成」后又会被补齐', async () => {
    setup()
    setPreviewMode(rootA, 'on-demand')
    assert.equal(await countPendingPreviews(rootA), 0)
    setPreviewMode(rootA, 'eager')
    assert.equal(await countPendingPreviews(rootA), N)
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

describe('停用的项与停用预览的图库：补齐和重新生成一律跳过', () => {
  it('预览「停用」的图库：补齐与重新生成都不处理，force 也不能强制生成', async () => {
    setup()
    setPreviewMode(rootA, 'off')
    assert.equal(await countPendingPreviews(rootA), 0)
    assert.equal(await countPendingPreviews(rootA, 'rebuild'), 0)
    assert.equal(await countPendingPreviews(), N, '不指定图库时只算预先生成的那个')
    const s = await getPreviewStatus(rootA)
    assert.equal(s.skipReason, 'off')
    assert.equal(s.pending, 0)

    for (const mode of ['fill', 'rebuild'] as const) {
      assert.equal((await startPreviewTask(rootA, mode)).started, false)
      const run = await runPreviewBackfill({ root: rootA, mode, concurrency: 1 })
      assert.equal(run.total, 0)
    }
    // 直接要求强制生成（批量或非批量）也不行
    assert.equal((await ensureScreenPreview('a0', { force: true, batch: true })).status, 'not-needed')
    assert.equal((await ensureScreenPreview('a0', { force: true })).status, 'not-needed')
    assert.equal(countWithPreview(rootA), 0)

    // 全库补齐 / 重新生成也只处理预先生成的图库
    const all = await runPreviewBackfill({ mode: 'rebuild', concurrency: 1 })
    assert.equal(all.generated, N)
    assert.equal(countWithPreview(rootA), 0)
    setPreviewMode(rootA, 'eager')
  })

  it('停用迷你缩略图 / 占位图的图库：补齐、重新生成都跳过，不顺带生成；重新开启后恢复', async () => {
    setup()
    setPreviewMode(rootA, 'eager')
    setFeatureDisabled(rootA, 'mini-thumb', true)
    setFeatureDisabled(rootA, 'thumbhash', true)
    assert.equal(getDisabledFeatures(rootA)['mini-thumb'], true)

    // 缩略图本身不能停用：照常生成，但派生的迷你缩略图 / 占位图不做
    const thumb = await runThumbBackfill({ root: rootA, mode: 'fill', concurrency: 1 })
    assert.equal(thumb.generated, N)
    const thumbB = await runThumbBackfill({ root: rootB, mode: 'fill', concurrency: 1 })
    assert.equal(thumbB.generated, N)
    const cols = (root: string) =>
      db.prepare('SELECT COUNT(miniThumbnailKey) AS mini, COUNT(NULLIF(thumbhash, \'\')) AS hash FROM photos WHERE scanRoot = ?').get(root) as { mini: number; hash: number }
    assert.deepEqual(cols(rootA), { mini: 0, hash: 0 })
    assert.deepEqual(cols(rootB), { mini: N, hash: N }, '没停用的图库照常顺带生成')

    // 单独补齐 / 重新生成这两项
    for (const mode of ['fill', 'rebuild'] as const) {
      assert.equal(await countPendingMiniThumbs(rootA, mode), 0)
      assert.equal(await countPendingThumbhashes(rootA, mode), 0)
      assert.equal((await runMiniThumbBackfill({ root: rootA, mode, concurrency: 1 })).total, 0)
      assert.equal((await runThumbhashBackfill({ root: rootA, mode, concurrency: 1 })).total, 0)
    }
    assert.equal((await getMiniThumbStatus(rootA)).skipReason, 'disabled')
    assert.equal((await getMiniThumbStatus(rootA)).pending, 0)
    assert.equal((await getThumbhashStatus(rootA)).skipReason, 'disabled')
    assert.equal((await getMiniThumbStatus(rootB)).skipReason, null)
    // 全库范围同样只处理没停用的图库：B 已齐全，所以没有要做的
    assert.equal(await countPendingMiniThumbs(undefined, 'fill'), 0)
    assert.equal(await countPendingMiniThumbs(undefined, 'rebuild'), N)

    // 缩略图重新生成会连带刷新派生的项，但停用的那项不碰
    await runThumbBackfill({ root: rootA, mode: 'rebuild', concurrency: 1 })
    assert.deepEqual(cols(rootA), { mini: 0, hash: 0 })

    // 重新开启后又能补齐
    setFeatureDisabled(rootA, 'mini-thumb', false)
    assert.equal(await countPendingMiniThumbs(rootA), N)
    assert.equal((await runMiniThumbBackfill({ root: rootA, mode: 'fill', concurrency: 1 })).generated, N)
    assert.equal(await countPendingThumbhashes(rootA), 0, '占位图仍然停用')
    setFeatureDisabled(rootA, 'thumbhash', false)
  })

  it('停用 HEIC 转换的图库：补齐与重新转换都不处理', async () => {
    setup()
    db.exec("UPDATE photos SET mimeType = 'image/heic'")
    // 补齐 / 重新转换只看原图在不在，这里用原图本身占位
    assert.equal(await countPendingHeic(rootA), N)
    setFeatureDisabled(rootA, 'heic', true)
    for (const mode of ['fill', 'rebuild'] as const) {
      assert.equal(await countPendingHeic(rootA, mode), 0)
      assert.equal(await countPendingHeic(rootB, mode), N)
    }
    assert.equal(await countPendingHeic(), N, '不指定图库时只算没停用的图库')
    const s = await getHeicStatus(rootA)
    assert.equal(s.skipReason, 'disabled')
    assert.equal(s.pending, 0)
    assert.equal(s.eligible, N, '总数照实统计')
    assert.equal((await getHeicStatus(rootB)).skipReason, null)
    setFeatureDisabled(rootA, 'heic', false)
    assert.equal(await countPendingHeic(rootA), N)
  })

  it('接口：停用迷你缩略图后发起补齐，返回未开始并带跳过原因', async () => {
    setup()
    setFeatureDisabled(rootA, 'mini-thumb', true)
    const { miniThumbsRouter } = await import('../src/routes/miniThumbs')
    const app = express()
    app.use(express.json())
    app.use('/api/mini-thumbs', miniThumbsRouter)
    const server = http.createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const headers = { 'content-type': 'application/json', 'x-photomap-token': getToken() }
      for (const mode of ['fill', 'rebuild']) {
        const res = await fetch(`http://127.0.0.1:${port}/api/mini-thumbs/backfill`, { method: 'POST', headers, body: JSON.stringify({ root: rootA, mode }) })
        assert.equal(res.status, 200)
        const body = await res.json()
        assert.equal(body.started, false)
        assert.equal(body.skipReason, 'disabled')
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      setFeatureDisabled(rootA, 'mini-thumb', false)
    }
  })
})

describe('给界面的跳过原因和补齐任务实际用的是同一个结果', () => {
  it('图库列表和两个改设置接口返回的 cacheSkip 与 cacheSkipReason 一致', async () => {
    setup()
    const { librariesRouter } = await import('../src/routes/libraries')
    const { cacheSkipReason } = await import('../src/services/cacheRules')
    const app = express()
    app.use(express.json())
    app.use('/api/libraries', librariesRouter)
    const server = app.listen(0)
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/libraries`
      const send = async (url: string, body?: unknown) => {
        const res = await fetch(base + url, {
          method: body ? 'PUT' : 'GET',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
        assert.equal(res.status, 200)
        return (await res.json()) as any
      }
      const check = (items: any[]) => {
        assert.ok(items.length > 0)
        for (const l of items) {
          for (const kind of ['mini-thumb', 'thumbhash', 'heic', 'preview'] as const) {
            assert.equal(l.cacheSkip[kind], cacheSkipReason(kind, l.root), `${l.root} ${kind}`)
          }
        }
      }
      for (const mode of ['on-demand', 'off', 'eager']) {
        const res = await send('/preview-mode', { roots: [rootA], mode })
        assert.equal(res.libraries[0].previewMode, mode)
        check(res.libraries)
        check((await send('')).libraries)
      }
      for (const disabled of [true, false]) {
        const res = await send('/feature-state', { root: rootA, feature: 'heic', disabled })
        assert.equal(res.libraries[0].cacheSkip.heic, disabled ? 'disabled' : null)
        check(res.libraries)
      }
    } finally {
      server.close()
    }
  })
})
