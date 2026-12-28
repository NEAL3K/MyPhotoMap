import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { decodeFilterQuery, encodeFilterQuery, InvalidPlaceScopeError, mergeFilterIntoQuery, readGalleryFilter } from '../../web/src/utils/galleryFilterUrl'
import { applySearchSuggestion, buildSearchCandidates, matchSearchSuggestions } from '../../web/src/utils/gallerySearch'
import { computeZeroAdvice, removeStaleValues } from '../../web/src/utils/galleryZeroAdvice'
import { filterSignature } from '../../web/src/utils/filterSummary'

const home = useTempHome()

describe('画廊筛选网址编解码（galleryFilterUrl）', () => {
  it('全部字段（含特殊字符、中文、路径、多段日期、相机镜头组合）往返无损', () => {
    const f = {
      folders: ['D:/Photos/2025, 东京/raw', 'D:/Photos/2026-悉尼'],
      dateRanges: [
        { from: '2025-07-04', to: '2025-07-10' },
        { from: '2026-01-01', to: '2026-01-01' },
      ],
      countries: ['日本', '澳大利亚'],
      cities: ['东京', '悉尼'],
      placeNames: ['浅草寺, 雷门', 'Bondi Beach'],
      placeGroupIds: [12, 34],
      cameraBrands: ['Sony'],
      cameras: ['ILCE-7CM2'],
      cameraLenses: [
        { camera: 'ILCE-7RM6', lenses: ['FE 20-70mm F4 G', 'FE 70-200mm F2.8 GM OSS II'], noLens: true },
      ],
      focalBands: ['wide', 'tele'] as ('wide' | 'tele')[],
      timeSlots: ['dawn', 'dusk'] as ('dawn' | 'dusk')[],
      orientations: ['landscape', 'square'] as ('landscape' | 'square')[],
      edited: true,
    }
    const q = encodeFilterQuery(f)
    const decoded = decodeFilterQuery(q)
    assert.equal(filterSignature(decoded), filterSignature(f))
  })

  it('空条件编码为空对象；mergeFilterIntoQuery 保留非筛选参数并清除旧筛选参数', () => {
    assert.deepEqual(encodeFilterQuery({}), {})
    const merged = mergeFilterIntoQuery(
      { foo: 'bar', country: '旧国家', edited: '1', tags: ['a', 'b'] },
      { cities: ['北京'] },
    )
    assert.deepEqual(merged, { foo: 'bar', tags: ['a', 'b'], city: '北京' })
  })

  it('完整网址允许整组和受限组并存，未带 pgs 的旧网址仍选整组', () => {
    const filter = { placeGroupIds: [5, 8], placeGroupScopes: { 5: ['a'] } }
    const query = encodeFilterQuery(filter)
    assert.deepEqual(decodeFilterQuery(query), filter)
    assert.deepEqual(decodeFilterQuery({ pg: query.pg }), { placeGroupIds: [5, 8] })
    assert.deepEqual(mergeFilterIntoQuery({ ...query, pgs: '{', other: '1' }, {}), { other: '1' })
  })

  it('多段焦距与地点组名单一起往返，任一范围损坏都不能扩大收录', () => {
    const filter = {
      placeGroupIds: [5], placeGroupScopes: { 5: ['a'] },
      focalRanges: [{ min: 200, max: 250 }, { min: 600 }],
    }
    const query = encodeFilterQuery(filter)
    assert.deepEqual(readGalleryFilter(query), filter)
    assert.ok(readGalleryFilter({ ...query, pgs: '{' }) instanceof InvalidPlaceScopeError)
    for (const damaged of [{ frange: ['200..250', '600..x'] }, { fmin: '200' }]) {
      const result = readGalleryFilter({ ...query, ...damaged })
      assert.ok(result instanceof Error && !(result instanceof InvalidPlaceScopeError))
    }
    assert.deepEqual(mergeFilterIntoQuery({ ...query, other: '1' }, {}), { other: '1' })
  })

  it('地点组范围损坏、重复或部分条目无效时中止整个网址，不能按剩余条件放宽', () => {
    const valid = '{"5":["a"]}'
    for (const pgs of [
      null, '', ' ', valid.slice(0, -1), 'null', 'false', '"a"', '{}', '[]', '{"5":null}', '{"5":[]}',
      '{"5":"a"}', '{"5":[""]}', '{"5":[" "]}', '{"5":["a",4]}', '{"5":["a"],"8":[]}',
      '{"5":["a"],"8":false}', '{"5":["a"],"9":["c"]}', '{"05":["a"]}',
      [valid, valid], [valid, ''], [null, valid], ['{', valid],
    ]) {
      assert.throws(() => decodeFilterQuery({ pg: ['5', '8'], pgs, city: '河畔' }), InvalidPlaceScopeError)
    }
    assert.throws(() => decodeFilterQuery({ pgs: valid }), InvalidPlaceScopeError)
    assert.throws(() => decodeFilterQuery({ pg: '5', pgs: '{"5":[]}' }), InvalidPlaceScopeError)
  })

  it('解码时忽略非法日期、枚举、损坏 JSON，并互换写反的范围', () => {
    const decoded = decodeFilterQuery({
      date: ['2026-02-30', '2026-07-10..2026-07-04'],
      dateFrom: '2026-12-01',
      dateTo: '2026-01-01',
      focal: 'not-a-band',
      fmin: '70',
      fmax: '24',
      slot: ['dawn', 'midnight'],
      ori: ['diagonal', 'portrait'],
      pg: ['0', '-1', 'abc', '5'],
      cl: ['{bad json', JSON.stringify({ camera: 'A7C', lenses: [] })],
      edited: '1',
    })
    assert.deepEqual(decoded.dateRanges, [{ from: '2026-07-04', to: '2026-07-10' }])
    assert.equal(decoded.dateFrom, '2026-01-01')
    assert.equal(decoded.dateTo, '2026-12-01')
    assert.equal(decoded.focalBands, undefined)
    assert.equal(decoded.focalMin, 24)
    assert.equal(decoded.focalMax, 70)
    assert.deepEqual(decoded.timeSlots, ['dawn'])
    assert.deepEqual(decoded.orientations, ['portrait'])
    assert.deepEqual(decoded.placeGroupIds, [5])
    assert.equal(decoded.cameraLenses, undefined)
    assert.equal(decoded.edited, true)
  })
})

