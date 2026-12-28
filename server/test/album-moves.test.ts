import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库路径才会指向临时库
const { getDB, prepareDB } = await import('../src/db')
const { addPhotos, createAlbum, deleteAlbum, getAlbum, listAlbumPhotos, removePhotos, updateAlbum } = await import('../src/services/albums')
const { wallFromDate } = await import('../src/services/days')
const { activeMovesFrom, splitPhotos, undoMoves, undoSplit } = await import('../src/services/albumMoves')

prepareDB()
const db = getDB()
const P = Array.from({ length: 10 }, (_, i) => `p${i + 1}`)
const ins = db.prepare('INSERT INTO photos (id, dateTaken, isEdited) VALUES (?, ?, 0)')
// p1–p5 在 1 月 1 日，p6–p10 在 1 月 2 日（中午，避开时区边界）
P.forEach((id, i) => ins.run(id, wallFromDate(new Date(2025, 0, i < 5 ? 1 : 2, 12, i))))

const ids = (albumId: number) => listAlbumPhotos(albumId, { limit: 1000 }).photos.map((p) => p.id).sort()
const modeOf = (albumId: number, photoId: string) =>
  (db.prepare('SELECT mode FROM album_photos WHERE albumId = ? AND photoId = ?').get(albumId, photoId) as { mode: number } | undefined)?.mode ?? null
const moveCount = () => (db.prepare('SELECT COUNT(*) AS n FROM album_moves').get() as { n: number }).n
const manual = (name: string, photos: string[]) => {
  const a = createAlbum({ name })
  if (photos.length) addPhotos(a.id, { ids: photos })
  return a.id
}
const throwsApi = (fn: () => unknown, status: number) =>
  assert.throws(fn, (e: any) => e.status === status)

beforeEach(() => {
  db.exec('DELETE FROM album_moves; DELETE FROM album_photos; DELETE FROM albums')
})
after(() => home.cleanup())

describe('拆分：复制', () => {
  it('目标记手动加入，原相册不动，不留移动记录', () => {
    const a = manual('A', P.slice(0, 4))
    const b = manual('B', [])
    const r = splitPhotos(a, { ids: ['p1', 'p2'], action: 'copy', to: b })
    assert.equal(r.changed, 2)
    assert.equal(r.created, false)
    assert.deepEqual(ids(a), ['p1', 'p2', 'p3', 'p4'])
    assert.deepEqual(ids(b), ['p1', 'p2'])
    assert.equal(moveCount(), 0)
    assert.equal(modeOf(a, 'p1'), 1)
  })

  it('复制到新相册：同一个事务里建好，带名称和说明', () => {
    const a = manual('A', P.slice(0, 3))
    const r = splitPhotos(a, { ids: ['p1', 'p3'], action: 'copy', to: { name: ' A · 拆分 ', description: '说明' } })
    assert.equal(r.created, true)
    assert.equal(r.album.name, 'A · 拆分')
    assert.equal(r.album.description, '说明')
    assert.equal(r.album.filter, null)
    assert.deepEqual(ids(r.album.id), ['p1', 'p3'])
    assert.equal(moveCount(), 0)
  })
})

