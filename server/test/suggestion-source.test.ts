import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库路径才会指向临时库
const { wallFromDate } = await import('../src/services/days')
const { getDB, prepareDB, setSetting } = await import('../src/db')
const { createAlbum, deleteAlbum, getAlbum, parseSourcePresetIds, updateAlbum } = await import('../src/services/albums')
const { confirmDraft, mergeDrafts, querySuggestions } = await import('../src/services/suggestions')

type Q = ReturnType<typeof querySuggestions>
const group = (q: Q, presetId: string) => q.groups.find((g) => g.preset.id === presetId)!

/**
 * 造一次“五天的上海苏州旅行，其中一天在展馆里拍了一批密集的漫展照片”：
 * - 旅行：5 月 1–5 日在上海（地点组 1）和苏州（地点组 2），每天 8 张；常驻地设为杭州；
 * - 漫展：5 月 3 日 10:00 起在展馆（地点组 3）连拍 40 张，3 小时内很密；
 *   这些照片同时也属于旅行的第 3 天，所以旅行相册会 100% 盖住漫展建议（旧规则下漫展建议因此消失）。
 */
function seed() {
  prepareDB()
  const db = getDB()
  const g = db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng) VALUES (?, ?, ?, ?, ?)')
  g.run(1, 31.23, 121.47, 31.23, 121.47) // 上海市区
  g.run(2, 31.3, 120.59, 31.3, 120.59) // 苏州
  g.run(3, 31.19, 121.3, 31.19, 121.3) // 展馆
  const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, placeGroupId, isEdited) VALUES (?, ?, ?, ?, 0)')
  const at = (day: number, h: number, m = 0) => wallFromDate(new Date(2026, 4, day, h, m))
  for (let d = 1; d <= 5; d++) {
    for (let i = 0; i < 8; i++) {
      const suzhou = d >= 4
      ins.run(`trip-${d}-${i}`, at(d, 9 + i), suzhou ? '苏州' : '上海', suzhou ? 2 : 1)
    }
  }
  for (let i = 0; i < 40; i++) ins.run(`expo-${i}`, at(3, 10, i * 3), '上海', 3)
  setSetting('residenceCities', JSON.stringify(['杭州']))
}

function clearAlbums() {
  getDB().prepare('DELETE FROM albums').run()
}

