import assert from 'node:assert/strict'
import { after, before, it } from 'node:test'
import { useTempHome } from './helpers'
import { DIM_ORDER, filterSignature, hasDim, isFilterEmpty, removeCondition, toggleEdited } from '../../web/src/utils/filterSummary'
import { decodeFilterQuery, encodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import { computeZeroAdvice } from '../../web/src/utils/galleryZeroAdvice'
import type { PhotoFilter } from '../../web/src/utils/suggestionsApi'

const home = useTempHome()
const { prepareDB, getDB } = await import('../src/db')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { queryPhotoIds } = await import('../src/services/photoQuery')
const { validateFilter } = await import('../src/services/photoFilter')
const ids = (filter: PhotoFilter) => queryPhotoIds(validateFilter(filter)).ids.sort()

before(() => {
  prepareDB()
  const insert = getDB().prepare(`INSERT INTO photos
    (id, storageKey, rawKey, isEdited, portfolioPick, aspectRatio, dateTaken)
    VALUES (?, ?, ?, ?, ?, ?, '2025-01-01T12:00:00.000')`)
  insert.run('auto', 'A.jpg', null, 1, null, 1.5)
  insert.run('manual', 'B.jpg', null, 0, 1, 1)
  insert.run('excluded', 'C.jpg', null, 1, -1, 1.5)
  insert.run('pair', 'D.jpg', 'D.ARW', null, null, 0.75)
  insert.run('pano', 'E-pano.jpg', null, 0, null, 3)
})
after(() => home.cleanup())

it('画廊成片和非成片共用一项，直接切换，再点取消，保留其他条件', () => {
  const base = { hasRaw: true }
  const yes = toggleEdited(base, true)
  const no = toggleEdited(yes, false)
  assert.deepEqual(yes, { hasRaw: true, edited: true })
  assert.deepEqual(no, { hasRaw: true, edited: false })
  assert.deepEqual(toggleEdited(no, true), yes)
  assert.deepEqual(toggleEdited(yes, true), base)
  assert.deepEqual(toggleEdited(no, false), base)
  assert.deepEqual(removeCondition(no, 'edited'), base)
  for (const f of [yes, no]) assert.deepEqual(DIM_ORDER.filter(d => hasDim(f, d)), ['edited', 'raw'])
  assert.equal(hasDim(base, 'edited'), false)
  assert.equal(isFilterEmpty({ edited: false }), false)
  assert.equal(isFilterEmpty(toggleEdited({ edited: false }, false)), true)
})

it('网址、旧相册条件和命令行保留 false，清空时才移除该字段', async () => {
  const { createAlbum, getAlbum } = await import('../src/services/albums')
  const { buildFilter } = await import('../cli/lib/filters.mjs')
  const no = { edited: false }
  assert.deepEqual(encodeFilterQuery(no), { edited: '0' })
  for (const edited of ['0', 'false']) assert.deepEqual(decodeFilterQuery({ edited }), no)
  for (const edited of ['1', 'true']) assert.deepEqual(decodeFilterQuery({ edited }), { edited: true })
  assert.deepEqual(mergeFilterIntoQuery({ edited: '0', photo: 'pair' }, {}), { photo: 'pair' })
  assert.equal(new Set([{}, no, { edited: true }].map(filterSignature)).size, 3)
  assert.deepEqual(buildFilter({ 'not-edited': true }), no)
  const album = createAlbum({ name: '非成片', filter: no })
  assert.equal(album.photoCount, 3)
  assert.deepEqual(getAlbum(album.id).filter, no)
})

it('查询和计数遵循成片标记，缺失标记、手动排除、全景与同名 RAW 不重复计算', () => {
  assert.equal(ids({}).length, 5)
  assert.deepEqual(ids({ edited: true }), ['auto', 'manual'])
  const no = { edited: false }
  assert.deepEqual(ids(no), ['excluded', 'pair', 'pano'])
  assert.deepEqual(ids({ ...no, orientations: ['landscape'] }), ['excluded', 'pano'])
  assert.deepEqual(ids({ ...no, hasRaw: true, fileNames: ['.arw'] }), ['pair'])
  assert.deepEqual(computeAlbumFacets(no).edited, { yes: 2, no: 3 })
  assert.deepEqual(computeAlbumFacets({ ...no, hasRaw: true }).edited, { yes: 0, no: 1 })
})

it('零结果建议写明实际要移除的成片条件，移除后张数与建议一致', () => {
  for (const f of [{ edited: false, fileNames: ['A.jpg'] }, { edited: true, hasRaw: true }]) {
    const facets = computeAlbumFacets(f)
    assert.equal(facets.total, 0)
    const advice = computeZeroAdvice(f, facets)
    assert.ok(advice.kind === 'one')
    const hint = advice.items.find(i => i.dim === 'edited')
    assert.ok(hint)
    assert.equal(hint.label, f.edited ? '成片' : '非成片')
    assert.equal(facets.zeroHints.find(i => i.dim === 'edited')?.count, hint.count)
    assert.equal(hint.count, ids(removeCondition(f, hint.dim)).length)
  }
})