describe('服务端 queryPhotoIds 与分面零匹配诊断', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const db = getDB()
    db.prepare(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, country, city, autoName, overrideName) VALUES
      (1, 35.6, 139.7, 35.6, 139.7, '日本', '东京', '浅草寺', NULL),
      (2, -33.8, 151.2, -33.8, 151.2, '澳大利亚', '悉尼', '歌剧院', NULL),
      (3, 39.9, 116.4, 39.9, 116.4, '中国', '北京', '故宫', NULL)
    `).run()

    const ins = db.prepare(`INSERT INTO photos
      (id, scanRoot, storageKey, dateTaken, country, city, locationName, placeGroupId, isEdited, width, height, aspectRatio, exif)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)

    ins.run('p1', 'D:/Lib', 'D:/Lib/2025东京/p1.jpg', '2025-07-04T09:00:00.000', '日本', '东京', '浅草寺', 1, 1, 4000, 3000, 4 / 3,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 20-70mm F4 G', FocalLength: 24, OffsetTimeOriginal: '+09:00' }))
    ins.run('p2', 'D:/Lib', 'D:/Lib/2025东京/p2.jpg', '2025-07-05T02:00:00.000', '日本', '东京', '涩谷', 1, 0, 3000, 4000, 0.75,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 70-200mm F2.8 GM OSS II', FocalLength: 100, OffsetTimeOriginal: '+09:00' }))
    ins.run('p3', 'D:/Lib', 'D:/Lib/2026悉尼/p3.jpg', '2026-07-01T06:00:00.000', '澳大利亚', '悉尼', '歌剧院', 2, 1, 4000, 3000, 4 / 3,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7RM6', LensModel: 'FE 20-70mm F4 G', FocalLength: 50, OffsetTimeOriginal: '+10:00' }))
    ins.run('p4', 'D:/Lib', 'D:/Lib/2026北京/p4.jpg', '2026-11-02T15:00:00.000', '中国', '北京', '故宫', 3, 0, 2000, 2000, 1,
      JSON.stringify({ Make: 'Apple', Model: 'iPhone 16 Pro', LensModel: '主摄', FocalLength: 24, OffsetTimeOriginal: '+08:00' }))
  })

  after(() => home.cleanup())

  it('queryPhotoIds 与 queryPhotos 返回完全一致的 id 与总数', async () => {
    const { queryPhotoIds, queryPhotos } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')

    const f = validateFilter({ countries: ['日本', '澳大利亚'], edited: true })
    const full = queryPhotos(f, { order: 'desc' })
    const lite = queryPhotoIds(f, { order: 'desc' })
    assert.equal(lite.total, full.total)
    assert.deepEqual(lite.ids, full.photos.map((p) => p.id))

    const paged = queryPhotoIds(validateFilter({}), { limit: 2, offset: 1, order: 'asc' })
    assert.equal(paged.total, 4)
    assert.deepEqual(paged.ids, ['p2', 'p3'])
  })

  it('staleValues 精确检出全库已无照片的值，且不影响正常交集为 0 的情况', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const facets = computeAlbumFacets({ folders: ['D:/Lib/2024冰岛'], countries: ['日本'] })
    assert.equal(facets.total, 0)
    assert.equal(facets.staleValues.length, 1)
    assert.equal(facets.staleValues[0].field, 'folders')
    assert.equal(facets.staleValues[0].label, '2024冰岛')

    const advice = computeZeroAdvice({ folders: ['D:/Lib/2024冰岛'], countries: ['日本'] }, facets as any)
    assert.equal(advice.kind, 'stale')
    const cleaned = removeStaleValues(
      { folders: ['D:/Lib/2024冰岛', 'D:/Lib/2025东京'], countries: ['日本'] },
      facets.staleValues,
    )
    assert.deepEqual(cleaned.folders, ['D:/Lib/2025东京'])
    assert.deepEqual(cleaned.countries, ['日本'])
  })

  it('去掉一项就有：zeroHints 按张数降序，computeZeroAdvice 返回 kind=one 且最多 3 个', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    // 东京只有 p1(横/成片/dusk)、p2(竖/非成片/morning)；加上方构图+成片+夜晚后全为 0
    const filter = { cities: ['东京'], orientations: ['square'] as const, edited: true }
    const facets = computeAlbumFacets(filter)
    assert.equal(facets.total, 0)
    assert.equal(facets.staleValues.length, 0)
    assert.ok(facets.zeroHints.length > 0)
    for (let i = 1; i < facets.zeroHints.length; i++) {
      assert.ok(facets.zeroHints[i - 1].count >= facets.zeroHints[i].count)
    }
    const advice = computeZeroAdvice({ cities: ['东京'], orientations: ['square'], edited: true }, facets as any)
    assert.equal(advice.kind, 'one')
    if (advice.kind === 'one') assert.ok(advice.items.length <= 3 && advice.items[0].count >= 1)
  })

  it('去掉任何一项都是 0 时，计算两两同时去掉 zeroPairHints 并严格等于实际查询张数', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const { queryPhotoIds } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')

    // folder=2025东京(p1,p2) + place=澳大利亚(p3) + gear=iPhone 16 Pro(p4)：去掉任意一项仍为 0，去掉任意两项有 1~2 张
    const filter = {
      folders: ['D:/Lib/2025东京'],
      countries: ['澳大利亚'],
      cameras: ['iPhone 16 Pro'],
    }
    const facets = computeAlbumFacets(filter)
    assert.equal(facets.total, 0)
    assert.equal(facets.staleValues.length, 0)
    assert.equal(facets.zeroHints.length, 0)
    assert.ok(facets.zeroPairHints.length === 3)
    // 去掉 place+gear => folder=2025东京 => 2 张
    assert.equal(facets.zeroPairHints[0].count, 2)
    assert.deepEqual(facets.zeroPairHints[0].dims.sort(), ['gear', 'place'])
    assert.equal(queryPhotoIds(validateFilter({ folders: ['D:/Lib/2025东京'] })).total, 2)

    const advice = computeZeroAdvice(filter, facets as any)
    assert.equal(advice.kind, 'two')
    if (advice.kind === 'two') assert.equal(advice.items.length, 2)
  })

  it('搜索匹配覆盖国家/城市/地名/地点组/相机/镜头/文件夹/年/月/日期，并过滤 0 张与已选项', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const facets = computeAlbumFacets({}) as any
    const candidates = buildSearchCandidates(facets)

    // 国家/城市/地名/地点组
    const tokyo = matchSearchSuggestions('东京', candidates, {})
    assert.ok(tokyo.some((s) => s.kind === '城市' && s.label === '东京' && s.count === 2))

    const asakusa = matchSearchSuggestions('浅草', candidates, {})
    assert.ok(asakusa.some((s) => s.kind === '地名' && s.label === '浅草寺'))
    assert.ok(asakusa.some((s) => s.kind === '地点组' && s.label === '浅草寺'))

    // 相机与镜头
    const r6 = matchSearchSuggestions('7RM6', candidates, {})
    assert.ok(r6.some((s) => s.kind === '相机' && s.label === 'ILCE-7RM6'))
    const lens = matchSearchSuggestions('70-200', candidates, {})
    assert.ok(lens.some((s) => s.kind === '镜头' && s.path?.includes('ILCE-7CM2')))

    // 文件夹
    const folder = matchSearchSuggestions('悉尼', candidates, {})
    assert.ok(folder.some((s) => s.kind === '文件夹' && s.label === '2026悉尼'))

    // 年 / 月 / 日期
    const y2025 = matchSearchSuggestions('2025', candidates, {})
    assert.ok(y2025.some((s) => s.kind === '年' && s.label === '2025 年' && s.count === 2))
    const m7 = matchSearchSuggestions('7 月', candidates, {})
    assert.equal(m7.length, 2)
    assert.ok(m7.every((s) => s.kind === '月'))
    const d04 = matchSearchSuggestions('2025-07-04', candidates, {})
    assert.ok(d04.some((s) => s.kind === '日期' && s.count === 1))

    // 选中东京（日本下唯一城市）会自动收拢成国家「日本」，且「东京」与「日本」不再重复出现在建议中
    const afterPick = applySearchSuggestion({}, tokyo.find((s) => s.kind === '城市')!, facets)
    assert.deepEqual(afterPick.countries, ['日本'])
    assert.ok(!matchSearchSuggestions('东京', candidates, afterPick, 8, 3, facets).some((s) => s.kind === '城市' && s.label === '东京'))
    assert.ok(!matchSearchSuggestions('日本', candidates, afterPick, 8, 3, facets).some((s) => s.kind === '国家' && s.label === '日本'))

    // 过滤 0 张：当筛选澳大利亚时，东京在排除地点外仍有 2 张，而相机 iPhone 16 Pro 排除器材外为 0 张
    const auFacets = computeAlbumFacets({ countries: ['澳大利亚'] }) as any
    const auCandidates = buildSearchCandidates(auFacets)
    assert.ok(!matchSearchSuggestions('iPhone', auCandidates, { countries: ['澳大利亚'] }, 8, 3, auFacets).length)
  })
})
