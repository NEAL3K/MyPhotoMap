import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

const { wallFromDate } = await import('../src/services/days')
const { getDB, prepareDB, setSetting } = await import('../src/db')
const { deleteAlbum, getAlbum } = await import('../src/services/albums')
const { batchConfirmDrafts, querySuggestions } = await import('../src/services/suggestions')

type Q = ReturnType<typeof querySuggestions>
const group = (q: Q, presetId: string) => q.groups.find((g) => g.preset.id === presetId)!

function seed() {
  prepareDB()
  const db = getDB()
  const g = db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng) VALUES (?, ?, ?, ?, ?)')
  g.run(1, 31.23, 121.47, 31.23, 121.47) // 上海市区
  g.run(2, 31.19, 121.3, 31.19, 121.3) // 展馆
  g.run(3, 30.27, 120.15, 30.27, 120.15) // 杭州西湖
  const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, placeGroupId, isEdited) VALUES (?, ?, ?, ?, 0)')
  const at = (m: number, day: number, h: number, min = 0) => wallFromDate(new Date(2026, m, day, h, min))

  // 5 月旅行 + 展会（上海）
  for (let d = 1; d <= 5; d++) {
    for (let i = 0; i < 8; i++) ins.run(`trip1-${d}-${i}`, at(4, d, 9 + i), '上海', 1)
  }
  for (let i = 0; i < 40; i++) ins.run(`expo-${i}`, at(4, 3, 10, i * 3), '上海', 2)

  // 6 月旅行（成都）
  for (let d = 10; d <= 12; d++) {
    for (let i = 0; i < 10; i++) ins.run(`trip2-${d}-${i}`, at(5, d, 9 + i), '成都', 3)
  }

  setSetting('residenceCities', JSON.stringify(['北京']))
}

function clearAlbums() {
  getDB().prepare('DELETE FROM albums').run()
}

describe('批量收入建议', () => {
  before(seed)
  after(() => home.cleanup())

  it('跨预设批量收入：单事务各建一本，各自记下正确的来源预设，并支持去重', () => {
    clearAlbums()
    const q = querySuggestions({})
    const trips = group(q, 'trip').drafts
    const events = group(q, 'event').drafts
    assert.equal(trips.length, 2)
    assert.equal(events.length, 1)

    const res = batchConfirmDrafts({
      items: [
        { draftId: trips[0].draftId, presetId: 'trip' },
        { draftId: trips[0].draftId, presetId: 'trip' }, // 重复项应去重
        { draftId: trips[1].draftId, presetId: 'trip' },
        { draftId: events[0].draftId, presetId: 'event' },
      ],
    })
    assert.ok(!('dryRun' in res))
    assert.equal(res.items.length, 3)

    const a0 = getAlbum(res.items[0].album.id)
    const a1 = getAlbum(res.items[1].album.id)
    const a2 = getAlbum(res.items[2].album.id)
    assert.deepEqual(a0.sourcePresetIds, ['trip'])
    assert.deepEqual(a1.sourcePresetIds, ['trip'])
    assert.deepEqual(a2.sourcePresetIds, ['event'])
    assert.equal(a0.name, trips[0].title)
    assert.equal(a2.name, events[0].title)

    const q2 = querySuggestions({})
    assert.equal(group(q2, 'trip').drafts.length, 0)
    assert.equal(group(q2, 'event').drafts.length, 0)

    // 模拟撤销：删除新建相册后建议回到列表
    for (const item of res.items) deleteAlbum(item.album.id)
    const q3 = querySuggestions({})
    assert.equal(group(q3, 'trip').drafts.length, 2)
    assert.equal(group(q3, 'event').drafts.length, 1)
  })

  it('dryRun 不建相册', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    const res = batchConfirmDrafts({ items: [{ draftId: trip.draftId, presetId: 'trip' }], dryRun: true })
    assert.ok('dryRun' in res && res.dryRun)
    assert.equal(res.items.length, 1)
    assert.equal(res.items[0].wouldCreate.name, trip.title)
    assert.equal((getDB().prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n, 0)
  })

  it('任意一条草稿不存在时整批不写入', () => {
    clearAlbums()
    const trip = group(querySuggestions({}), 'trip').drafts[0]
    assert.throws(
      () =>
        batchConfirmDrafts({
          items: [
            { draftId: trip.draftId, presetId: 'trip' },
            { draftId: '0000000000', presetId: 'trip' },
          ],
        }),
      /找不到草稿/,
    )
    assert.equal((getDB().prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n, 0)
  })

  it('支持各条自带不同的临时覆盖参数（overrides）', () => {
    clearAlbums()
    // 用临时参数 minDays: 4 只筛出 5 月 5 天那次旅行，同时用另一个预设的原参数收入展会
    const qOv = querySuggestions({ presetId: 'trip', overrides: { minDays: 4 } })
    const qBase = querySuggestions({ presetId: 'event' })
    assert.equal(qOv.groups[0].drafts.length, 1)
    const tripDraft = qOv.groups[0].drafts[0]
    const eventDraft = qBase.groups[0].drafts[0]

    const res = batchConfirmDrafts({
      items: [
        { draftId: tripDraft.draftId, presetId: 'trip', overrides: { minDays: 4 } },
        { draftId: eventDraft.draftId, presetId: 'event' },
      ],
    })
    assert.ok(!('dryRun' in res))
    assert.equal(res.items.length, 2)
    assert.equal(res.items[0].album.name, tripDraft.title)
    assert.equal(res.items[1].album.name, eventDraft.title)
    clearAlbums()
  })

  it('参数校验', () => {
    assert.throws(() => batchConfirmDrafts({ items: [] }), /非空数组/)
    assert.throws(() => batchConfirmDrafts({ items: [{ draftId: '0000000000', bad: 1 }] }), /不认识的字段/)
    assert.throws(() => batchConfirmDrafts({ items: [{ draftId: '0000000000', name: '  ' }] }), /不能为空/)
  })
})
