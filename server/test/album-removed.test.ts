import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库路径才会指向临时库
const { getDB, prepareDB } = await import('../src/db')
const { addPhotos, createAlbum, getAlbum, listAlbumPhotos, listRemovedPhotos, removePhotos, resetPhotos, updateAlbum } = await import('../src/services/albums')
const { splitPhotos } = await import('../src/services/albumMoves')

prepareDB()
const db = getDB()
const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, isEdited, thumbnailUrl) VALUES (?, ?, ?, ?, ?)')
// p1–p3：1 月 1 日 东京；p4–p5：1 月 2 日 京都；p6：无日期 大阪
ins.run('p1', '2025-01-01T10:00:00.000Z', '东京', 1, '/t/p1')
ins.run('p2', '2025-01-01T11:00:00.000Z', '东京', 0, '/t/p2')
ins.run('p3', '2025-01-01T12:00:00.000Z', '东京', 1, '/t/p3')
ins.run('p4', '2025-01-02T10:00:00.000Z', '京都', 1, '/t/p4')
ins.run('p5', '2025-01-02T11:00:00.000Z', '京都', 0, '/t/p5')
ins.run('p6', null, '大阪', 0, '/t/p6')

const memberIds = (albumId: number) => listAlbumPhotos(albumId, { limit: 100 }).photos.map((p) => p.id).sort()
const modeOf = (albumId: number, photoId: string) =>
  (db.prepare('SELECT mode FROM album_photos WHERE albumId = ? AND photoId = ?').get(albumId, photoId) as { mode: number } | undefined)?.mode ?? null

beforeEach(() => {
  db.exec('DELETE FROM album_moves; DELETE FROM album_photos; DELETE FROM albums')
})
after(() => home.cleanup())

describe('listRemovedPhotos（列出被移出的照片）', () => {
  it('按筛选条件相册：返回 removedAt、分页、排序，以及 matchesFilter 准确反映当前条件', () => {
    const a = createAlbum({ name: '东京', filter: { cities: ['东京'] } })
    addPhotos(a.id, { ids: ['p4'] }) // 手动加入的京都照片
    removePhotos(a.id, { ids: ['p1', 'p2', 'p4', 'p6'] }) // p1/p2 符合条件，p4/p6 不符合条件

    assert.equal(getAlbum(a.id).manualRemovedCount, 4)

    const all = listRemovedPhotos(a.id)
    assert.equal(all.total, 4)
    // 默认按拍摄时间正序，无日期的排最后
    assert.deepEqual(
      all.photos.map((p) => p.id),
      ['p1', 'p2', 'p4', 'p6'],
    )
    assert.deepEqual(
      all.photos.map((p) => p.matchesFilter),
      [true, true, false, false],
    )
    for (const p of all.photos) assert.ok(typeof p.removedAt === 'string' && p.removedAt.length > 0)

    // 倒序 + 分页
    const page = listRemovedPhotos(a.id, { limit: 2, offset: 1, order: 'desc' })
    assert.equal(page.total, 4)
    assert.deepEqual(
      page.photos.map((p) => p.id),
      ['p2', 'p1'],
    )

    // 改筛选条件后 matchesFilter 实时更新（例如改成京都）
    updateAlbum(a.id, { filter: { cities: ['京都'] } })
    const afterUpdate = listRemovedPhotos(a.id)
    assert.deepEqual(
      afterUpdate.photos.map((p) => [p.id, p.matchesFilter]),
      [
        ['p1', false],
        ['p2', false],
        ['p4', true],
        ['p6', false],
      ],
    )
  })

  it('无筛选条件（固定成员相册）：removePhotos 同样会留下 mode = -1，matchesFilter 恒为 false', () => {
    const a = createAlbum({ name: '固定' })
    addPhotos(a.id, { ids: ['p1', 'p2', 'p3'] })
    removePhotos(a.id, { ids: ['p2'] })

    assert.equal(modeOf(a.id, 'p2'), -1)
    assert.equal(getAlbum(a.id).manualRemovedCount, 1)
    assert.deepEqual(memberIds(a.id), ['p1', 'p3'])

    const removed = listRemovedPhotos(a.id)
    assert.equal(removed.total, 1)
    assert.equal(removed.photos[0].id, 'p2')
    assert.equal(removed.photos[0].matchesFilter, false)
  })

  it('拆分 move 移走的照片同样出现在 listRemovedPhotos 里；不存在的相册报 404', () => {
    const a = createAlbum({ name: '源', filter: { cities: ['东京'] } })
    const b = createAlbum({ name: '目标' })
    splitPhotos(a.id, { ids: ['p3'], action: 'move', to: b.id })

    const removed = listRemovedPhotos(a.id)
    assert.equal(removed.total, 1)
    assert.equal(removed.photos[0].id, 'p3')
    assert.equal(removed.photos[0].matchesFilter, true)

    assert.throws(() => listRemovedPhotos(99999), (e: any) => e.status === 404)
  })

  it('photos 表里已删除的移出记录不会导致报错，total 只计仍在库里的照片', () => {
    const a = createAlbum({ name: '东京', filter: { cities: ['东京'] } })
    db.prepare('INSERT INTO album_photos (albumId, photoId, mode, addedAt) VALUES (?, ?, -1, ?)').run(a.id, 'gone-id', '2025-01-03T00:00:00.000Z')
    removePhotos(a.id, { ids: ['p1'] })

    assert.equal(getAlbum(a.id).manualRemovedCount, 2)
    const removed = listRemovedPhotos(a.id)
    assert.equal(removed.total, 1)
    assert.deepEqual(
      removed.photos.map((p) => p.id),
      ['p1'],
    )
  })
})

describe('放回被移出的照片（两种场景）', () => {
  it('按条件相册调 reset：符合条件的回到相册，不符合的不回来，两者的移出记录都清掉', () => {
    const a = createAlbum({ name: '东京', filter: { cities: ['东京'] } })
    removePhotos(a.id, { ids: ['p1', 'p4'] }) // p1 符合条件，p4 不符合条件
    assert.deepEqual(memberIds(a.id), ['p2', 'p3'])
    assert.equal(listRemovedPhotos(a.id).total, 2)

    const r = resetPhotos(a.id, { ids: ['p1', 'p4'] })
    assert.equal(r.reset, 2)
    assert.equal(modeOf(a.id, 'p1'), null)
    assert.equal(modeOf(a.id, 'p4'), null)
    assert.equal(getAlbum(a.id).manualRemovedCount, 0)
    assert.equal(listRemovedPhotos(a.id).total, 0)
    assert.deepEqual(memberIds(a.id), ['p1', 'p2', 'p3']) // p1 回来，p4 不回来
  })

  it('固定成员相册放回调 addPhotos：写回 mode = 1，照片真正回到相册并清掉移出记录', () => {
    const a = createAlbum({ name: '固定' })
    addPhotos(a.id, { ids: ['p1', 'p2'] })
    removePhotos(a.id, { ids: ['p2'] })
    assert.equal(modeOf(a.id, 'p2'), -1)
    assert.deepEqual(memberIds(a.id), ['p1'])

    const r = addPhotos(a.id, { ids: ['p2'] })
    assert.equal(r.changed, 1)
    assert.equal(modeOf(a.id, 'p2'), 1)
    assert.equal(getAlbum(a.id).manualRemovedCount, 0)
    assert.equal(listRemovedPhotos(a.id).total, 0)
    assert.deepEqual(memberIds(a.id), ['p1', 'p2'])
  })
})
