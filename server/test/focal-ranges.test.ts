import assert from 'node:assert/strict'
import { after, before, it } from 'node:test'
import { parseArgs } from 'node:util'
import { useTempHome } from './helpers'
import { isBinActive } from '../../web/src/components/album/filter/focalEditor'
import { applyFilter, computeFocalOptions, emptyFilter, activeCount } from '../../web/src/utils/albumFilter'
import { encodeFilterQuery, decodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
import { formatFocalChip, removeDim, filterSignature } from '../../web/src/utils/filterSummary'
import { BAND_RANGES, SUPER_TELE, draftRange, parseFocalDraft, selectionOf } from '../../web/src/utils/focalRanges'

const home = useTempHome()
const lengths = [14, 28, 50, 135, 136, 199, 199.5, 200, 250, 299, 300, 350, 399, 400, 500, 599, 600, 650, 800, null]
const two = { focalRanges: [{ min: 200, max: 250 }, { min: 400, max: 600 }] }
const expected = ['199.5', '200', '250', '400', '500', '599', '600']

before(async () => {
  const { prepareDB, getDB } = await import('../src/db')
  prepareDB()
  const insert = getDB().prepare('INSERT INTO photos (id, storageKey, exif, dateTaken, width, height, aspectRatio) VALUES (?, ?, ?, ?, 1200, 800, 1.5)')
  lengths.forEach((mm, i) => insert.run(String(mm), i + '.jpg',
    JSON.stringify({ FocalLength: mm == null ? undefined : mm + ' mm', Model: i % 2 ? 'A' : 'B' }), '2026-06-18T08:00:00'))
})
after(home.cleanup)

it('先四舍五入再比较，含两端，不填补中间的空档，重叠与嵌套不重复计数', async () => {
  const { queryPhotoIds } = await import('../src/services/photoQuery')
  const { validateFilter } = await import('../src/services/photoFilter')
  const { computeAlbumFacets } = await import('../src/services/albumFacets')
  const { photoLabels } = await import('../src/services/filterDefs')
  const { getDB } = await import('../src/db')
  const photos = (getDB().prepare('SELECT id, exif FROM photos').all() as { id: string; exif: string }[]).map(row => ({ ...row, ...photoLabels(row) }))
  assert.equal(photos.find(p => p.id === '199.5')?.focalMm, 199.5)
  for (const [filter, ids] of [
    [two, expected],
    [{ ...two, cameras: ['A'] }, ['200', '400', '599']],
    [{ focalRanges: [...two.focalRanges, { min: 450, max: 500 }, { min: 500, max: 650 }] }, [...expected, '650']],
    [{ focalRanges: [{ max: 14 }, { min: 600 }] }, ['14', '600', '650', '800']],
    [{ focalMin: 200, focalMax: 200 }, ['199.5', '200']],
    [{ focalMax: 0 }, []],
    [{ focalMin: 0 }, lengths.slice(0, -1).map(String)],
    [{}, lengths.map(String)],
  ] as const) {
    const f = validateFilter(filter)
    const query = queryPhotoIds(f)
    const facets = computeAlbumFacets(f)
    const local = { ...emptyFilter(), ...f }
    const options = computeFocalOptions(photos, local)
    assert.deepEqual(query.ids.sort(), [...ids].sort())
    assert.equal(query.total, ids.length)
    assert.equal(facets.total, ids.length)
    assert.deepEqual(applyFilter(photos, local).map(p => p.id).sort(), query.ids)
    assert.deepEqual(facets.superTeleCounts, f.cameras ? [2, 1, 2, 1] : [4, 3, 3, 3])
    assert.deepEqual(options.superTeleCounts, facets.superTeleCounts)
    assert.deepEqual(facets.focalBands.map(b => b.count), facets.focalBands.map(b => options.bandCount.get(b.key) ?? 0))
  }
  assert.equal(activeCount({ ...emptyFilter(), ...two }), 1)
})

it('旧五档原样往返，混合编辑改用等价数值，长焦仍包括 136 和 199', async () => {
  const { queryPhotoIds } = await import('../src/services/photoQuery')
  const { SUPER_TELE_STARTS, FOCAL_BAND_KEYS } = await import('../src/services/filterDefs')
  const { validateFilter } = await import('../src/services/photoFilter')
  assert.deepEqual(SUPER_TELE.map(r => r.min), SUPER_TELE_STARTS)
  assert.deepEqual(SUPER_TELE.map(r => queryPhotoIds(selectionOf([r])).total), [4, 3, 3, 3])
  for (const key of FOCAL_BAND_KEYS) {
    const f = { focalBands: [key] }
    assert.deepEqual(validateFilter(decodeFilterQuery(encodeFilterQuery(f))), f)
    assert.deepEqual(parseFocalDraft([draftRange(BAND_RANGES[key], key)]), { selection: f })
    assert.deepEqual(queryPhotoIds(f), queryPhotoIds(selectionOf([BAND_RANGES[key]])))
  }
  assert.equal(queryPhotoIds({ focalBands: ['tele'] }).total, 15)
  assert.deepEqual(parseFocalDraft([draftRange(BAND_RANGES.wide, 'wide'), draftRange(SUPER_TELE[3])]),
    { selection: { focalRanges: [{ min: 24, max: 35 }, { min: 600 }] } })
})

it('跨界的直方图柱按档位归属点亮，手填范围仍含两端', async () => {
  const { computeAlbumFacets } = await import('../src/services/albumFacets')
  const { focalBandKeyOf } = await import('../src/services/filterDefs')
  const { focalHistogram, focalBounds } = computeAlbumFacets({})
  assert.deepEqual(focalBounds, { min: 14, max: 800 })
  assert.equal(computeAlbumFacets({ cameras: ['不存在'] }).focalBounds, null)
  assert.deepEqual([70, 84, 85, 135, 136, 199].map(mm => focalBandKeyOf(mm)),
    ['standard', 'mid-tele', 'mid-tele', 'mid-tele', 'tele', 'tele'])
  const hits = (bands: (keyof typeof BAND_RANGES)[]) => focalHistogram
    .filter(bin => isBinActive(bin, bands, bands.map(k => BAND_RANGES[k]))).map(bin => bin.min)
  assert.deepEqual(hits(['standard']), [36, 50, 51])
  assert.deepEqual(hits(['mid-tele']), [70, 85, 105])
  assert.deepEqual(hits(['tele']), [135, 200])
  assert.deepEqual(hits(['standard', 'tele']), [36, 50, 51, 135, 200])
  const ranges = [{ min: 70, max: 84 }, { min: 135, max: 199 }]
  assert.deepEqual(focalHistogram.filter(bin => isBinActive(bin, [], ranges)).map(bin => bin.min), [70, 135])
  assert.deepEqual(focalHistogram.filter(bin => isBinActive(bin, undefined, [{ min: 85, max: 135 }]))
    .map(bin => bin.min), [85, 105, 135])
})

it('空行无效，倒序在应用时交换，重复归一，单段仍存旧字段', async () => {
  const { validateFilter } = await import('../src/services/photoFilter')
  const single = { focalMin: 0, focalMax: 300 }
  assert.deepEqual(parseFocalDraft([draftRange({}), { min: '３００', max: '0' }, { min: '0', max: '300' }]), { selection: single })
  assert.ok('error' in parseFocalDraft([{ min: '', max: '', saved: true }]))
  assert.deepEqual(validateFilter({ focalRanges: [{ min: 300, max: 0 }, { min: 0, max: 300 }] }), single)
  assert.deepEqual(encodeFilterQuery(single), { fmin: '0', fmax: '300' })
  for (const min of ['-1', '2e2', '10001', '200.5', '240mm']) assert.ok('error' in parseFocalDraft([{ min, max: '' }]))
})

it('保存与修改相册、链接、摘要和命令行使用同一组范围', async () => {
  const { createAlbum, getAlbum, updateAlbum, listAlbumPhotos } = await import('../src/services/albums')
  const { buildFilter, FILTER_OPTIONS } = await import('../cli/lib/filters.mjs')
  const { describeFilter } = await import('../cli/lib/format.mjs')
  const query = { frange: ['200..250', '400..600'] }
  assert.deepEqual(encodeFilterQuery(two), query)
  assert.deepEqual(decodeFilterQuery(query), two)
  const { values } = parseArgs({ args: ['--focal-range', '200..250', '--focal-range', '400..600'], options: FILTER_OPTIONS })
  assert.deepEqual(buildFilter(values), two)
  assert.deepEqual(buildFilter({ 'filter-json': JSON.stringify(two) }), two)
  assert.equal(formatFocalChip(two), '200–250、400–600mm')
  assert.match(describeFilter(two), /200–250 或 400–600mm/)
  assert.deepEqual(removeDim({ ...two, edited: true }, 'focal'), { edited: true })
  assert.equal(filterSignature(two), filterSignature({ focalRanges: [...two.focalRanges].reverse() }))
  const { id } = createAlbum({ name: '两段', filter: two })
  assert.deepEqual(getAlbum(id).filter, two)
  assert.deepEqual(listAlbumPhotos(id).photos.map(p => p.id).sort(), expected)
  assert.throws(() => updateAlbum(id, { filter: { focalRanges: [{}] } }))
  assert.deepEqual(getAlbum(id).filter, two)
  updateAlbum(id, { filter: { focalRanges: [...two.focalRanges, { min: 650 }] } })
  assert.equal(listAlbumPhotos(id).total, 9)
  updateAlbum(id, { filter: { focalBands: ['tele'] } })
  assert.equal(listAlbumPhotos(id).total, 15)
})

it('损坏的一段或与其他写法混用时，拒绝整组，不退回全库', async () => {
  const { validateFilter } = await import('../src/services/photoFilter')
  const { parseStoredFilter } = await import('../src/services/albums')
  const { buildFilter } = await import('../cli/lib/filters.mjs')
  for (const focalRanges of [[], {}, null, [{}], [null], [{ min: 0, max: '' }], [{ min: -1 }], [{ min: '2' }],
    [{ min: 10001 }], [{ min: 199.5 }], [{ min: 300, to: 400 }], [{ min: 100 }, {}], Array(501).fill({ min: 600 })]) {
    assert.throws(() => validateFilter({ focalRanges }))
    assert.throws(() => parseStoredFilter(JSON.stringify({ focalRanges })))
  }
  for (const s of ['', '..', '400.5..500', '-2..3', '200-300', '3..10001']) {
    assert.throws(() => decodeFilterQuery({ frange: ['200..300', s] }))
    assert.throws(() => buildFilter({ 'focal-range': ['200..300', s] }))
  }
  assert.throws(() => decodeFilterQuery({ frange: '600..', fmin: '100' }))
  assert.throws(() => decodeFilterQuery({ fmin: '200', fmax: 'bad' }))
  assert.throws(() => decodeFilterQuery({ focal: 'wrong' }))
  assert.throws(() => validateFilter({ ...two, focalBands: ['wide'] }))
  assert.throws(() => validateFilter({ ...two, focalMin: 0 }))
  assert.throws(() => buildFilter({ 'focal-range': ['600..'], 'focal-min': '0' }))
})
