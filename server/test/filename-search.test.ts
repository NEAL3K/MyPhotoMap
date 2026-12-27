import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { decodeFilterQuery, encodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
import { applySearchSuggestion, withFileNameSuggestion } from '../../web/src/utils/gallerySearch'
import { computeZeroAdvice, removeStaleValues } from '../../web/src/utils/galleryZeroAdvice'
import { filterSignature, removeCondition, removeDim } from '../../web/src/utils/filterSummary'

const home = useTempHome()

describe('按文件名筛选', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const ins = getDB().prepare('INSERT INTO photos (id, scanRoot, storageKey, dateTaken, city) VALUES (?, ?, ?, ?, ?)')
    const add = (id: string, file: string, day: string, city: string) =>
      ins.run(id, 'D:/Lib', `D:/Lib/${file}`, `${day}T03:00:00.000`, city)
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

  it('几个文件名条件要全部符合、顺序无关，与其他条件是“并且”', async () => {
    assert.deepEqual(await ids({ fileNames: ['dsc', '.jpg'] }), ['p1', 'p2'])
    assert.deepEqual(await ids({ fileNames: ['.jpg', 'dsc'] }), ['p1', 'p2'])
    assert.deepEqual(await ids({ fileNames: ['dsc', '_', '29'] }), ['p1'])
    assert.deepEqual(await ids({ fileNames: ['0629', '海边'] }), [])
    assert.deepEqual(await ids({ fileNames: ['海边', '.heic'], cities: ['悉尼'] }), ['p4'])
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

  it('建议里的张数与选中后筛出的张数一致（含已有文件名和其他条件）', async () => {
    const { matchFileName } = await import('../src/services/photoQuery')
    for (const base of [{}, { fileNames: ['dsc'] }, { fileNames: ['.jpg'], cities: ['东京'] }, { cities: ['东京'] }, { cities: ['悉尼'], dateFrom: '2026-01-04' }]) {
      for (const text of ['dsc', '.jpg', '%', 'zzz']) {
        const m = matchFileName(base, text)
        const selected = { ...base, fileNames: [...((base as { fileNames?: string[] }).fileNames ?? []), text] }
        assert.equal(m.count, (await ids(selected)).length, `${JSON.stringify(base)} ${text}`)
      }
    }
    // 加上后一张不剩：张数为 0，界面就不列这一行
    const none = matchFileName({ fileNames: ['海边'] }, 'dsc')
    assert.deepEqual(none, { count: 0, examples: [] })
    assert.equal(withFileNameSuggestion([], 'dsc', { text: 'dsc', ...none }, false, { fileNames: ['海边'] }).length, 0)
    // 例子也从加上后的结果里取
    assert.deepEqual(matchFileName({ fileNames: ['_'] }, 'dsc').examples, ['DSC_0629.JPG'])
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

  it('几个文件名条件互相卡住时，建议去掉其中某一个', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const two = { fileNames: ['dsc', '海边'] }
    const f = computeAlbumFacets(two)
    assert.equal(f.total, 0)
    assert.equal(f.staleValues.length, 0)
    assert.deepEqual(f.zeroHints.map((h) => [h.dim, h.value, h.count]), [['name', '海边', 2], ['name', 'dsc', 1]])
    const advice = computeZeroAdvice(two, f as any)
    assert.ok(advice.kind === 'one')
    assert.deepEqual(advice.items.map((i) => [i.label, i.count]), [['文件名含 海边', 2], ['文件名含 dsc', 1]])
    for (const i of advice.items) assert.equal((await ids(removeCondition(two, i.dim, i.value))).length, i.count)

    // 文件名和其他维度一起卡住
    const mixed = computeAlbumFacets({ fileNames: ['dsc', '.jpg'], cities: ['悉尼'] })
    assert.deepEqual(mixed.zeroHints.map((h) => [h.dim, h.value, h.count]), [['place', undefined, 2], ['name', 'dsc', 2]])

    // 去掉任何一项都是 0：给出同时去掉哪两项，张数与去掉后一致
    const three = { fileNames: ['0629', '海边', '100%'] }
    const g = computeAlbumFacets(three)
    assert.equal(g.zeroHints.length, 0)
    assert.equal(g.zeroPairHints.length, 3)
    for (const h of g.zeroPairHints) {
      const rest = removeCondition(removeCondition(three, h.dims[0], h.values![0]), h.dims[1], h.values![1])
      assert.equal((await ids(rest)).length, h.count)
    }
  })

  it('存成相册：成员与筛选一致，条件原样读回', async () => {
    const { createAlbum, getAlbum, listAlbums } = await import('../src/services/albums')
    const a = createAlbum({ name: '文件名相册', filter: { fileNames: ['dsc'], cities: ['东京'] } })
    assert.equal(a.photoCount, 2)
    assert.deepEqual(getAlbum(a.id).filter, { cities: ['东京'], fileNames: ['dsc'] })
    assert.equal(listAlbums().length, 1)
    const b = createAlbum({ name: '两个文件名', filter: { fileNames: ['.jpg', '0630'] } })
    assert.equal(b.photoCount, 1)
    assert.equal(b.photoCount, (await ids(getAlbum(b.id).filter)).length)
  })

  it('同时有 JPG 和 RAW：两个文件名任意一个符合就算，只出现一次，不匹配 RAW 的文件夹名', async () => {
    const { getDB } = await import('../src/db')
    const { matchFileName, queryPhotos } = await import('../src/services/photoQuery')
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const { createAlbum } = await import('../src/services/albums')
    const ins = getDB().prepare('INSERT INTO photos (id, scanRoot, storageKey, rawKey, dateTaken) VALUES (?, ?, ?, ?, ?)')
    const add = (id: string, file: string, raw: string | null) =>
      ins.run(id, 'D:/Lib', `D:/Lib/${file}`, raw && `D:/Lib/${raw}`, '2024-01-01T03:00:00.000')
    add('r1', '旅行raw夹/QX01234.JPG', '旅行raw夹/QX01234.ARW')
    add('r2', 'c/QX05678.ARW', null)
    add('r3', 'c/QX09999.JPG', null)
    try {
      const cases: [string, string[]][] = [
        ['QX01234', ['r1']],
        ['QX01234.JPG', ['r1']],
        ['qx01234.jpg', ['r1']],
        ['QX01234.ARW', ['r1']],
        ['qx01234.arw', ['r1']],
        ['.ARW', ['r1', 'r2']],
        ['.arw', ['r1', 'r2']],
        ['QX', ['r1', 'r2', 'r3']],
        ['QX05678.ARW', ['r2']],
        ['QX05678.JPG', []],
        ['QX09999.ARW', []],
        ['旅行raw夹', []],
      ]
      for (const [text, want] of cases) {
        const filter = { fileNames: [text] }
        assert.deepEqual(await ids(filter), want, text)
        const page = queryPhotos(filter)
        assert.deepEqual([page.total, page.photos.length], [want.length, want.length], text)
        assert.equal(matchFileName({}, text).count, want.length, text)
        assert.equal(computeAlbumFacets(filter).total, want.length, text)
      }
      // 几个条件可以分别符合 JPG 和 RAW；和其他条件仍是“并且”
      assert.deepEqual(await ids({ fileNames: ['.jpg', '.arw'] }), ['r1'])
      assert.deepEqual(await ids({ fileNames: ['.arw'], dateFrom: '2025-01-01' }), [])
      // 例子写符合的那个文件名
      assert.deepEqual(matchFileName({}, ' QX01234.arw ').examples, ['QX01234.ARW'])
      assert.deepEqual(matchFileName({}, 'QX01234').examples, ['QX01234.JPG'])
      assert.equal(createAlbum({ name: 'RAW 文件名', filter: { fileNames: ['.arw'] } }).photoCount, 2)
      // 只按文件名搜索时不读整行
      const plan = getDB()
        .prepare("EXPLAIN QUERY PLAN SELECT p.storageKey, p.rawKey FROM photos p WHERE file_name_contains(p.storageKey, p.rawKey, 'x') = 1 ORDER BY p.storageKey DESC")
        .all() as { detail: string }[]
      assert.match(plan.map((r) => r.detail).join(), /COVERING INDEX idx_photos_fileNames/)
    } finally {
      getDB().prepare("DELETE FROM photos WHERE id IN ('r1', 'r2', 'r3')").run()
    }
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
