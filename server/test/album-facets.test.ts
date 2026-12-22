import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

describe('筛选定义同步（前后端一致）', () => {
  it('FOCAL_BANDS 与 LIGHT_SLOTS 同前端 albumFilter.ts 边界完全一致', async () => {
    const { FOCAL_BANDS, LIGHT_SLOTS } = await import('../src/services/filterDefs')
    const webFile = fileURLToPath(new URL('../../web/src/utils/albumFilter.ts', import.meta.url))
    const webSrc = fs.readFileSync(webFile, 'utf8')
    for (const b of FOCAL_BANDS) {
      assert.ok(webSrc.includes(`key: '${b.key}', label: '${b.label}', range: '${b.range}'`), `前端缺少焦段定义 ${b.key}`)
    }
    for (const s of LIGHT_SLOTS) {
      assert.ok(webSrc.includes(`key: '${s.key}', label: '${s.label}', range: '${s.range}'`), `前端缺少时段定义 ${s.key}`)
    }
    // 关键边界判定函数一致（含 >= 0.5mm 排除 0/异常小值）
    assert.ok(webSrc.includes('Number.isFinite(n) && n >= 0.5 ? n : null'))
    assert.ok(webSrc.includes("r < 24 ? 'ultra' : r <= 35 ? 'wide' : r <= 70 ? 'standard' : r <= 135 ? 'mid-tele' : 'tele'"))
    assert.ok(webSrc.includes("h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 20 ? 'dusk' : 'night'"))
  })
})

