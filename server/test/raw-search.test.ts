import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { decodeFilterQuery, encodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import { applySearchSuggestion, buildSearchCandidates, matchSearchSuggestions, withFileNameSuggestion } from '../../web/src/utils/gallerySearch'
import { computeZeroAdvice, removeStaleValues } from '../../web/src/utils/galleryZeroAdvice'
import { filterSignature, hasDim, isFilterEmpty, removeCondition } from '../../web/src/utils/filterSummary'
import type { PhotoFilter } from '../../web/src/utils/suggestionsApi'

const home = useTempHome()

const { prepareDB, getDB } = await import('../src/db')
const { matchFileName, queryPhotoIds, queryPhotos } = await import('../src/services/photoQuery')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { validateFilter } = await import('../src/services/photoFilter')

const ids = (f: unknown) => queryPhotoIds(validateFilter(f)).ids.sort()
/** 和搜索框一样：普通建议在前，「文件名」一行接在最后 */
const suggest = (text: string, filter: PhotoFilter = {}) => {
  const facets = computeAlbumFacets(filter) as any
  const list = matchSearchSuggestions(text, buildSearchCandidates(facets), filter, 8, 3, facets)
  return withFileNameSuggestion(list, text, { text: text.trim(), ...matchFileName(filter, text) }, false, filter)
}

before(() => {
  prepareDB()
  const ins = getDB().prepare("INSERT INTO photos (id, scanRoot, storageKey, rawKey, dateTaken, city, country) VALUES (?, 'D:/Lib', ?, ?, ?, ?, '日本')")
  const add = (id: string, file: string, raw: string | null, day: string, city: string) =>
    ins.run(id, `D:/Lib/${file}`, raw && `D:/Lib/${raw}`, `${day}T03:00:00.000`, city)
  add('both', 'RAW/A1.JPG', 'RAW/A1.ARW', '2025-01-01', '东京')
  add('cr3', 'RAW/A2.cr3', null, '2025-01-02', '东京')
  add('fuji', 'c/A3.RAF', null, '2026-01-03', '京都')
  add('jpg', 'RAW/A4.JPG', null, '2025-01-04', '东京')
  add('draw', 'c/draw.jpg', null, '2025-01-05', '大阪')
})
after(() => home.cleanup())

describe('搜「raw」找到所有 RAW 照片', () => {
  it('按有没有 RAW 文件判断，不看后缀和文件名；总数正确，可以和其他条件一起用', () => {
    assert.deepEqual(ids({ hasRaw: true }), ['both', 'cr3', 'fuji'])
    assert.equal(queryPhotos({ hasRaw: true }).total, 3)
    assert.deepEqual(ids({ hasRaw: true, cities: ['东京'] }), ['both', 'cr3'])
    assert.deepEqual(ids({ hasRaw: true, dateFrom: '2026-01-01' }), ['fuji'])
    assert.deepEqual(ids({ hasRaw: true, fileNames: ['.arw'] }), ['both'])
    assert.throws(() => validateFilter({ hasRaw: false }))
    assert.throws(() => validateFilter({ hasRaw: 'yes' }))
  })

  it('建议里「RAW」排第一（名字带 RAW 的文件夹也在它后面），文件名一行排最后', () => {
    for (const text of ['raw', 'RAW', ' Raw ']) {
      const list = suggest(text)
      assert.deepEqual([list[0].kind, list[0].label, list[0].count], ['格式', 'RAW', 3], text)
      assert.ok(list.some((s) => s.kind === '文件夹' && s.label === 'RAW'))
      const last = list[list.length - 1]
      assert.deepEqual([last.kind, last.path, last.count], ['文件名', 'draw.jpg', 1])
      assert.deepEqual(applySearchSuggestion({ cities: ['东京'] }, list[0], null), { cities: ['东京'], hasRaw: true })
    }
    // 具体后缀照旧走文件名
    assert.deepEqual(suggest('.cr3').map((s) => [s.kind, s.count]), [['文件名', 1]])
    // 张数随其他条件变；选过就不再列
    assert.equal(suggest('raw', { cities: ['东京'] })[0].count, 2)
    assert.ok(!suggest('raw', { hasRaw: true }).some((s) => s.kind === '格式'))
    assert.ok(!suggest('raw', { cities: ['大阪'] }).some((s) => s.kind === '格式'))
  })

  it('各筛选项的张数、没有结果时的建议', () => {
    const f = computeAlbumFacets({ hasRaw: true })
    assert.equal(f.total, 3)
    assert.equal(f.raw, 3)
    assert.deepEqual(f.countries[0].cities!.map((c) => [c.name, c.count]).sort(), [['东京', 2], ['京都', 1], ['大阪', 0]])

    const filter: PhotoFilter = { hasRaw: true, cities: ['大阪'] }
    const zero = computeAlbumFacets(filter)
    assert.equal(zero.total, 0)
    const advice = computeZeroAdvice(filter, zero as any)
    assert.ok(advice.kind === 'one')
    assert.deepEqual(advice.items.map((i) => [i.label, i.count]), [['大阪', 3], ['RAW', 1]])
    for (const i of advice.items) assert.equal(ids(removeCondition(filter, i.dim, i.value)).length, i.count)
  })

  it('图库里没有 RAW 时，建议去掉这个条件', () => {
    const db = getDB()
    db.exec('BEGIN')
    try {
      db.exec("DELETE FROM photos WHERE id IN ('both', 'cr3', 'fuji')")
      const filter: PhotoFilter = { hasRaw: true, cities: ['东京'] }
      const stale = computeAlbumFacets(filter)
      assert.deepEqual(stale.staleValues.map((s) => s.label), ['RAW'])
      assert.deepEqual(removeStaleValues(filter, stale.staleValues as any), { cities: ['东京'] })
    } finally {
      db.exec('ROLLBACK')
    }
  })

  it('网址刷新后还在，移除后网址里也没有；存成相册、命令行用同一个条件', async () => {
    const f: PhotoFilter = { hasRaw: true, cities: ['东京'] }
    const q = encodeFilterQuery(f)
    assert.equal(q.raw, '1')
    assert.equal(filterSignature(decodeFilterQuery(q)), filterSignature(f))
    assert.deepEqual(mergeFilterIntoQuery({ ...q, photo: 'x' }, {}), { photo: 'x' })
    assert.ok(hasDim(f, 'raw') && !isFilterEmpty({ hasRaw: true }))
    assert.deepEqual(removeCondition(f, 'raw'), { cities: ['东京'] })

    const { createAlbum, getAlbum } = await import('../src/services/albums')
    const a = createAlbum({ name: 'RAW 相册', filter: f })
    assert.equal(a.photoCount, 2)
    assert.deepEqual(getAlbum(a.id).filter, f)

    const { buildFilter } = await import('../cli/lib/filters.mjs')
    const { describeFilter } = await import('../cli/lib/format.mjs')
    assert.deepEqual(buildFilter({ raw: true, city: ['东京'] }), f)
    assert.match(describeFilter(f), /有 RAW/)
  })
})