describe('拆分：移动', () => {
  it('移到已有相册：原相册记手动移出，目标记手动加入，每张留一条移动记录（含移动前的状态）', () => {
    const a = manual('A', P.slice(0, 4))
    const b = manual('B', ['p9'])
    splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
    assert.deepEqual(ids(a), ['p3', 'p4'])
    assert.deepEqual(ids(b), ['p1', 'p2', 'p9'])
    assert.equal(modeOf(a, 'p1'), -1)
    assert.equal(modeOf(b, 'p1'), 1)
    const rows = db.prepare('SELECT photoId, fromAlbumId, toAlbumId, fromPrevMode, toPrevMode, toPrevAddedAt FROM album_moves ORDER BY photoId').all()
    assert.deepEqual(rows, [
      { photoId: 'p1', fromAlbumId: a, toAlbumId: b, fromPrevMode: 1, toPrevMode: null, toPrevAddedAt: null },
      { photoId: 'p2', fromAlbumId: a, toAlbumId: b, fromPrevMode: 1, toPrevMode: null, toPrevAddedAt: null },
    ])
    // 两条手动记录和移动记录共用同一个时间戳
    const t = db.prepare('SELECT movedAt FROM album_moves WHERE photoId = ?').get('p1') as { movedAt: string }
    assert.equal((db.prepare('SELECT addedAt FROM album_photos WHERE albumId = ? AND photoId = ?').get(a, 'p1') as { addedAt: string }).addedAt, t.movedAt)
    assert.equal((db.prepare('SELECT addedAt FROM album_photos WHERE albumId = ? AND photoId = ?').get(b, 'p1') as { addedAt: string }).addedAt, t.movedAt)
    assert.deepEqual(activeMovesFrom(a).map((m) => [m.photoId, m.toAlbumId, m.toAlbumName]).sort(), [['p1', b, 'B'], ['p2', b, 'B']])
  })

  it('移到新相册；校验失败时整个事务回滚，不留下半成品', () => {
    const a = manual('A', P.slice(0, 3))
    const r = splitPhotos(a, { ids: ['p1'], action: 'move', to: { name: '新' } })
    assert.deepEqual(ids(r.album.id), ['p1'])
    assert.deepEqual(ids(a), ['p2', 'p3'])
    assert.equal(moveCount(), 1)

    const before = (db.prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n
    throwsApi(() => splitPhotos(a, { ids: ['p2'], action: 'move', to: { name: '   ' } }), 400)
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM albums').get() as { n: number }).n, before)
    assert.deepEqual(ids(a), ['p2', 'p3'])
    assert.equal(moveCount(), 1)
  })

  it('参数校验：目标不能是自己、目标要存在、动作要合法、选中的照片必须在原相册里', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    throwsApi(() => splitPhotos(a, { ids: ['p1'], action: 'move', to: a }), 400)
    throwsApi(() => splitPhotos(a, { ids: ['p1'], action: 'move', to: 9999 }), 404)
    throwsApi(() => splitPhotos(a, { ids: ['p1'], action: 'cut', to: b }), 400)
    throwsApi(() => splitPhotos(a, { ids: ['p1'], action: 'move' }), 400)
    throwsApi(() => splitPhotos(9999, { ids: ['p1'], action: 'move', to: b }), 404)
    throwsApi(() => splitPhotos(a, { ids: ['p5'], action: 'move', to: b }), 400) // 不在原相册里
    // 部分不在原相册里 / 库里没有：只处理在里面的，其余报告
    const r = splitPhotos(a, { ids: ['p1', 'p5', 'nope'], action: 'move', to: b })
    assert.equal(r.changed, 1)
    assert.deepEqual(r.skipped.sort(), ['nope', 'p5'])
    assert.equal(modeOf(b, 'p5'), null)
    assert.equal(moveCount(), 1)
  })

  it('从按条件收纳的相册移走：原来没有手动记录，放回时删掉移出记录、由条件收回', () => {
    const f = createAlbum({ name: 'F', filter: { dateFrom: '2025-01-01', dateTo: '2025-01-01' } }).id
    assert.deepEqual(ids(f), ['p1', 'p2', 'p3', 'p4', 'p5'])
    const b = manual('B', [])
    splitPhotos(f, { ids: ['p1', 'p2'], action: 'move', to: b })
    assert.deepEqual(ids(f), ['p3', 'p4', 'p5'])
    const rec = db.prepare('SELECT fromPrevMode FROM album_moves WHERE photoId = ?').get('p1') as { fromPrevMode: number | null }
    assert.equal(rec.fromPrevMode, null)

    assert.deepEqual(undoMoves(f, { ids: ['p1', 'p2'] }), { restored: 2, skipped: [] })
    assert.deepEqual(ids(f), ['p1', 'p2', 'p3', 'p4', 'p5'])
    assert.equal(modeOf(f, 'p1'), null) // 恢复成「没有手动记录」
    assert.deepEqual(ids(b), [])
    assert.equal(moveCount(), 0)
  })

  it('移到按条件收纳的相册：靠手动加入，不改它的收纳范围', () => {
    const a = manual('A', ['p1', 'p6'])
    const f = createAlbum({ name: 'F', filter: { dateFrom: '2025-01-02', dateTo: '2025-01-02' } }).id
    const before = getAlbum(f).filter
    splitPhotos(a, { ids: ['p1', 'p6'], action: 'move', to: f })
    assert.deepEqual(getAlbum(f).filter, before)
    assert.equal(modeOf(f, 'p1'), 1) // 不符合条件，靠手动加入进来
    assert.equal(modeOf(f, 'p6'), 1) // 本来就符合条件，也记一条手动加入
    assert.ok(ids(f).includes('p1'))
    undoMoves(a, { ids: ['p1', 'p6'] })
    assert.ok(!ids(f).includes('p1'))
    assert.ok(ids(f).includes('p6')) // 符合条件，所以放回后仍然在目标里（不是这次移动「加进来」的）
    assert.deepEqual(ids(a), ['p1', 'p6'])
  })
})