describe('PhotoFilter 扩展校验与 SQL 语义', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const db = getDB()
    db.prepare(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, country, city, autoName, overrideName) VALUES
      (1, 35.6, 139.7, 35.6, 139.7, '日本', '东京', '涩谷', NULL),
      (2, 35.0, 135.7, 35.0, 135.7, '日本', '京都', '伏见稻荷', '稻荷山'),
      (3, 39.9, 116.4, 39.9, 116.4, '中国', '北京', '故宫', NULL)
    `).run()

    const ins = db.prepare(`INSERT INTO photos
      (id, storageKey, dateTaken, country, city, locationName, placeGroupId, isEdited, width, height, aspectRatio, thumbnailUrl, miniThumbnailUrl, exif)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)

    ins.run('p1', 'a/p1.jpg', '2026-07-04T18:00:00.000', '日本', '东京', '涩谷', 1, 1, 4000, 3000, 4 / 3, '/thumb/p1.webp', '/mini-thumb/p1.webp',
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 24mm F1.4 GM', FocalLength: 24, OffsetTimeOriginal: '+09:00' }))
    // p1 当地时间 18:00 (dusk) / 广角 / 横构图 / 成片

    ins.run('p2', 'a/p2.jpg', '2026-07-05T11:00:00.000', '日本', '京都', '稻荷山', 2, 0, 3000, 4000, 0.75, '/thumb/p2.webp', '/mini-thumb/p2.webp',
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 85mm F1.8', FocalLength: '85.0 mm', OffsetTimeOriginal: '+09:00' }))
    // p2 当地时间 11:00 (morning) / 中长焦 / 竖构图 / 非成片

    ins.run('p3', 'a/p3.jpg', '2026-11-01T14:00:00.000', '中国', '北京', '故宫', 3, 1, 2000, 2000, 1, '/thumb/p3.webp', null,
      JSON.stringify({ Make: 'NIKON CORPORATION', Model: 'NIKON Z f', LensModel: 'NIKKOR Z 50mm f/1.8 S', FocalLength: 50, OffsetTimeOriginal: '+08:00' }))
    // p3 当地时间 14:00 (afternoon) / 标准 / 方构图 / 成片

    ins.run('p4', 'a/p4.jpg', '2026-11-02T23:00:00.000', '中国', '北京', '天安门', 3, 0, 1050, 1000, 1.05, '/thumb/p4.webp', null,
      JSON.stringify({ Make: 'Apple', Model: 'iPhone 16 Pro', LensMake: 'Apple', LensModel: 'iPhone 16 Pro 6.765mm', FocalLength: 14, OffsetTimeOriginal: '+08:00' }))
    db.exec("UPDATE photos SET tzOffset = json_extract(exif, '$.OffsetTimeOriginal')")
    // p4 当地时间 23:00 (night) / 超广 / 1.05 临界算方构图 / 非成片
  })

  after(() => home.cleanup())

  it('validateFilter 合并相邻和重叠日期区间，拦截焦段二选一冲突与非法取值', async () => {
    const { validateFilter } = await import('../src/services/photoFilter')
    const norm = validateFilter({
      dateRanges: [
        { from: '2026-07-05', to: '2026-07-06' },
        { from: '2026-07-04', to: '2026-07-04' },
        { from: '2026-11-01', to: '2026-11-01' },
      ],
      focalMin: 70,
      focalMax: 24,
    })
    assert.deepEqual(norm.dateRanges, [
      { from: '2026-07-04', to: '2026-07-06' },
      { from: '2026-11-01', to: '2026-11-01' },
    ])
    assert.equal(norm.focalMin, 24)
    assert.equal(norm.focalMax, 70)

    assert.throws(() => validateFilter({ focalBands: ['wide'], focalMin: 20 }), /二选一/)
    assert.throws(() => validateFilter({ timeSlots: ['midnight'] }), /timeSlots/)
    assert.throws(() => validateFilter({ orientations: ['diagonal'] }), /orientations/)
    assert.throws(() => validateFilter({ dateRanges: [{ from: '2026-07-10', to: '2026-07-01' }] }), /不能晚于/)
  })

  it('新维度查询准确，且地点维度内 countries / cities / placeNames / placeGroupIds 互为 OR', async () => {
    const { queryPhotos } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')

    const ids = (raw: unknown) => queryPhotos(validateFilter(raw)).photos.map((p) => p.id)

    assert.deepEqual(ids({ dateRanges: [{ from: '2026-07-04', to: '2026-07-04' }, { from: '2026-11-01', to: '2026-11-01' }] }), ['p1', 'p3'])
    // 地点 OR：日本（p1,p2） OR 北京天安门（p4）
    assert.deepEqual(ids({ countries: ['日本'], placeNames: ['天安门'] }), ['p1', 'p2', 'p4'])
    assert.deepEqual(ids({ focalBands: ['wide', 'mid-tele'] }), ['p1', 'p2'])
    assert.deepEqual(ids({ focalMin: 40, focalMax: 90 }), ['p2', 'p3'])
    assert.deepEqual(ids({ timeSlots: ['dusk', 'night'] }), ['p1', 'p4'])
    assert.deepEqual(ids({ orientations: ['landscape'] }), ['p1'])
    assert.deepEqual(ids({ orientations: ['portrait'] }), ['p2'])
    assert.deepEqual(ids({ orientations: ['square'] }), ['p3', 'p4'])
  })

  it('分面计数排除自身条件，相机/镜头返回原始 value 和展示 label，零匹配返回诊断', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const r = computeAlbumFacets({ orientations: ['landscape'] })
    assert.equal(r.total, 1)
    assert.equal(r.editedCount, 1)
    // 构图自身被排除，所以横/竖/方计数分别为 1/1/2
    assert.deepEqual(r.orientations.map((o) => o.count), [1, 1, 2])
    // 器材在构图生效（仅 p1）下只剩 ILCE-7CM2 为 1，品牌按归一化名称分组
    const sony = r.gear.find((b) => b.brand === 'Sony')!
    const a7c2 = sony.cameras.find((c) => c.value === 'ILCE-7CM2')!
    assert.equal(a7c2.name, 'Sony ILCE-7CM2')
    assert.equal(a7c2.count, 1)
    assert.equal(sony.count, 1)
    const nikon = r.gear.find((b) => b.brand === 'Nikon')!
    assert.equal(nikon.cameras.find((c) => c.value === 'NIKON Z f')!.count, 0)
    assert.equal(nikon.cameras[0].label, 'Z f')

    // 零匹配诊断：横构图 + 竖构图（只有 p1 是横，加上镜头 FE 85mm F1.8 后为 0）
    const z = computeAlbumFacets({ orientations: ['landscape'], lenses: ['FE 85mm F1.8'] })
    assert.equal(z.total, 0)
    assert.ok(z.zeroHint)
    assert.equal(z.zeroHint.count, 1)
  })

  it('previewFilter 按时间均匀取样并返回 miniThumbnailUrl 与 zeroHint', async () => {
    const { previewFilter } = await import('../src/services/albums')
    const p = previewFilter({ filter: { dateFrom: '2026-07-01', dateTo: '2026-11-30' }, limit: 2 })
    assert.equal(p.total, 4)
    assert.equal(p.editedCount, 2)
    // 均匀取样 2 张应该是最早 p1 和最晚 p4
    assert.deepEqual(p.sample.map((x) => x.id), ['p1', 'p4'])
    assert.equal(p.sample[0].miniThumbnailUrl, '/mini-thumb/p1.webp')
    assert.equal(p.sample[1].miniThumbnailUrl, null)
    assert.equal(p.zeroHint, null)

    const empty = previewFilter({ filter: { orientations: ['landscape'], lenses: ['FE 85mm F1.8'] }, limit: 12 })
    assert.equal(empty.total, 0)
    assert.ok(empty.zeroHint)
  })

  it('预览网格按拍摄时间分批取出命中的照片，偏移与条数可控，无条件时为空', async () => {
    const { previewFilterPage } = await import('../src/services/albums')
    const all = previewFilterPage({ filter: { cameras: ['ILCE-7CM2', 'NIKON Z f', 'iPhone 16 Pro'] } }).photos.map((p) => p.id)
    assert.deepEqual(all, ['p1', 'p2', 'p3', 'p4'])
    assert.deepEqual(previewFilterPage({ filter: { edited: true }, limit: 1 }).photos.map((p) => p.id), ['p1'])
    assert.deepEqual(previewFilterPage({ filter: { edited: true }, limit: 1, offset: 1 }).photos.map((p) => p.id), ['p3'])
    assert.deepEqual(previewFilterPage({ filter: { edited: true }, offset: 5 }).photos, [])
    assert.deepEqual(previewFilterPage({ filter: {} }).photos, [])
    assert.throws(() => previewFilterPage({ filter: { edited: true }, limit: 0 }))
    assert.throws(() => previewFilterPage({ filter: { edited: true }, offset: -1 }))
  })

  it('地点组分面带起止两张照片的钟点，供同名地点组区分', async () => {
    const { getDB } = await import('../src/db')
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    getDB().prepare('UPDATE place_groups SET startTime = ?, endTime = ? WHERE id = 1').run('2026-07-04T09:00:00.000Z', '2026-07-04T09:00:00.000Z')
    const g = computeAlbumFacets({}).placeGroups.find((x) => x.id === 1)!
    assert.equal(g.startTime, '2026-07-04T18:00:00.000')
    assert.equal(g.endTime, '2026-07-04T18:00:00.000')
  })

  it('缺失或异常信息（0/0.1mm/无法解析焦距、缺时间、缺尺寸、缺相机/镜头）不落入任何区间或直方图', async () => {
    const { getDB } = await import('../src/db')
    const { queryPhotos } = await import('../src/services/photoQuery')
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const { validateFilter } = await import('../src/services/photoFilter')

    const ins = getDB().prepare(`INSERT INTO photos
      (id, storageKey, dateTaken, country, city, locationName, placeGroupId, isEdited, width, height, aspectRatio, thumbnailUrl, exif)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    ins.run('bad1', 'a/bad1.jpg', null, null, null, null, null, 0, null, null, null, null, JSON.stringify({ FocalLength: '0.1 mm' }))
    ins.run('bad2', 'a/bad2.jpg', null, null, null, null, null, 0, 0, 0, null, null, JSON.stringify({ FocalLength: '0.0 mm' }))
    ins.run('bad3', 'a/bad3.jpg', null, null, null, null, null, 0, null, null, null, null, JSON.stringify({ FocalLength: 'abc' }))
    ins.run('bad5', 'a/bad5.jpg', null, null, null, null, null, 0, null, null, null, null, JSON.stringify({ FocalLength: '0.3 mm', Model: '  ' }))
    ins.run('bad4', 'a/bad4.jpg', null, null, null, null, null, 0, null, null, null, null, JSON.stringify({}))

    const ids = (raw: unknown) => queryPhotos(validateFilter(raw)).photos.map((p) => p.id)
    // 坏值都不应出现在超广或任何焦段、时段、构图、相机、镜头里
    assert.deepEqual(ids({ focalBands: ['ultra'] }), ['p4'])
    assert.deepEqual(ids({ focalBands: ['ultra', 'wide', 'standard', 'mid-tele', 'tele'] }), ['p1', 'p2', 'p3', 'p4'])
    assert.deepEqual(ids({ timeSlots: ['dawn', 'morning', 'afternoon', 'dusk', 'night'] }), ['p1', 'p2', 'p3', 'p4'])
    assert.deepEqual(ids({ orientations: ['landscape', 'portrait', 'square'] }), ['p1', 'p2', 'p3', 'p4'])
    assert.deepEqual(ids({ cameras: ['ILCE-7CM2', 'NIKON Z f', 'iPhone 16 Pro'] }), ['p1', 'p2', 'p3', 'p4'])

    const facets = computeAlbumFacets({})
    // 分段之和 === 直方图之和 === 4（bad1..bad4 均未混入）
    const bandSum = facets.focalBands.reduce((s, b) => s + b.count, 0)
    const histSum = facets.focalHistogram.reduce((s, b) => s + b.count, 0)
    assert.equal(bandSum, 4)
    assert.equal(histSum, 4)
    assert.equal(facets.focalBounds?.min, 14)
    assert.equal(facets.hourHistogram.reduce((s, n) => s + n, 0), 4)
    assert.equal(facets.timeSlots.reduce((s, x) => s + x.count, 0), 4)
    assert.equal(facets.orientations.reduce((s, x) => s + x.count, 0), 4)

    // 三者同一份判定：分面计数 === 实际筛选结果张数
    const bandIds = (k: string) => queryPhotos(validateFilter({ focalBands: [k] })).photos.length
    for (const b of facets.focalBands) assert.equal(b.count, bandIds(b.key), `焦段 ${b.key} 计数与筛选结果不一致`)
    for (const t of facets.timeSlots) {
      assert.equal(t.count, queryPhotos(validateFilter({ timeSlots: [t.key] })).photos.length, `时段 ${t.key} 计数与筛选结果不一致`)
    }
    for (const o of facets.orientations) {
      assert.equal(o.count, queryPhotos(validateFilter({ orientations: [o.key] })).photos.length, `构图 ${o.key} 计数与筛选结果不一致`)
    }
    for (const b of facets.gear) {
      assert.equal(b.count, queryPhotos(validateFilter({ cameraBrands: [b.brand] })).photos.length, `品牌 ${b.brand} 计数与筛选结果不一致`)
      for (const c of b.cameras) {
        assert.equal(c.count, queryPhotos(validateFilter({ cameras: [c.value] })).photos.length, `相机 ${c.value} 计数与筛选结果不一致`)
      }
    }
  })
})
