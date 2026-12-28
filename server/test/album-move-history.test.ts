import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB, closeDB } = await import('../src/db')
const { createAlbum, updateAlbum, deleteAlbum, addPhotos, removePhotos, listAlbumPhotos, listRemovedPhotos } = await import('../src/services/albums')
const { splitPhotos, listMoveBatches, undoSplit } = await import('../src/services/albumMoves')
const ids = ['a', 'b', 'c', 'd', 'e', 'f']
let source: number
let target: number
const move = (photos: string[], to = target) => splitPhotos(source, { ids: photos, action: 'move', to }).undo!
const list = () => listMoveBatches(source).moves
const members = (id: number) => listAlbumPhotos(id, { limit: 100 }).photos.map(p => p.id).sort()
const snapshot = () => ['albums', 'album_photos', 'album_moves', 'album_move_batches'].map(table =>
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

describe('已移出里的整次撤销', () => {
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
    assert.deepEqual(undoSplit(source, two.undo), { restored: 2 })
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
    assert.equal(m.reason, null)
    undoSplit(source, m.undo)
    assert.deepEqual(manual(), before)
    assert.deepEqual(members(target), ['a', 'b', 'd', 'e', 'f'])
  })

  it('单独放回又移到第三册，只能撤销后一次，先前一批不能复活', () => {
    const old = move(['a', 'b'])
    addPhotos(source, { ids: ['a'] })
    const third = createAlbum({ name: 'C' }).id
    const last = move(['a'], third)
    refused(old)
    assert.deepEqual(members(third), ['a'])
    assert.equal(list()[1].undo, null)
    undoSplit(source, last)
    refused(old)
    assert.equal(listRemovedPhotos(source).total, 1)
    assert.deepEqual(members(target), ['a', 'b'])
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
    ['遗漏成员', () => { getDB().exec("DELETE FROM album_moves WHERE photoId='b'") }],
    ['删除目标', () => { deleteAlbum(target) }],
  ]
  for (const [name, change] of changes) {
    it(`${name}变更后，恢复同值或重开数据库都无法误撤`, () => {
      updateAlbum(source, { filter: { edited: true } })
      const old = move(['a', 'b'])
      change()
      refused(old, name === '删除目标' ? 404 : 409)
      reopen()
      assert.equal(list()[0].undo, null)
      assert.ok(list()[0].reason)
    })
  }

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
    assert.deepEqual(list()[0].photoIds, ['a', 'c'])
    undoSplit(source, list()[0].undo)
    assert.deepEqual(members(source), ['a', 'c', 'd', 'e', 'f'])
    assert.deepEqual(members(target), [])
  })

  it('旧记录不分批、单独移出和复制不记批次，仍可逐张放回', () => {
    const db = getDB()
    removePhotos(source, { ids: ['a', 'b'] })
    db.prepare(`INSERT INTO album_moves(photoId,fromAlbumId,toAlbumId,movedAt)
      SELECT photoId, albumId, ?, addedAt FROM album_photos WHERE albumId=? AND photoId='a'`).run(target, source)
    splitPhotos(source, { ids: ['c'], action: 'copy', to: target })
    reopen()
    assert.deepEqual(list(), [])
    assert.equal(listRemovedPhotos(source).total, 2)
    addPhotos(source, { ids: ['a'] })
    assert.equal(listRemovedPhotos(source).total, 1)
    assert.deepEqual(members(target), ['c'])
  })
})