describe('放回（撤销移动）', () => {
  it('原相册恢复，目标相册里这次移动加进来的同一批照片一起去掉；记录用掉即删', () => {
    const a = manual('A', P.slice(0, 4))
    const b = manual('B', ['p9'])
    splitPhotos(a, { ids: ['p1', 'p2', 'p3'], action: 'move', to: b })
    assert.deepEqual(undoMoves(a, { ids: ['p1', 'p2'] }), { restored: 2, skipped: [] })
    assert.deepEqual(ids(a), ['p1', 'p2', 'p4'])
    assert.deepEqual(ids(b), ['p3', 'p9'])
    assert.equal(modeOf(b, 'p1'), null)
    assert.deepEqual(activeMovesFrom(a).map((m) => m.photoId), ['p3'])
    assert.equal(moveCount(), 1)
  })

  it('目标里本来就有这张（手动加入）：放回后它仍在目标里', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', ['p1'])
    splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
    undoMoves(a, { ids: ['p1', 'p2'] })
    assert.deepEqual(ids(b), ['p1']) // p1 本来就在，p2 是这次加进来的
    assert.deepEqual(ids(a), ['p1', 'p2'])
  })

  it('目标里原来是手动移出：移动时被改成手动加入，放回后恢复成手动移出', () => {
    const f = createAlbum({ name: 'F', filter: { dateFrom: '2025-01-01', dateTo: '2025-01-01' } }).id
    removePhotos(f, { ids: ['p1'] })
    const a = manual('A', ['p1'])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: f })
    assert.equal(modeOf(f, 'p1'), 1)
    undoMoves(a, { ids: ['p1'] })
    assert.equal(modeOf(f, 'p1'), -1)
    assert.ok(!ids(f).includes('p1'))
  })

  it('目标里这张后来被手动移出：放回只恢复原相册，不去碰目标里用户后来的决定', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    removePhotos(b, { ids: ['p1'] }) // 用户在目标里又把它移出了
    assert.equal(modeOf(b, 'p1'), -1)
    undoMoves(a, { ids: ['p1'] })
    assert.deepEqual(ids(a), ['p1', 'p2'])
    assert.equal(modeOf(b, 'p1'), -1) // 保持
  })

  it('原相册里这张后来被手动加回：移出记录已被改写，移动记录不再有效，放回时跳过', () => {
    const a = manual('A', ['p1'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    addPhotos(a, { ids: ['p1'] })
    assert.deepEqual(activeMovesFrom(a), [])
    assert.deepEqual(undoMoves(a, { ids: ['p1'] }), { restored: 0, skipped: ['p1'] })
    assert.deepEqual(ids(b), ['p1']) // 目标不受影响
  })

  it('查看器里取消勾选的手动移出没有移动记录：不在「被移走」列表里，也不能按放回处理', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    removePhotos(a, { ids: ['p1'] }) // 查看器里取消勾选
    splitPhotos(a, { ids: ['p2'], action: 'move', to: b })
    assert.deepEqual(activeMovesFrom(a).map((m) => m.photoId), ['p2'])
    assert.deepEqual(undoMoves(a, { ids: ['p1'] }), { restored: 0, skipped: ['p1'] })
    assert.equal(modeOf(a, 'p1'), -1)
  })

  it('原相册的筛选条件后来改了、不再收这张：放回时改记手动加入，保证一定回得来', () => {
    const f = createAlbum({ name: 'F', filter: { dateFrom: '2025-01-01', dateTo: '2025-01-01' } }).id
    const b = manual('B', [])
    splitPhotos(f, { ids: ['p1'], action: 'move', to: b })
    updateAlbum(f, { filter: { dateFrom: '2025-01-02', dateTo: '2025-01-02' } })
    undoMoves(f, { ids: ['p1'] })
    assert.ok(ids(f).includes('p1'))
    assert.equal(modeOf(f, 'p1'), 1)
  })
})

