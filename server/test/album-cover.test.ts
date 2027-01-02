import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库路径才会指向临时库
const { getDB, prepareDB } = await import('../src/db')
const { addPhotos, backdropSample, wallThumbnails, createAlbum, getAlbum, previewCover, previewFilter, previewFilterPage, removePhotos, updateAlbum } = await import('../src/services/albums')

prepareDB()
const db = getDB()
const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, isEdited, thumbnailUrl) VALUES (?, ?, ?, ?, ?)')
ins.run('p1', '2025-01-01T10:00:00.000', '东京', 0, '/t/p1')
ins.run('p2', '2025-01-01T11:00:00.000', '东京', 0, '/t/p2')
ins.run('p3', '2025-01-02T10:00:00.000', '京都', 0, '/t/p3')
ins.run('p4', '2025-01-02T11:00:00.000', '京都', 0, '/t/p4')

const pageIds = (albumId: number | undefined, filter: object) => previewFilterPage({ albumId, filter }).photos.map((p) => p.id)

beforeEach(() => {
  db.exec('DELETE FROM album_photos; DELETE FROM albums')
})
after(() => home.cleanup())

describe('手动封面', () => {
  it('所选封面不在收纳范围内时暂用最早一张并保留选择，范围改回后恢复', () => {
    const a = createAlbum({ name: 'a', filter: { cities: ['京都'] }, coverPhotoId: 'p4' })
    assert.deepEqual([a.coverPhotoId, a.coverChosen, a.coverSelectedId], ['p4', true, 'p4'])

    const out = updateAlbum(a.id, { filter: { cities: ['东京'] } })
    assert.deepEqual([out.coverPhotoId, out.coverChosen, out.coverSelectedId], ['p1', false, 'p4'])
    assert.equal(out.previewPhotoIds[0], 'p1')

    const back = updateAlbum(a.id, { filter: { cities: ['京都'] } })
    assert.deepEqual([back.coverPhotoId, back.coverChosen], ['p4', true])

    const auto = updateAlbum(a.id, { coverPhotoId: null })
    // 东京的自动主图仍保留，京都的 p3 已在后排，空位由 p4 补上。
    assert.deepEqual([auto.coverPhotoId, auto.coverChosen, auto.coverSelectedId], ['p4', false, null])
  })

  it('预览按实际成员：含手动加入、不含手动移出；原因区分移出与范围外', () => {
    const a = createAlbum({ name: 'a', filter: { cities: ['京都'] } })
    addPhotos(a.id, { ids: ['p2'] })
    removePhotos(a.id, { ids: ['p3'] })
    const filter = { cities: ['京都'] }

    assert.deepEqual(pageIds(a.id, filter), ['p2', 'p4'])
    assert.equal(previewFilter({ albumId: a.id, filter, limit: 0 }).total, 2)
    assert.deepEqual(pageIds(undefined, filter), ['p3', 'p4'])

    const removed = previewCover({ albumId: a.id, filter, coverPhotoId: 'p3' })
    assert.deepEqual([removed.coverPhotoId, removed.reason], ['p2', 'removed'])
    const outside = previewCover({ albumId: a.id, filter, coverPhotoId: 'p1' })
    assert.deepEqual([outside.coverPhotoId, outside.reason], ['p2', 'outside'])
    const ok = previewCover({ albumId: a.id, filter, coverPhotoId: 'p4' })
    assert.deepEqual([ok.coverPhotoId, ok.reason, ok.photos[0]], ['p4', null, { id: 'p4', thumbnailUrl: '/t/p4' }])
    assert.deepEqual(ok.photos.map((p) => p.id), updateAlbum(a.id, { coverPhotoId: 'p4' }).previewPhotoIds)
  })

  it('叠放的几张与相册墙同一套取法：有成片时下面两张只从成片里取（含手动标记）', () => {
    const a = createAlbum({ name: 'a', filter: { dateFrom: '2025-01-01', dateTo: '2025-01-02' } })
    db.exec("UPDATE photos SET portfolioPick = 1 WHERE id IN ('p3', 'p4')")
    try {
      const ids = previewCover({ albumId: a.id, filter: a.filter!, coverPhotoId: 'p2' }).photos.map((p) => p.id)
      assert.deepEqual(ids, ['p2', 'p3', 'p4'])
      assert.deepEqual(updateAlbum(a.id, { coverPhotoId: 'p2' }).previewPhotoIds, ids)
    } finally {
      db.exec('UPDATE photos SET portfolioPick = NULL')
    }
  })

  it('自动封面固定后清除手选不重排，新册预览按最早成片挑选', () => {
    const filter = { dateFrom: '2025-01-01', dateTo: '2025-01-02' }
    const a = createAlbum({ name: 'a', filter })
    // 三处取封面的地方必须相同：相册接口、墙上叠放的第一张、保存前的预览（含还没建的相册）
    const cover = (selected: string | null = null) => {
      const saved = updateAlbum(a.id, { coverPhotoId: selected })
      const preview = previewCover({ albumId: a.id, filter, coverPhotoId: selected })
      assert.deepEqual([saved.previewPhotoIds[0], preview.coverPhotoId, preview.photos[0].id], Array(3).fill(saved.coverPhotoId))
      assert.equal(saved.coverSelectedId, selected)
      return saved.coverPhotoId
    }
    assert.equal(cover(), 'p1')
    try {
      // 自动认出的和手动标记的都算；手动排除的不算
      db.exec("UPDATE photos SET isEdited = 1 WHERE id IN ('p2', 'p3'); UPDATE photos SET portfolioPick = 1 WHERE id = 'p4'")
      assert.equal(cover(), 'p1')
      assert.equal(previewCover({ filter }).coverPhotoId, 'p2')
      db.exec("UPDATE photos SET portfolioPick = -1 WHERE id = 'p2'")
      assert.equal(cover(), 'p1')
      assert.equal(previewCover({ filter }).coverPhotoId, 'p3')
      assert.equal(cover('p1'), 'p1')
      // 手选的移出后暂用其他格以外的照片，记录保留；放回后恢复
      removePhotos(a.id, { ids: ['p1'] })
      assert.equal(cover('p1'), 'p2')
      addPhotos(a.id, { ids: ['p1'] })
      assert.equal(getAlbum(a.id).coverPhotoId, 'p1')
      // 成片都不在相册里：不越出成员范围去找
      removePhotos(a.id, { ids: ['p3', 'p4'] })
      assert.equal(cover(), 'p1')
    } finally {
      db.exec('UPDATE photos SET portfolioPick = NULL, isEdited = 0')
    }
    const empty = createAlbum({ name: 'b' })
    assert.deepEqual([empty.coverPhotoId, empty.previewPhotoIds], [null, []])
    assert.deepEqual(previewCover({ albumId: empty.id, filter: {} }), { coverPhotoId: null, reason: null, photos: [] })
  })

  it('没有收纳范围的相册：预览列出手动加入的照片', () => {
    const a = createAlbum({ name: 'a' })
    addPhotos(a.id, { ids: ['p3', 'p1'] })
    assert.deepEqual(pageIds(a.id, {}), ['p1', 'p3'])
    assert.equal(previewFilter({ albumId: a.id, filter: {}, limit: 0 }).total, 2)
    assert.equal(previewCover({ albumId: a.id, filter: {}, coverPhotoId: 'p3' }).coverPhotoId, 'p3')
    assert.equal(getAlbum(a.id).coverPhotoId, 'p1')
  })

  it('还没建的相册没有条件时没有预览', () => {
    assert.deepEqual(previewCover({ filter: {} }), { coverPhotoId: null, reason: null, photos: [] })
  })
})

