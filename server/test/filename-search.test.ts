import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { decodeFilterQuery, encodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
import { applySearchSuggestion, withFileNameSuggestion } from '../../web/src/utils/gallerySearch'
import { computeZeroAdvice, removeStaleValues } from '../../web/src/utils/galleryZeroAdvice'
import { filterSignature, removeDim } from '../../web/src/utils/filterSummary'

const home = useTempHome()

describe('按文件名筛选', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const ins = getDB().prepare('INSERT INTO photos (id, scanRoot, storageKey, dateTaken, city) VALUES (?, ?, ?, ?, ?)')
    const add = (id: string, file: string, day: string, city: string) =>
      ins.run(id, 'D:/Lib', `D:/Lib/${file}`, `${day}T03:00:00.000Z`, city)
    add('p1', 'a/DSC_0629.JPG', '2025-01-01', '东京')
    add('p2', 'a/DSC0630.jpg', '2025-01-02', '东京')
    add('p3', 'b/IMG 100% (2).PNG', '2026-01-03', '悉尼')
    add('p4', 'b/海边 日落.heic', '2026-01-04', '悉尼')
    add('p5', 'DSC文件夹/x\\y.jpg', '2026-01-05', '悉尼')
    add('p6', 'DSC文件夹/plain.jpg', '2026-01-06', '悉尼')
  })
  after(() => home.cleanup())

  const ids = async (filter: unknown) => {
    const { queryPhotoIds } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')
    return queryPhotoIds(validateFilter(filter)).ids.sort()
  }

  it('任意一段、不分大小写、扩展名也算；不匹配文件夹名', async () => {
    assert.deepEqual(await ids({ fileNames: ['062'] }), ['p1'])
    assert.deepEqual(await ids({ fileNames: ['dsc'] }), ['p1', 'p2'])
    assert.deepEqual(await ids({ fileNames: ['.png'] }), ['p3'])
    assert.deepEqual(await ids({ fileNames: ['文件夹'] }), [])
  })

  it('% _ \\ 按普通字符匹配，中文、空格、括号正常', async () => {
    assert.deepEqual(await ids({ fileNames: ['DSC_'] }), ['p1'])
    assert.deepEqual(await ids({ fileNames: ['%'] }), ['p3'])
    assert.deepEqual(await ids({ fileNames: ['100% (2)'] }), ['p3'])
    assert.deepEqual(await ids({ fileNames: ['海边 日'] }), ['p4'])
    // 库里的 storageKey 只用正斜杠，反斜杠作分隔符看待
    assert.deepEqual(await ids({ fileNames: ['\\'] }), [])
  })

  it('多个文件名之间是“或者”，与其他条件是“并且”', async () => {
    assert.deepEqual(await ids({ fileNames: ['0629', '海边'] }), ['p1', 'p4'])
    assert.deepEqual(await ids({ fileNames: ['0629', '海边'], cities: ['悉尼'] }), ['p4'])
    assert.deepEqual(await ids({ fileNames: ['dsc'], dateFrom: '2025-01-02' }), ['p2'])
  })

  it('校验：去空白、只差大小写的合并、空串与超长拒绝；旧条件不受影响', async () => {
    const { validateFilter } = await import('../src/services/photoFilter')
    assert.deepEqual(validateFilter({ fileNames: [' Dsc ', 'DSC'] }), { fileNames: ['Dsc'] })
    assert.deepEqual(validateFilter({ fileNames: [] }), {})
    assert.throws(() => validateFilter({ fileNames: ['  '] }))
    assert.throws(() => validateFilter({ fileNames: ['a'.repeat(256)] }))
    assert.deepEqual(validateFilter({ cities: ['悉尼'] }), { cities: ['悉尼'] })
  })

  it('建议里的张数与选中后筛出的张数一致（含已有其他条件）', async () => {
    const { matchFileName } = await import('../src/services/photoQuery')
    for (const base of [{}, { cities: ['东京'] }, { cities: ['悉尼'], dateFrom: '2026-01-04' }]) {
      for (const text of ['dsc', '.jpg', '%', 'zzz']) {
        const m = matchFileName(base, text)
        assert.equal(m.count, (await ids({ ...base, fileNames: [text] })).length, `${JSON.stringify(base)} ${text}`)
      }
    }
    // 口径同分面：不受已选的文件名条件限制
    assert.equal(matchFileName({ fileNames: ['海边'] }, 'dsc').count, 2)
    assert.deepEqual(matchFileName({}, 'dsc').examples, ['DSC_0629.JPG', 'DSC0630.jpg'])
    assert.deepEqual(matchFileName({}, '   '), { count: 0, examples: [] })
  })

  it('分面计数与 0 张建议认得文件名条件', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const f = computeAlbumFacets({ fileNames: ['dsc'] })
    assert.equal(f.total, 2)
    assert.deepEqual(f.countries[0].cities!.map((c) => [c.name, c.count]), [['东京', 2], ['悉尼', 0]])
    assert.equal(f.folders.reduce((n, lib) => n + lib.count, 0), 2)

    const conflict = computeAlbumFacets({ fileNames: ['dsc'], cities: ['悉尼'] })
    assert.equal(conflict.total, 0)
    assert.deepEqual(conflict.zeroHints.map((h) => [h.dim, h.count]).sort(), [['name', 4], ['place', 2]])

    const filter = { fileNames: ['dsc', 'nothing'], cities: ['悉尼'] }
    const stale = computeAlbumFacets(filter)
    assert.deepEqual(stale.staleValues.map((s) => [s.field, s.value]), [['fileNames', 'nothing']])
    assert.equal(computeZeroAdvice(filter, stale as any).kind, 'stale')
    assert.deepEqual(removeStaleValues(filter, stale.staleValues as any), { fileNames: ['dsc'], cities: ['悉尼'] })
  })

  it('存成相册：成员与筛选一致，条件原样读回', async () => {
    const { createAlbum, getAlbum, listAlbums } = await import('../src/services/albums')
    const a = createAlbum({ name: '文件名相册', filter: { fileNames: ['dsc'], cities: ['东京'] } })
    assert.equal(a.photoCount, 2)
    assert.deepEqual(getAlbum(a.id).filter, { cities: ['东京'], fileNames: ['dsc'] })
    assert.equal(listAlbums().length, 1)
  })

  it('网址参数往返；移除条件；建议行固定在最后', () => {
    const f = { fileNames: ['DSC_', '100% (2)', '海边 日落'] }
    assert.equal(filterSignature(decodeFilterQuery(encodeFilterQuery(f))), filterSignature(f))
    assert.deepEqual(decodeFilterQuery({ file: ['a', 'A', 'x'.repeat(256)] }), { fileNames: ['a'] })
    assert.deepEqual(removeDim(f, 'name'), {})

    const other = { id: 'year:2024', dim: 'date', kind: '年', label: '2024 年', count: 1, matchKey: '2024', payload: { type: 'date', range: { from: '2024-01-01', to: '2024-12-31' } } } as const
    const match = { text: '2024', count: 3, examples: ['a2024.jpg', 'b2024.jpg'] }
    const list = withFileNameSuggestion([other as any], ' 2024 ', match, false, {})
    assert.deepEqual(list.map((s) => s.kind), ['年', '文件名'])
    assert.equal(list[1].count, 3)
    assert.equal(list[1].path, 'a2024.jpg、b2024.jpg …')
    assert.deepEqual(applySearchSuggestion({ fileNames: ['x'] }, list[1], null), { fileNames: ['x', '2024'] })
    // 结果没回来时不带张数；没有匹配或已经选过就不列
    assert.equal(withFileNameSuggestion([], '20245', match, true, {})[0].count, undefined)
    assert.equal(withFileNameSuggestion([], '2024', { ...match, count: 0 }, false, {}).length, 0)
    assert.equal(withFileNameSuggestion([], '2024', match, false, { fileNames: ['2024'] }).length, 0)
  })
})