describe('边界', () => {
  it('同一张照片接连移动 A→B→C：每次移动各有一条记录，各自可以放回，互不冲掉', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    const c = manual('C', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    splitPhotos(b, { ids: ['p1'], action: 'move', to: c })
    assert.deepEqual(ids(c), ['p1'])
    assert.deepEqual(activeMovesFrom(a).map((m) => [m.photoId, m.toAlbumId]), [['p1', b]])
    assert.deepEqual(activeMovesFrom(b).map((m) => [m.photoId, m.toAlbumId]), [['p1', c]])

    // 先放回 A→B 那次：A 恢复；B 里这张已经被后一次移动移走（手动记录不是这次留下的），不去碰；C 仍有
    undoMoves(a, { ids: ['p1'] })
    assert.deepEqual(ids(a), ['p1', 'p2'])
    assert.equal(modeOf(b, 'p1'), -1)
    assert.deepEqual(ids(c), ['p1'])
    // 再放回 B→C 那次：B 恢复到移动之前（手动加入），C 里去掉
    undoMoves(b, { ids: ['p1'] })
    assert.deepEqual(ids(b), ['p1'])
    assert.deepEqual(ids(c), [])
    assert.equal(moveCount(), 0)
  })

  it('移到别处后又移回原相册：原相册里是手动加入，旧的移动记录不再有效', () => {
    const a = manual('A', ['p1'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    splitPhotos(b, { ids: ['p1'], action: 'move', to: a })
    assert.deepEqual(ids(a), ['p1'])
    assert.deepEqual(ids(b), [])
    assert.equal(modeOf(a, 'p1'), 1)
    assert.deepEqual(activeMovesFrom(a), []) // A→B 那条已经失效
    assert.deepEqual(activeMovesFrom(b).map((m) => [m.photoId, m.toAlbumId]), [['p1', a]])
    // 放回 B→A 那次：B 恢复手动加入，A 恢复成移动之前的「手动移出」
    undoMoves(b, { ids: ['p1'] })
    assert.deepEqual(ids(b), ['p1'])
    assert.equal(modeOf(a, 'p1'), -1)
    // 撤销是原样还原（连时间戳），所以 A→B 那次的移动记录重新有效：A 里这张又是「被移到 B」
    assert.deepEqual(activeMovesFrom(a).map((m) => [m.photoId, m.toAlbumId]), [['p1', b]])
    undoMoves(a, { ids: ['p1'] })
    assert.deepEqual(ids(a), ['p1'])
    assert.deepEqual(ids(b), [])
    assert.equal(moveCount(), 0)
  })

  it('原相册被删除：以它为来源的移动记录一起删；目标里的照片保留', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
    assert.equal(moveCount(), 2)
    deleteAlbum(a)
    assert.equal(moveCount(), 0)
    assert.deepEqual(ids(b), ['p1', 'p2'])
  })

  it('目标相册被删除：移动记录保留；放回时只恢复原相册，不报错', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    deleteAlbum(b)
    assert.equal(moveCount(), 1)
    const [m] = activeMovesFrom(a)
    assert.equal(m.photoId, 'p1')
    assert.equal(m.toAlbumName, null) // 目标已不存在
    assert.deepEqual(undoMoves(a, { ids: ['p1'] }), { restored: 1, skipped: [] })
    assert.deepEqual(ids(a), ['p1', 'p2'])
    assert.equal(moveCount(), 0)
  })

  it('照片已不在库里（被移出图库）时记录仍在：放回只改手动记录，不报错', () => {
    const a = manual('A', ['p1'])
    const b = manual('B', [])
    splitPhotos(a, { ids: ['p1'], action: 'move', to: b })
    db.prepare('DELETE FROM photos WHERE id = ?').run('p1')
    assert.deepEqual(activeMovesFrom(a).map((m) => m.photoId), ['p1'])
    assert.deepEqual(undoMoves(a, { ids: ['p1'] }), { restored: 1, skipped: [] })
    assert.equal(modeOf(a, 'p1'), 1)
    assert.equal(modeOf(b, 'p1'), null)
    db.prepare('INSERT INTO photos (id, dateTaken, isEdited) VALUES (?, ?, 0)').run('p1', wallFromDate(new Date(2025, 0, 1, 12, 0)))
  })
})