describe('建议按预设判断是否已收', () => {
  before(seed)
  after(() => home.cleanup())

  it('没有相册时旅行和展会各给出一条建议', () => {
    clearAlbums()
    const q = querySuggestions({})
    assert.equal(group(q, 'trip').drafts.length, 1)
    assert.equal(group(q, 'event').drafts.length, 1)
    assert.equal(group(q, 'event').drafts[0].photoCount, 40)
  })

  it('按日匹配包含首尾当天所有照片，不带入相邻的常驻地日期或无日期照片', () => {
    clearAlbums()
    const db = getDB()
    db.exec(`INSERT INTO photos (id, dateTaken, city) VALUES
      ('home-before', '2026-04-30T23:59:59.999', '杭州'),
      ('home-after', '2026-05-06T00:00:00.000', '杭州'),
      ('undated', NULL, '上海')`)
    try {
      const [trip] = group(querySuggestions({}), 'trip').drafts
      assert.deepEqual([trip.dateFrom, trip.dateTo, trip.photoCount], ['2026-05-01', '2026-05-05', 80])
    } finally {
      db.exec("DELETE FROM photos WHERE id IN ('home-before', 'home-after', 'undated')")
    }
  })

  it('识别依据不重复日期和张数；只看成片时写出计入的成片数', () => {
    clearAlbums()
    const reasonOf = (presetId: string, overrides?: object) => group(querySuggestions({ presetId, overrides }), presetId).drafts[0].reason
    assert.equal(reasonOf('trip'), '按「多日旅行」识别：在常驻地以外 5 天，其中 5 天以外地照片为主')
    assert.equal(reasonOf('trip', { awayOnly: false }), '按「多日旅行」识别：5 天都有照片')
    assert.match(reasonOf('event'), /^按「展会活动」识别：1 天内照片集中在同一个地点，\d+ 小时内最多拍了 40 张$/)

    const mark = getDB().prepare("UPDATE photos SET isEdited = ? WHERE id LIKE 'trip-%-0' OR id LIKE 'trip-%-1'")
    mark.run(1)
    try {
      assert.match(reasonOf('trip', { editedOnly: true, minPhotos: 5 }), /，共 10 张成片$/)
    } finally {
      mark.run(0)
    }
  })

  it('确认旅行建议后记下来源，漫展建议照常出现，旅行建议自己被盖住', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    const { album } = confirmDraft({ draftId: trip.draftId }) as { album: ReturnType<typeof getAlbum> }
    assert.deepEqual(album.sourcePresetIds, ['trip'])

    const q = querySuggestions({})
    assert.equal(group(q, 'trip').drafts.length, 0)
    assert.equal(group(q, 'trip').hidden.coveredByAlbums, 1)
    assert.equal(group(q, 'event').drafts.length, 1)
    assert.equal(group(q, 'event').hidden.coveredByAlbums, 0)
    assert.equal(group(q, 'event').drafts[0].coveredBy, null)
  })

  it('再确认漫展建议，两本相册各自只盖住自己的预设', () => {
    const q0 = querySuggestions({})
    const { album } = confirmDraft({ draftId: group(q0, 'event').drafts[0].draftId }) as { album: ReturnType<typeof getAlbum> }
    assert.deepEqual(album.sourcePresetIds, ['event'])
    const q = querySuggestions({})
    assert.equal(group(q, 'trip').drafts.length, 0)
    assert.equal(group(q, 'event').drafts.length, 0)
    assert.equal(group(q, 'event').hidden.coveredByAlbums, 1)
    // 删掉漫展相册，漫展建议回到列表，旅行建议仍被旅行相册盖住
    deleteAlbum(album.id)
    const q2 = querySuggestions({})
    assert.equal(group(q2, 'event').drafts.length, 1)
    assert.equal(group(q2, 'trip').drafts.length, 0)
  })

  it('来源为空的相册（手动建的 / 拆分复制的）盖住任何预设的建议', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    const manual = createAlbum({ name: '手动建的旅行', filter: trip.suggestedFilter })
    assert.equal(manual.sourcePresetIds, null)
    const q = querySuggestions({})
    assert.equal(group(q, 'trip').drafts.length, 0)
    assert.equal(group(q, 'event').drafts.length, 0) // 旧规则：漫展照片都在这本相册里
    assert.equal(group(q, 'event').hidden.coveredByAlbums, 1)
    // 删除后都回来
    deleteAlbum(manual.id)
    const q2 = querySuggestions({})
    assert.equal(group(q2, 'trip').drafts.length, 1)
    assert.equal(group(q2, 'event').drafts.length, 1)
  })

  it('来源字段损坏或为空数组的相册按来源为空处理', () => {
    assert.equal(parseSourcePresetIds(null), null)
    assert.equal(parseSourcePresetIds(''), null)
    assert.equal(parseSourcePresetIds('[]'), null)
    assert.equal(parseSourcePresetIds('{"a":1}'), null)
    assert.equal(parseSourcePresetIds('not json'), null)
    assert.deepEqual(parseSourcePresetIds('["trip",1,"event"]'), ['trip', 'event'])

    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    const a = createAlbum({ name: '坏来源', filter: trip.suggestedFilter })
    getDB().prepare('UPDATE albums SET sourcePresetIds = ? WHERE id = ?').run('not json', a.id)
    assert.equal(group(querySuggestions({}), 'event').drafts.length, 0)
    clearAlbums()
  })

  it('合并建议：来源是几条建议预设的并集，仍能盖住组成它的建议', () => {
    clearAlbums()
    const q = querySuggestions({})
    const ids = [group(q, 'trip').drafts[0].draftId, group(q, 'event').drafts[0].draftId]
    const { album } = mergeDrafts({ draftIds: ids, name: '上海苏州之行' }) as { album: ReturnType<typeof getAlbum> }
    assert.deepEqual(album.sourcePresetIds, ['event', 'trip'])
    const q2 = querySuggestions({})
    assert.equal(group(q2, 'trip').drafts.length, 0)
    assert.equal(group(q2, 'event').drafts.length, 0)
    assert.equal(group(q2, 'trip').hidden.coveredByAlbums, 1)
    assert.equal(group(q2, 'event').hidden.coveredByAlbums, 1)
    clearAlbums()
  })

  it('确认时 dryRun 不建相册', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    confirmDraft({ draftId: trip.draftId, dryRun: true })
    assert.equal((getDB().prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n, 0)
  })

  it('修改相册（PATCH）不改来源，也不能通过接口写来源', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    const { album } = confirmDraft({ draftId: trip.draftId }) as { album: ReturnType<typeof getAlbum> }
    // 改名称、说明、收纳范围
    const after = updateAlbum(album.id, { name: '新名字', description: '说明', filter: { dateFrom: '2026-05-01', dateTo: '2026-05-03' } })
    assert.deepEqual(after.sourcePresetIds, ['trip'])
    assert.deepEqual(getAlbum(album.id).sourcePresetIds, ['trip'])
    // 清除收纳范围也不影响
    assert.deepEqual(updateAlbum(album.id, { filter: null }).sourcePresetIds, ['trip'])
    // 来源为空的相册改完仍然为空
    const manual = createAlbum({ name: '手动' })
    assert.equal(updateAlbum(manual.id, { name: '手动 2', filter: { dateFrom: '2026-05-01' } }).sourcePresetIds, null)
    // 接口不认这个字段
    assert.throws(() => updateAlbum(album.id, { sourcePresetIds: [] }), /不认识的字段/)
    assert.throws(() => createAlbum({ name: 'x', sourcePresetIds: ['trip'] }), /不认识的字段/)
    clearAlbums()
  })
})
