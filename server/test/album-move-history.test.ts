import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB, closeDB } = await import('../src/db')
const { createAlbum, updateAlbum, deleteAlbum, addPhotos, removePhotos, listAlbumPhotos, listRemovedPhotos, restoreEarlyRemoval } = await import('../src/services/albums')
const { splitPhotos, listMoveBatches, undoSplit } = await import('../src/services/albumMoves')
const ids = ['a', 'b', 'c', 'd', 'e', 'f']
let source: number
let target: number
const move = (photos: string[], to = target) => splitPhotos(source, { ids: photos, action: 'move', to }).undo!
const list = () => listMoveBatches(source).moves
const members = (id: number) => listAlbumPhotos(id, { limit: 100 }).photos.map(p => p.id).sort()
const snapshot = () => ['albums', 'album_photos', 'album_moves', 'album_move_batches', 'album_move_items'].map(table =>
  getDB().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
function refused(receipt: unknown, code = 409) {
  const before = snapshot()
  assert.throws(() => undoSplit(source, receipt), (e: any) => e.status === code)
  assert.deepEqual(snapshot(), before)
}
const reopen = () => {
  closeDB()
  prepareDB()
}

beforeEach(() => {
  prepareDB()
  const db = getDB()
  db.exec('DELETE FROM albums; DELETE FROM photos')
  const insert = db.prepare(`INSERT INTO photos(id, dateTaken, scanRoot, fileSize, storageKey, isEdited, seqGroupId)
    VALUES (?, '2025-05-02T12:00:00', 'lib', 512, ?, 0, 'burst')`)
  for (const id of ids) insert.run(id, 'lib/' + id + '.jpg')
  source = createAlbum({ name: 'A' }).id
  target = createAlbum({ name: 'B' }).id
  addPhotos(source, { ids })
})
after(() => home.cleanup())

describe('已移出里的按次撤销', () => {
  it('固定同一毫秒移 1 + 2 和另一次 3；重开两次、乱序撤销、保留原有收录和无关操作', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    addPhotos(target, { ids: ['b'] })
    const old = move(['a'])
    move(['b', 'c', 'c', 'a', 'missing'])
    move(['d', 'e', 'f'])
    assert.deepEqual(list().map(m => m.photoIds), [['d', 'e', 'f'], ['b', 'c'], ['a']])
    reopen()
    refused(old)
    const [three, two, one] = list()
    assert.deepEqual([three.count, two.count, one.count, two.kept], [3, 2, 1, 1])
    refused({ ...one.undo, count: 3 })
    refused({ ...two.undo, firstId: one.firstId })
    refused({ ...two.undo, toAlbumId: source }, 400)
    assert.deepEqual(undoSplit(source, two.undo), { restored: 2, returnedIds: ['b', 'c'] })
    refused(two.undo)
    assert.deepEqual(members(source), ['b', 'c'])
    reopen()
    updateAlbum(target, { name: 'B2' })
    assert.equal(list()[0].target, 'B2')
    for (const m of list().reverse()) undoSplit(source, m.undo)
    assert.deepEqual(members(source), ids)
    assert.deepEqual(members(target), ['b'])
    assert.deepEqual(list(), [])
  })

  it('目标已有手动和按条件收录、原先排除，重开后还原原始手动记录', () => {
    const filter = { dateFrom: '2025-05-01' }
    updateAlbum(source, { filter })
    updateAlbum(target, { filter })
    getDB().exec(`DELETE FROM album_photos WHERE albumId=${source} AND photoId='a'`)
    addPhotos(target, { ids: ['b'] })
    removePhotos(target, { ids: ['c'] })
    const manual = () => getDB().prepare('SELECT * FROM album_photos ORDER BY albumId,photoId').all()
    const before = manual()
    move(['a', 'b', 'c'])
    reopen()
    getDB().exec("UPDATE photos SET dateTaken='2025-05-03T00:00:00' WHERE id='a'")
    const [m] = list()
    assert.equal(m.kept, 2)
    assert.deepEqual(m.keptIds, ['a', 'b'])
    assert.deepEqual(m.byRuleIds, ['a'])
    assert.equal(m.reason, null)
    undoSplit(source, m.undo)
    assert.deepEqual(manual(), before)
    assert.deepEqual(members(target), ['a', 'b', 'd', 'e', 'f'])
  })

  it('地点组限定到照片时，改无关日期仍可撤销，离组后再回来只跳过该张', () => {
    const db = getDB()
    db.exec("UPDATE photos SET placeGroupId=1 WHERE id IN ('a','b','c')")
    updateAlbum(target, { filter: { placeGroupIds: [1], placeGroupScopes: { 1: ['a', 'b'] } } })
    move(['a', 'b', 'c'])
    reopen()
    getDB().exec(`
      UPDATE photos SET dateTaken='2025-05-04T12:00:00' WHERE id='a';
      UPDATE photos SET placeGroupId=2 WHERE id IN ('b','c');
      UPDATE photos SET placeGroupId=1 WHERE id IN ('b','c');
    `)
    const [batch] = list()
    assert.deepEqual(batch.safeIds, ['a', 'c'])
    assert.deepEqual(batch.keptIds, ['a'])
    const skips = batch.skips
    assert.deepEqual(undoSplit(source, batch.undo), { restored: 2, returnedIds: ['a', 'c'], skipped: 1, skips })
    assert.deepEqual(members(target), ['a', 'b'])
    assert.deepEqual(members(source), ['a', 'c', 'd', 'e', 'f'])
  })

  it('单独放回又移到第三册，只保护该张，先前操作不能复活', () => {
    const old = move(['a', 'b'])
    addPhotos(source, { ids: ['a'] })
    const third = createAlbum({ name: 'C' }).id
    const last = move(['a'], third)
    assert.deepEqual(list()[1].safeIds, ['b'])
    const skips = list()[1].skips
    assert.deepEqual(undoSplit(source, old), { restored: 1, returnedIds: ['b'], skipped: 1, skips })
    assert.deepEqual(members(third), ['a'])
    assert.equal(list().length, 1)
    undoSplit(source, last)
    refused(old)
    assert.equal(listRemovedPhotos(source).total, 0)
    assert.deepEqual(members(target), ['a'])
  })

  it('即时和历史互斥，两次相反的移动也不重新启用旧记录', () => {
    const first = move(['a'])
    const [history] = list()
    undoSplit(source, first)
    refused(history.undo)
    const next = move(['a'])
    undoSplit(source, list()[0].undo)
    refused(next)
    const old = move(['a', 'b'])
    const other = splitPhotos(target, { ids: ['b'], to: source, action: 'move' })
    undoSplit(target, other.undo)
    const skips = list()[0].skips
    assert.deepEqual(undoSplit(source, old), { restored: 1, returnedIds: ['a'], skipped: 1, skips })
    assert.deepEqual(members(target), ['b'])
    refused(old)
  })

  const changes: [string, () => void][] = [
    ['手动收录', () => { removePhotos(target, { ids: ['b'] }); addPhotos(target, { ids: ['b'] }) }],
    ['条件', () => { updateAlbum(target, { filter: { edited: true } }); updateAlbum(target, { filter: null }) }],
    ['条件匹配', () => { getDB().exec("UPDATE photos SET portfolioPick=1 WHERE id='b'; UPDATE photos SET portfolioPick=NULL WHERE id='b'") }],
    ['图库', () => { getDB().exec("UPDATE photos SET scanRoot='other' WHERE id='b'; UPDATE photos SET scanRoot='lib' WHERE id='b'") }],
    ['同号同值重新入库', () => {
      getDB().exec(`CREATE TEMP TABLE saved AS SELECT id,dateTaken,scanRoot,fileSize,storageKey,isEdited,seqGroupId FROM photos WHERE id='b';
        DELETE FROM photos WHERE id='b'; INSERT INTO photos(id,dateTaken,scanRoot,fileSize,storageKey,isEdited,seqGroupId) SELECT * FROM saved; DROP TABLE saved`)
    }],
    ['丢失逐张摘要', () => { getDB().exec("DELETE FROM album_move_items WHERE photoId='b'") }],
    ['遗漏成员', () => { getDB().exec("DELETE FROM album_moves WHERE photoId='b'") }],
    ['删除目标', () => { deleteAlbum(target) }],
  ]
  for (const [name, change] of changes) {
    it(`${name}变更后，恢复同值或重开数据库都无法误撤`, () => {
      updateAlbum(source, { filter: { edited: true } })
      const old = move(['a', 'b'])
      change()
      if (name === '删除目标' || name === '条件') refused(old, name === '删除目标' ? 404 : 409)
      else {
        assert.deepEqual(list()[0].safeIds, ['a'])
        const skips = list()[0].skips
        assert.deepEqual(undoSplit(source, old), { restored: 1, returnedIds: ['a'], skipped: 1, skips })
        assert.deepEqual(members(target), ['b'])
        refused(old)
      }
      reopen()
      assert.equal(list()[0].undo, null)
      assert.ok(list()[0].reason)
    })
  }

  it('手动移出遇到损坏的筛选条件，提示条件损坏并回滚，保留已有记录', () => {
    move(['a'])
    getDB().prepare("UPDATE albums SET filter='{' WHERE id=?").run(source)
    const before = snapshot()
    assert.throws(() => removePhotos(source, { ids: ['b', 'c'] }), {
      status: 409, message: '相册里保存的筛选条件已损坏',
    })
    assert.deepEqual(snapshot(), before)
  })

  it('新移动记录不完整与撤销时缺失记录分别提示，均不改动两本相册', () => {
    const receipt = move(['a'])
    const db = getDB()
    db.exec("CREATE TEMP TRIGGER omit_batch BEFORE UPDATE OF batchId ON album_moves WHEN NEW.photoId='c' BEGIN SELECT RAISE(IGNORE); END")
    try {
      const before = snapshot()
      assert.throws(() => move(['b', 'c']), { status: 409, message: '移动记录不完整' })
      assert.deepEqual(snapshot(), before)
    } finally {
      db.exec('DROP TRIGGER omit_batch')
    }
    db.exec("DELETE FROM album_move_items WHERE photoId='a'")
    const before = snapshot()
    assert.throws(() => undoSplit(source, receipt), { status: 409, message: '移动记录不完整，无法撤销这次移动' })
    assert.deepEqual(snapshot(), before)
  })

  it('整次记录写入失败时撤回明细、手动选择和新建相册', () => {
    const before = snapshot()
    getDB().exec("CREATE TEMP TRIGGER stop_batch BEFORE INSERT ON album_move_batches BEGIN SELECT RAISE(ABORT, 'stop_batch'); END")
    try {
      assert.throws(() => splitPhotos(source, { ids, action: 'move', to: { name: 'new' } }), /stop_batch/)
      assert.deepEqual(snapshot(), before)
    } finally {
      getDB().exec('DROP TRIGGER stop_batch')
    }
  })

  it('翻页不拆开大批次，不遗漏早期记录；删除来源清理历史，目标成员仍在', () => {
    const db = getDB()
    const insert = db.prepare('INSERT INTO photos(id, isEdited) VALUES (?, 0)')
    const photos = Array.from({ length: 1024 }, (_, i) => 'large-' + i)
    db.transaction(() => photos.forEach(id => insert.run(id)))()
    addPhotos(source, { ids: photos })
    for (const id of photos.slice(0, 21)) move([id])
    move(photos.slice(21))
    const first = listMoveBatches(source)
    assert.equal(first.hasMore, true)
    assert.deepEqual(first.moves.map(m => m.photoIds), [photos.slice(21)])
    const second = listMoveBatches(source, first.moves[0].firstId)
    assert.equal(second.moves.length, 20)
    const last = listMoveBatches(source, second.moves[19].firstId)
    assert.deepEqual(last.moves.map(m => m.photoIds), [[photos[0]]])
    assert.equal(last.hasMore, false)
    deleteAlbum(source)
    assert.equal(db.prepare('SELECT count(*) FROM album_move_batches').pluck().get(), 0)
    assert.equal(listAlbumPhotos(target, { limit: 1 }).total, photos.length)
  })

  it('同一连拍组只移动选中的成员，重算组内次序、改动未选帧不阻止撤销', () => {
    const db = getDB()
    move(['a', 'c'])
    db.exec("UPDATE photos SET seqIndex = rowid; UPDATE photos SET fileSize = 2048 WHERE id='b'")
    removePhotos(source, { ids: ['b'] })
    assert.deepEqual(list().map(m => m.photoIds), [['b'], ['a', 'c']])
    undoSplit(source, list()[1].undo)
    assert.deepEqual(members(source), ['a', 'c', 'd', 'e', 'f'])
    assert.deepEqual(members(target), [])
  })

  it('04 和 05 移到海边，后来单独移出 05。两次重开只撤回 04，不可再从早期记录加回 05', () => {
    move(['d', 'e'])
    removePhotos(target, { ids: ['e'] })
    reopen()
    const [batch] = list()
    assert.deepEqual(batch.safeIds, ['d'])
    assert.deepEqual(batch.photoIds, ['d', 'e'])
    const changed = listRemovedPhotos(source).photos.find(p => p.id === 'e')!
    assert.equal(changed.recorded, true)
    assert.throws(() => restoreEarlyRemoval(source, changed), (e: any) => e.status === 409)
    const skips = batch.skips
    assert.deepEqual(undoSplit(source, batch.undo), { restored: 1, returnedIds: ['d'], skipped: 1, skips })
    reopen()
    assert.deepEqual(members(source), ['a', 'b', 'c', 'd', 'f'])
    assert.deepEqual(members(target), [])
    assert.deepEqual(list()[0].photoIds, ['e'])
    assert.equal(list()[0].undo, null)
    refused(batch.undo)
    const [removal] = listMoveBatches(target).moves
    assert.ok(removal.removal)
    undoSplit(target, removal.undo)
    assert.deepEqual(members(target), ['e'])
    assert.equal(list()[0].undo, null)
  })

  it('移出前有手动加入和按条件收录两种来源，重复移出不覆盖证据，撤销后原样恢复', () => {
    updateAlbum(source, { filter: { dateFrom: '2025-01-01' } })
    getDB().prepare("DELETE FROM album_photos WHERE albumId=? AND photoId='b'").run(source)
    const before = snapshot()[1]
    removePhotos(source, { ids: ['a', 'b', 'missing'] })
    removePhotos(source, { ids: ['a'] })
    reopen()
    assert.equal(list().length, 1)
    assert.deepEqual(list()[0].safeIds, ['a', 'b'])
    assert.deepEqual(list()[0].byRuleIds, ['b'])
    assert.deepEqual(undoSplit(source, list()[0].undo), { restored: 2, returnedIds: ['a', 'b'] })
    assert.deepEqual(snapshot()[1], before)
    assert.deepEqual(list(), [])
  })

  it('上一版有损坏条件时重开不丢记录，不为坏批次补签，其他批次照常升级', () => {
    move(['a'])
    move(['b'], createAlbum({ name: 'C' }).id)
    getDB().exec(`DROP TRIGGER move_filter; UPDATE albums SET filter='{' WHERE id=${target}; DROP TABLE album_move_items`)
    reopen()
    assert.deepEqual(list().map(m => m.safeIds), [['b'], []])
    assert.equal(list()[1].reason, '移动记录不完整')
  })

  it('明确排除原本未收录的照片，不冒充早期记录，撤销也不会变成手动加入', () => {
    removePhotos(target, { ids: ['a'] })
    assert.equal(listRemovedPhotos(target).photos[0].recorded, true)
    const [batch] = listMoveBatches(target).moves
    assert.deepEqual(batch.byRuleIds, [])
    assert.deepEqual(batch.excludedIds, ['a'])
    assert.deepEqual(undoSplit(target, batch.undo), { restored: 1, returnedIds: [] })
    assert.deepEqual(members(target), [])
    assert.deepEqual(listRemovedPhotos(target).photos, [])
  })

  it('显式排除后照片开始符合条件又改回，也不能重新启用原凭据', () => {
    updateAlbum(target, { filter: { edited: true } })
    removePhotos(target, { ids: ['a', 'b'] })
    const [batch] = listMoveBatches(target).moves
    assert.deepEqual(batch.excludedIds, ['a', 'b'])
    getDB().exec("UPDATE photos SET portfolioPick=1 WHERE id='a'; UPDATE photos SET portfolioPick=NULL WHERE id='a'")
    reopen()
    const [next] = listMoveBatches(target).moves
    assert.deepEqual(next.safeIds, ['b'])
    assert.deepEqual(next.excludedIds, ['b'])
    assert.equal(undoSplit(target, next.undo).returnedIds.length, 0)
    assert.deepEqual(listRemovedPhotos(target).photos.map(p => p.id), ['a'])
    assert.deepEqual(members(target), [])
  })

  it('上一版整次摘要升级，只为核实成功的批次补证，已失效的保留保护', () => {
    move(['a', 'b'])
    move(['c'])
    const db = getDB()
    db.exec("UPDATE album_move_batches SET invalid='member' WHERE count=1; DROP TABLE album_move_items")
    reopen()
    assert.equal(list()[0].undo, null)
    removePhotos(target, { ids: ['b'] })
    assert.deepEqual(list()[1].safeIds, ['a'])
    const skips = list()[1].skips
    assert.deepEqual(undoSplit(source, list()[1].undo), { restored: 1, returnedIds: ['a'], skipped: 1, skips })
    assert.deepEqual(members(target), ['c'])
  })

  it('已删除照片的保留期届满时只清对应明细，同次其他照片仍可撤销', async () => {
    const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')
    move(['a', 'b'])
    const db = getDB()
    db.exec("DELETE FROM photos WHERE id='b'; INSERT INTO deleted_photos(photoId,deletedAt) VALUES ('b','2000-01-01')")
    assert.equal(purgeDeletedPhotos(), 1)
    assert.deepEqual(list()[0].photoIds, ['a'])
    assert.deepEqual(undoSplit(source, list()[0].undo), { restored: 1, returnedIds: ['a'] })
    assert.equal(db.prepare('SELECT count(*) FROM album_move_items').pluck().get(), 0)
    assert.equal(db.prepare('SELECT count(*) FROM album_move_batches').pluck().get(), 0)
  })

  it('部分能撤时，第二张写入中断，包含明细和保护标记的整个事务回滚', () => {
    const undo = move(['a', 'b', 'c'])
    removePhotos(target, { ids: ['c'] })
    const db = getDB()
    const before = snapshot()
    db.exec(`CREATE TEMP TRIGGER interrupt_batch BEFORE DELETE ON album_moves WHEN OLD.photoId='b'
      BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
    assert.throws(() => undoSplit(source, undo), /interrupted/)
    db.exec('DROP TRIGGER interrupt_batch')
    assert.deepEqual(snapshot(), before)
    const skips = list()[0].skips
    assert.deepEqual(undoSplit(source, undo), { restored: 2, returnedIds: ['a', 'b'], skipped: 1, skips })
    refused(undo)
  })

  it('混合跳过原因按照片返回，撤销结果与点击时的安全范围一致', () => {
    const receipt = move(['a', 'b', 'c'])
    removePhotos(target, { ids: ['c'] })
    getDB().exec("UPDATE photos SET fileSize=123 WHERE id='b'")
    const [batch] = list()
    assert.deepEqual(batch.skips.map(s => [s.id, s.code]), [['b', 'photo'], ['c', 'member']])
    assert.equal(batch.reason, '照片有不同的变更')
    assert.deepEqual(undoSplit(source, receipt), { restored: 1, returnedIds: ['a'], skipped: 2, skips: batch.skips })
    refused(receipt)
  })

  it('早期记录已不匹配，只清除移出记录，不返回描边照片', () => {
    getDB().prepare("UPDATE album_photos SET mode=-1,addedAt='old' WHERE albumId=? AND photoId='a'").run(source)
    updateAlbum(source, { filter: { dateTo: '2020-01-01' } })
    const [early] = listRemovedPhotos(source).photos
    assert.equal(early.matchesFilter, false)
    assert.deepEqual(restoreEarlyRemoval(source, early), { returned: false })
    assert.ok(!members(source).includes('a'))
    assert.equal(listRemovedPhotos(source).total, 0)
  })

  it('旧记录不分批，复制不记批次，仍可逐张加回', () => {
    const db = getDB()
    db.prepare("UPDATE album_photos SET mode=-1,addedAt='old' WHERE albumId=? AND photoId IN ('a','b')").run(source)
    db.prepare(`INSERT INTO album_moves(photoId,fromAlbumId,toAlbumId,movedAt)
      SELECT photoId, albumId, ?, addedAt FROM album_photos WHERE albumId=? AND photoId='a'`).run(target, source)
    splitPhotos(source, { ids: ['c'], action: 'copy', to: target })
    reopen()
    assert.deepEqual(list(), [])
    assert.equal(listRemovedPhotos(source).total, 2)
    const early = () => listRemovedPhotos(source).photos.find(p => p.id === 'a')!
    const stale = early()
    reopen()
    assert.throws(() => restoreEarlyRemoval(source, stale), (e: any) => e.status === 409)
    const oldPhoto = early()
    getDB().exec("UPDATE photos SET fileSize=513 WHERE id='a'")
    assert.throws(() => restoreEarlyRemoval(source, oldPhoto), (e: any) => e.status === 409)
    assert.deepEqual(restoreEarlyRemoval(source, early()), { returned: true })
    assert.throws(() => restoreEarlyRemoval(source, { id: 'a', removedAt: 'old' }), (e: any) => e.status === 409)
    assert.equal(listRemovedPhotos(source).total, 1)
    assert.deepEqual(members(target), ['c'])
  })
})