describe('撤销一次「移到相册」', () => {
  const snapshot = () => ['albums', 'album_photos', 'album_moves', 'album_move_batches', 'album_move_items', 'photos'].map((table) =>
    db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
  const manualRows = () => db.prepare('SELECT * FROM album_photos ORDER BY albumId, photoId').all()
  const unchanged = (fn: () => void, status: number) => {
    const before = snapshot()
    throwsApi(fn, status)
    assert.deepEqual(snapshot(), before)
  }

  it('同批含手动和按条件收纳、目标已有和原先排除的照片，逐条恢复两侧手动记录和实际成员', () => {
    const a = createAlbum({ name: 'A', filter: { dateTo: '2025-01-01' } }).id
    const b = createAlbum({ name: 'B', filter: { dateFrom: '2025-01-02' } }).id
    addPhotos(a, { ids: ['p6', 'p7'] })
    addPhotos(b, { ids: ['p1'] })
    removePhotos(b, { ids: ['p7'] })
    const before = manualRows()
    const move = splitPhotos(a, { ids: ['p1', 'p2', 'p6', 'p7', 'p2', 'unknown', 'p9'], action: 'move', to: b })
    assert.deepEqual(move.skipped, ['unknown', 'p9'])
    assert.equal(move.changed, 4)
    assert.deepEqual(ids(a), ['p3', 'p4', 'p5'])
    assert.deepEqual(ids(b), ['p1', 'p10', 'p2', 'p6', 'p7', 'p8', 'p9'])
    assert.deepEqual(undoSplit(a, move.undo), { restored: 4 })
    assert.deepEqual(ids(a), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
    assert.deepEqual(ids(b), ['p1', 'p10', 'p6', 'p8', 'p9'])
    assert.deepEqual(manualRows(), before)
    assert.deepEqual(db.prepare('SELECT photoId,toAlbumId FROM album_moves').all(), [{ photoId: 'p7', toAlbumId: 0 }])
    unchanged(() => undoSplit(a, move.undo), 409)
  })

  it('只撤销本批。另一批、新相册本身、复制和无关照片都保留', () => {
    const a = manual('A', ['p1', 'p2', 'p3'])
    const first = splitPhotos(a, { ids: ['p1'], action: 'move', to: { name: 'B' } })
    const b = first.album.id
    const second = splitPhotos(a, { ids: ['p2'], action: 'move', to: b })
    assert.equal(splitPhotos(a, { ids: ['p3'], action: 'copy', to: b }).undo, undefined)
    undoSplit(a, first.undo)
    assert.deepEqual([ids(a), ids(b)], [['p1', 'p3'], ['p2', 'p3']])
    undoSplit(a, second.undo)
    assert.deepEqual([ids(a), ids(b)], [['p1', 'p2', 'p3'], ['p3']])
  })

  it('同一毫秒目标移出再加入、原相册放回再移走，旧凭据都不改后来的选择', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    const move = () => splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b }).undo
    const first = move()
    removePhotos(b, { ids: ['p1'] })
    addPhotos(b, { ids: ['p1'] })
    assert.deepEqual(undoSplit(a, first), { restored: 1, skipped: 1 })
    assert.deepEqual([ids(a), ids(b)], [['p2'], ['p1']])
    unchanged(() => undoSplit(a, first), 409)
    addPhotos(a, { ids: ['p1', 'p2'] })
    const next = move()
    unchanged(() => undoSplit(a, first), 409)
    undoSplit(a, next)
    assert.deepEqual([ids(a), ids(b)], [['p1', 'p2'], ['p1']])
  })

  it('拒绝跨相册、缺少凭据、篡改数量或记录、缺失记录', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    const { undo } = splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
    unchanged(() => undoSplit(b, undo), 409)
    for (const data of [null, { ids: ['p1'] }, { ...undo, count: 0 }, { ...undo, firstId: 1.5 }, { ...undo, signature: '' }]) {
      unchanged(() => undoSplit(a, data), 400)
    }
    unchanged(() => undoSplit(a, { ...undo, count: 1 }), 409)
    unchanged(() => undoSplit(a, { ...undo, signature: '0'.repeat(64) }), 409)
    db.exec("UPDATE album_moves SET toPrevMode = -1 WHERE photoId = 'p2'")
    assert.deepEqual(undoSplit(a, undo), { restored: 1, skipped: 1 })
    assert.deepEqual([ids(a), ids(b)], [['p1'], ['p2']])
    unchanged(() => undoSplit(a, undo), 409)
    db.exec("DELETE FROM album_moves WHERE photoId = 'p2'")
    unchanged(() => undoSplit(a, undo), 409)
  })

  const conflicts: [string, (a: number, b: number) => unknown, number?][] = [
    ['原相册放回', (a) => addPhotos(a, { ids: ['p2'] })],
    ['又复制到目标相册', (_, b) => splitPhotos(manual('C', ['p2']), { ids: ['p2'], action: 'copy', to: b })],
    ['修改原相册条件', (a) => updateAlbum(a, { filter: null })],
    ['修改目标相册条件', (_, b) => updateAlbum(b, { filter: { dateTo: '2025-01-01' } })],
    ['照片不再符合条件', () => db.exec("UPDATE photos SET dateTaken = NULL WHERE id = 'p2'")],
    ['更换图库', () => db.exec("UPDATE photos SET scanRoot = 'other' WHERE id = 'p2'")],
    ['文件大小变化', () => db.exec("UPDATE photos SET fileSize = 2048 WHERE id = 'p2'")],
    ['文件修改时间变化', () => db.exec("UPDATE photos SET lastModified = '2025-02-01T00:00:00.000Z' WHERE id = 'p2'")],
    ['主文件类型变化', () => db.exec("UPDATE photos SET mimeType = 'image/x-raw' WHERE id = 'p2'")],
    ['文件大小和修改时间相同但重建的缩略图版本变化', () => db.exec("UPDATE photos SET thumbnailUrl = '/thumb/p2.webp?v=1234567890' WHERE id = 'p2'")],
    ['照片移出图库', () => db.exec("DELETE FROM photos WHERE id = 'p2'")],
    ['删除目标相册', (_, b) => deleteAlbum(b), 404],
    ['删除原相册', (a) => deleteAlbum(a), 404],
  ]
  for (const [name, change, status = 409] of conflicts) {
    it(`${name}后保留冲突项，只恢复能核实的照片`, () => {
      const a = createAlbum({ name: 'A', filter: { dateTo: '2025-01-01' } }).id
      const b = manual('B', [])
      const { undo } = splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
      // 用外层事务复原测试照片
      db.exec('BEGIN')
      try {
        change(a, b)
        if (status === 404 || name.startsWith('修改')) {
          unchanged(() => undoSplit(a, undo), status)
        } else {
          const affected = () => db.prepare("SELECT * FROM album_photos WHERE photoId='p2' ORDER BY albumId").all()
          const before = affected()
          assert.deepEqual(undoSplit(a, undo), { restored: 1, skipped: 1 })
          assert.deepEqual(affected(), before)
          assert.ok(ids(a).includes('p1'))
          assert.ok(!ids(b).includes('p1'))
          unchanged(() => undoSplit(a, undo), 409)
        }
      } finally {
        db.exec('ROLLBACK')
      }
    })
  }

  it('第二张写入失败时，第一张、移动记录和两本相册都回滚，凭据仍可重试', () => {
    const a = manual('A', ['p1', 'p2'])
    const b = manual('B', [])
    const { undo } = splitPhotos(a, { ids: ['p1', 'p2'], action: 'move', to: b })
    const before = snapshot()
    db.exec("CREATE TEMP TRIGGER fail_second BEFORE DELETE ON album_moves WHEN OLD.photoId = 'p2' BEGIN SELECT RAISE(ABORT, 'fail_second'); END")
    try {
      assert.throws(() => undoSplit(a, undo), /fail_second/)
      assert.deepEqual(snapshot(), before)
    } finally {
      db.exec('DROP TRIGGER fail_second')
    }
    undoSplit(a, undo)
    assert.deepEqual([ids(a), ids(b)], [['p1', 'p2'], []])
  })
})