describe('相册墙按需取图', () => {
  it('只返回指定相纸及必要字段，顺序与输入一致，跳过已移除的照片', () => {
    assert.deepEqual(wallThumbnails(['p4', 'gone', 'p1']), [
      { id: 'p4', thumbnailUrl: '/t/p4', aspectRatio: null },
      { id: 'p1', thumbnailUrl: '/t/p1', aspectRatio: null },
    ])
  })

  it('空墙也有背景，相册重叠时去重补足，优先取成片，张数不超过需要的数量', () => {
    const ids = (rows: unknown[]) => rows.map(row => (row as { id: string }).id)
    assert.equal(backdropSample([], 2).length, 2)
    const a = createAlbum({ name: 'A', filter: { cities: ['东京'] } })
    const b = createAlbum({ name: 'B', filter: { cities: ['东京'] } })
    db.exec("UPDATE photos SET portfolioPick = 1 WHERE id IN ('p1', 'p3')")
    try {
      assert.deepEqual(ids(backdropSample([], 2)), ['p1', 'p3'])
      assert.deepEqual(ids(backdropSample([], 3)), ['p1', 'p3', 'p4'])
      assert.deepEqual(ids(backdropSample([{ id: a.id, count: 1 }, { id: b.id, count: 1 }], 2)), ['p1', 'p3'])
      assert.deepEqual(ids(backdropSample([{ id: 'loose', count: 1 }], 1)), ['p3'])
      assert.equal(new Set(ids(backdropSample([], 10))).size, 4)
    } finally {
      db.exec('UPDATE photos SET portfolioPick = NULL')
    }
  })
})
