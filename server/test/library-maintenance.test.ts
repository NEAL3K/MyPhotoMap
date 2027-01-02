import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

test('图库设置、查看时预览 LRU 淘汰与各类缓存维护（fill / rebuild / delete）', async () => {
  const home = useTempHome()
  try {
    const { prepareDB, getDB } = await import('../src/db')
    const { PATHS } = await import('../src/config')
    const {
      getPreviewMode,
      setPreviewMode,
      setPreviewModesBatch,
      getPreviewCacheLimitBytes,
      setPreviewCacheLimitBytes,
      DEFAULT_PREVIEW_CACHE_LIMIT_MB,
      setLastScanAt,
      getLastScanAt,
      deleteLibrarySettings,
    } = await import('../src/services/librarySettings')
    const { evictOnDemandPreviews } = await import('../src/services/screenPreview')
    const { deleteLibraryPreviews, getPreviewStatus, runPreviewBackfill } = await import('../src/services/previewBackfill')
    const { deleteLibraryMiniThumbs, getMiniThumbStatus, runMiniThumbBackfill } = await import('../src/services/miniThumbBackfill')
    const { deleteLibraryThumbhashes, getThumbhashStatus, runThumbhashBackfill } = await import('../src/services/thumbhashBackfill')
    const { getThumbStatus, runThumbBackfill } = await import('../src/services/thumbBackfill')
    const { listLibraryMaintSummary, listLibraries } = await import('../src/services/libraries')
    const { normalizeKey } = await import('../src/utils/keys')

    prepareDB()
    const db = getDB()

    // 1. 默认上限约 1 GB，默认生成方式为 eager
    assert.equal(getPreviewCacheLimitBytes(), DEFAULT_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024)
    const rootA = normalizeKey(path.join(home.dir, 'libA'))
    const rootB = normalizeKey(path.join(home.dir, 'libB'))
    fs.mkdirSync(rootA, { recursive: true })
    fs.mkdirSync(rootB, { recursive: true })
    assert.equal(getPreviewMode(rootA), 'on-demand')
    setPreviewModesBatch([rootA, rootB], 'eager')

    setPreviewMode(rootA, 'on-demand')
    assert.equal(getPreviewMode(rootA), 'on-demand')
    assert.equal(getPreviewMode(rootB), 'eager')

    setLastScanAt(rootA, '2026-12-20T09:00:00.000Z')
    assert.equal(getLastScanAt(rootA), '2026-12-20T09:00:00.000Z')

    // 2. 构造测试照片与目录
    fs.mkdirSync(PATHS.SCREEN_PREVIEWS_BASE_PATH, { recursive: true })
    fs.mkdirSync(PATHS.THUMBS_BASE_PATH, { recursive: true })
    fs.mkdirSync(PATHS.MINI_THUMBS_BASE_PATH, { recursive: true })

    // 生成两张真实大图（满足 12.5MP 门槛）
    const origA1 = path.join(rootA, 'a1.jpg')
    const origA2 = path.join(rootA, 'a2.jpg')
    const bigBuf = await sharp({
      create: { width: 4200, height: 3200, channels: 3, background: { r: 120, g: 150, b: 180 } },
    })
      .jpeg({ quality: 50 })
      .toBuffer()
    fs.writeFileSync(origA1, bigBuf)
    fs.writeFileSync(origA2, bigBuf)

    const pvSize = 8 * 1024 * 1024 // 8 MB each (simulated)
    const mkPreviewFile = (name: string) => {
      const p = path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, name)
      fs.writeFileSync(p, Buffer.alloc(1024, 1))
      return p
    }
    mkPreviewFile('a1.jpg')
    mkPreviewFile('a2.jpg')
    mkPreviewFile('a3.jpg')
    mkPreviewFile('b1.jpg')

    const ins = db.prepare(`
      INSERT INTO photos (
        id, title, width, height, storageKey, thumbnailKey, thumbnailUrl, fileSize, mimeType, scanRoot,
        previewKey, previewUrl, previewSize, previewLastViewedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    ins.run('a1', 'a1', 4200, 3200, normalizeKey(origA1), null, null, bigBuf.length, 'image/jpeg', rootA, 'a1.jpg', '/screen/a1.jpg?v=1', pvSize, null)
    ins.run('a2', 'a2', 4200, 3200, normalizeKey(origA2), null, null, bigBuf.length, 'image/jpeg', rootA, 'a2.jpg', '/screen/a2.jpg?v=1', pvSize, '2026-12-01T00:00:00.000Z')
    ins.run('a3', 'a3', 4200, 3200, normalizeKey(path.join(rootA, 'a3.jpg')), null, null, bigBuf.length, 'image/jpeg', rootA, 'a3.jpg', '/screen/a3.jpg?v=1', pvSize, '2026-12-10T00:00:00.000Z')
    // b1 在 eager 图库中，即使没看过也不应被上限淘汰
    ins.run('b1', 'b1', 4200, 3200, normalizeKey(path.join(rootB, 'b1.jpg')), null, null, bigBuf.length, 'image/jpeg', rootB, 'b1.jpg', '/screen/b1.jpg?v=1', pvSize * 4, null)

    // 3. 设上限为 16 MB：on-demand 的 a1/a2/a3 共 24 MB，应只淘汰最久没看过的 a1（NULL 最早）
    setPreviewCacheLimitBytes(16 * 1024 * 1024)
    const ev = await evictOnDemandPreviews()
    assert.equal(ev.evicted, 1)
    assert.equal(ev.freedBytes, pvSize)
    assert.equal(fs.existsSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'a1.jpg')), false)
    assert.equal(fs.existsSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'a2.jpg')), true)
    assert.equal(fs.existsSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'a3.jpg')), true)
    assert.equal(fs.existsSync(path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, 'b1.jpg')), true)

    // 4. 缩略图补齐与重新生成（顺带产生 thumbhash 与 mini-thumb）
    const tsBefore = await getThumbStatus(rootA)
    assert.equal(tsBefore.done, 0)
    assert.equal(tsBefore.pending, 2) // origA1, origA2 存在；origA3 不存在
    assert.equal(tsBefore.missingSource, 1)

    const thumbRun = await runThumbBackfill({ root: rootA, mode: 'fill', concurrency: 1 })
    assert.equal(thumbRun.generated, 2)
    assert.equal((await getThumbStatus(rootA)).done, 2)
    assert.equal((await getThumbhashStatus(rootA)).done, 2)
    assert.ok((await getThumbhashStatus(rootA)).bytes > 0)
    assert.equal((await getMiniThumbStatus(rootA)).done, 2)

    // 5. 占位图删除 + 补算 + rebuild
    const delTh = await deleteLibraryThumbhashes(rootA)
    assert.equal(delTh.clearedPhotos, 2)
    assert.equal((await getThumbhashStatus(rootA)).done, 0)
    assert.equal((await getThumbhashStatus(rootA)).bytes, 0)
    const thFill = await runThumbhashBackfill({ root: rootA, mode: 'fill', concurrency: 1 })
    assert.equal(thFill.generated, 2)
    const thRebuild = await runThumbhashBackfill({ root: rootA, mode: 'rebuild', concurrency: 1 })
    assert.equal(thRebuild.generated, 2)

    // 6. 迷你缩略图删除 + 补齐 + rebuild
    const delMt = await deleteLibraryMiniThumbs(rootA)
    assert.equal(delMt.deletedFiles, 2)
    assert.equal((await getMiniThumbStatus(rootA)).done, 0)
    const mtFill = await runMiniThumbBackfill({ root: rootA, mode: 'fill', concurrency: 1 })
    assert.equal(mtFill.generated, 2)
    const mtRebuild = await runMiniThumbBackfill({ root: rootA, mode: 'rebuild', concurrency: 1 })
    assert.equal(mtRebuild.generated, 2)

    // 7. 高像素预览删除 + 补齐 + rebuild
    const delPv = await deleteLibraryPreviews(rootA)
    assert.equal(delPv.deletedFiles, 2) // a2, a3
    assert.equal((await getPreviewStatus(rootA)).done, 0)
    // 「查看时生成」的图库不会被批量补齐 / 重新生成（详见 cache-rules.test.ts），改成预先生成后才处理
    assert.equal((await runPreviewBackfill({ root: rootA, mode: 'fill', concurrency: 1 })).total, 0)
    setPreviewMode(rootA, 'eager')
    const pvFill = await runPreviewBackfill({ root: rootA, mode: 'fill', maxItems: 2, concurrency: 1 })
    assert.equal(pvFill.generated, 2)
    const pvRebuild = await runPreviewBackfill({ root: rootA, mode: 'rebuild', maxItems: 1, concurrency: 1 })
    assert.equal(pvRebuild.generated, 1)
    setPreviewMode(rootA, 'on-demand')

    // 8. 汇总接口与列表接口字段
    const libs = await listLibraries()
    const libA = libs.find((l) => l.root === rootA)!
    assert.equal(libA.previewMode, 'on-demand')
    assert.equal(libA.lastScanAt, '2026-12-20T09:00:00.000Z')
    assert.equal(libA.namedGroups, 0)

    const { refreshLibraryStorage } = await import('../src/services/libraryStorage')
    await refreshLibraryStorage()
    const summary = listLibraryMaintSummary()
    const sumA = summary.find((s) => s.root === rootA)!
    assert.equal(sumA.thumbDone, 2)
    assert.equal(sumA.miniDone, 2)
    assert.equal(sumA.thumbhashDone, 2)
    assert.ok(sumA.thumbhashBytes > 0)

    // 9. 批量设置与删除清理
    setPreviewModesBatch([rootA, rootB], 'eager')
    assert.equal(getPreviewMode(rootA), 'eager')
    assert.equal(getPreviewMode(rootB), 'eager')

    // 10. 停用开关、previewMode === 'off' 与清空自动地名（保留手动与共用组）
    const { setFeatureDisabled, getDisabledFeatures } = await import('../src/services/librarySettings')
    const { withPreviewUrl, ensureScreenPreview } = await import('../src/services/screenPreview')
    const { acquireTileSource } = await import('../src/services/tiles')
    const { clearLibraryAutoPlaceNames } = await import('../src/services/libraries')

    setPreviewMode(rootA, 'off')
    assert.equal(getPreviewMode(rootA), 'off')
    const pRow = db.prepare('SELECT id, width, height, mimeType, scanRoot, previewUrl FROM photos WHERE id = ?').get('a1') as any
    // 关闭只表示不再生成：已有的预览照常给出（没有预览的情况见 live-refresh.test.ts）
    assert.equal(withPreviewUrl(pRow).previewUrl, pRow.previewUrl)
    assert.ok(pRow.previewUrl)
    const ensureOff = await ensureScreenPreview('a1', { priority: 'high' })
    assert.equal(ensureOff.status, 'exists')
    assert.equal((await ensureScreenPreview('a1', { force: true })).status, 'not-needed')
    assert.ok(await acquireTileSource('a1'))

    setFeatureDisabled(rootA, 'mini-thumb', true)
    setFeatureDisabled(rootA, 'geocode', true)
    assert.equal(getDisabledFeatures(rootA)['mini-thumb'], true)
    assert.equal(getDisabledFeatures(rootA).geocode, true)
    assert.equal(getDisabledFeatures(rootA).thumbhash, false)
    setFeatureDisabled(rootA, 'mini-thumb', false)
    assert.equal(getDisabledFeatures(rootA)['mini-thumb'], false)

    // 构造 3 个地点组：1 个 rootA 独有自动地名，1 个 rootA 独有手动覆盖地名，1 个 A/B 共用地名
    db.prepare(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, city, autoName, overrideName, geocodedAt) VALUES (10, 30, 120, 30, 120, '杭州', '西湖', NULL, '2026-12-01')`).run()
    db.prepare(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, city, autoName, overrideName, geocodedAt) VALUES (11, 31, 121, 31, 121, '上海', '自动名', '手动组名', '2026-12-01')`).run()
    db.prepare(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, city, autoName, overrideName, geocodedAt) VALUES (12, 32, 122, 32, 122, '南京', '夫子庙', NULL, '2026-12-01')`).run()
    db.prepare(`UPDATE photos SET placeGroupId = 10, locationName = '西湖', placeOverride = NULL WHERE id = 'a1'`).run()
    db.prepare(`UPDATE photos SET placeGroupId = 11, locationName = '手动组名', placeOverride = NULL WHERE id = 'a2'`).run()
    db.prepare(`UPDATE photos SET placeGroupId = 12, locationName = '夫子庙' WHERE id IN ('a3', 'b1')`).run()
    db.prepare(`UPDATE photos SET placeOverride = '单张手动' WHERE id = 'a1'`).run()

    const clr = clearLibraryAutoPlaceNames(rootA)
    assert.equal(clr.clearedGroups, 2) // 10, 11
    assert.equal(clr.keptSharedGroups, 1) // 12 共用保留
    const g10 = db.prepare('SELECT autoName, geocodedAt FROM place_groups WHERE id = 10').get() as any
    const g11 = db.prepare('SELECT autoName, overrideName FROM place_groups WHERE id = 11').get() as any
    const g12 = db.prepare('SELECT autoName FROM place_groups WHERE id = 12').get() as any
    assert.equal(g10.autoName, null)
    assert.equal(g10.geocodedAt, null)
    assert.equal(g11.autoName, null)
    assert.equal(g11.overrideName, '手动组名')
    assert.equal(g12.autoName, '夫子庙')
    const pa1 = db.prepare('SELECT locationName FROM photos WHERE id = ?').get('a1') as any
    const pa2 = db.prepare('SELECT locationName FROM photos WHERE id = ?').get('a2') as any
    assert.equal(pa1.locationName, '单张手动')
    assert.equal(pa2.locationName, '手动组名')

    deleteLibrarySettings(rootA)
    assert.equal(getLastScanAt(rootA), null)
    assert.equal(getDisabledFeatures(rootA).geocode, false)
  } finally {
    await home.cleanup()
  }
})
