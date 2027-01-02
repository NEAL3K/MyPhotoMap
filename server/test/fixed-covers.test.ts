import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import Database from 'better-sqlite3'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, closeDB, prepareDB } = await import('../src/db')
const { createAlbum, updateAlbum, getAlbum, previewCover, deleteAlbum } = await import('../src/services/albums')
const { canChangeLibraryCover, libraryCovers, pinLibraryCover, changeLibraryCovers, moveLibraryCovers } = await import('../src/services/libraryCovers')
const { keyOf, setLastScanAt } = await import('../src/services/librarySettings')
const { enqueueTask, cancelTask, hasActiveTask } = await import('../src/services/tasks')
const { savedCovers } = await import('../src/services/autoCovers')
const root = 'D:/samples'
const filter = { cities: ['Coast'] }
const covers = (missing: string[] = []) => libraryCovers([root], missing).get(root)!
const ids = () => covers().map(c => c.id)
const saved = () => savedCovers('library', keyOf(root))
function add(n: number) {
  getDB().prepare('INSERT INTO photos(id, scanRoot, city, thumbnailUrl, dateTaken) VALUES (?, ?, ?, ?, ?)')
    .run('p' + n, root, 'Coast', '/thumb/' + n, `2026-01-${String(n).padStart(2,'0')}T12:00:00`)
}
prepareDB()
beforeEach(() => {
  getDB().exec("DELETE FROM albums; DELETE FROM trash; DELETE FROM photos; DELETE FROM settings WHERE key='libraryLastScanAt'")
  for (let n = 1; n <= 22; n++) add(n)
})
after(() => home.cleanup())

test('没有扫描时间的老图库也能固定和重选，新增五星和成片、缺缩略图、重启均保留原格序', () => {
  const first = ids()
  assert.ok(canChangeLibraryCover(root))
  const next = changeLibraryCovers(root, { action: 'single', slot: 0 })
  assert.notEqual(next.covers[0].id, first[0])
  changeLibraryCovers(root, { action: 'undo', token: next.undoToken })
  assert.deepEqual(ids(), first)
  assert.equal(saved().length, 9)
  const a = createAlbum({ name: 'a', filter })
  add(23)
  getDB().exec("UPDATE photos SET rating=5, portfolioPick=1 WHERE id='p23'")
  closeDB()
  prepareDB()
  assert.deepEqual(covers(first).map(c => c.id), first)
  assert.deepEqual(getAlbum(a.id).previewPhotoIds, a.previewPhotoIds)
  assert.equal(createAlbum({ name: 'b', filter }).coverPhotoId, 'p23')
})

test('旧册首次按最早成片固定，预览不落库，保存采用预览编号并对调后两格', () => {
  const db = getDB()
  db.exec("UPDATE photos SET rating=5 WHERE id='p3'; UPDATE photos SET portfolioPick=1 WHERE id='p2'")
  const id = Number(db.prepare("INSERT INTO albums(name,filter,createdAt,updatedAt) VALUES('old',?,'2020','2020')")
    .run(JSON.stringify(filter)).lastInsertRowid)
  assert.equal(getAlbum(id, false).coverPhotoId, 'p2')
  assert.deepEqual(savedCovers('album', String(id)), [])
  const a = getAlbum(id)
  assert.equal(a.coverPhotoId, 'p2')
  db.exec("UPDATE photos SET portfolioPick=1 WHERE id='p1'")
  const preview = previewCover({ albumId: id, filter, excludeCoverIds: ['p2'] })
  assert.equal(preview.coverPhotoId, 'p3')
  assert.deepEqual(getAlbum(id).previewPhotoIds, a.previewPhotoIds)
  const next = updateAlbum(id, { autoCoverId: preview.coverPhotoId })
  assert.equal(next.coverPhotoId, 'p3')
  const [front, second, third] = next.previewPhotoIds
  assert.deepEqual(updateAlbum(id, { autoCoverId: second }).previewPhotoIds, [second, front, third])
  deleteAlbum(id)
  assert.deepEqual(savedCovers('album', String(id)), [])
})

test('入桶只补一格，恢复原图，删除后备用升为主图，移出图库不能继续显示', () => {
  setLastScanAt(root)
  const db = getDB()
  const initial = ids()
  const trash = db.prepare("INSERT INTO trash(photoId,addedAt) VALUES(?,'2026')")
  trash.run(initial[0])
  const replacement = ids()
  assert.notEqual(replacement[0], initial[0])
  assert.deepEqual(replacement.slice(1), initial.slice(1))
  db.exec('DELETE FROM trash')
  assert.deepEqual(ids(), initial)
  db.prepare('DELETE FROM photos WHERE id=?').run(initial[0])
  assert.deepEqual(ids(), replacement)
  assert.equal(saved().length, 9)
  db.prepare("UPDATE photos SET scanRoot='other' WHERE id=?").run(initial[1])
  assert.ok(!ids().includes(initial[1]))
})

test('单格与整组重选、单格与全部解除手选均可撤销，撤销保留之后的修改', () => {
  setLastScanAt(root)
  const first = ids()
  pinLibraryCover(root, 8, first[0])
  const fixed = covers()
  assert.equal(fixed[0].id, first[8])
  assert.equal(fixed[8].id, first[0])
  for (const input of [{ action: 'single', slot: 0 }, { action: 'single', slot: 8 }, { action: 'reset' }, { action: 'group' }] as const) {
    const changed = changeLibraryCovers(root, input)
    assert.notDeepEqual(changed.covers, fixed)
    if (input.action === 'group') assert.deepEqual(changed.covers[8], fixed[8])
    assert.deepEqual(changeLibraryCovers(root, { action: 'undo', token: changed.undoToken }).covers, fixed)
  }
  const change = changeLibraryCovers(root, { action: 'group' })
  const later = change.covers[2].id
  pinLibraryCover(root, 2, later)
  changeLibraryCovers(root, { action: 'undo', token: change.undoToken })
  assert.equal(covers()[2].id, later)
  assert.ok(covers()[2].pinned)
  const target = keyOf('D:/coast')
  getDB().prepare("INSERT INTO auto_covers VALUES('library', ?, 0, 0, 'p1')").run(target)
  getDB().prepare("INSERT INTO library_covers VALUES(?, 2, 'p1')").run(target)
  moveLibraryCovers(root, 'D:/coast')
  assert.equal(getDB().prepare('SELECT photoId FROM library_covers WHERE library=? AND slot=2').pluck().get(target), later)
  assert.equal(saved().length, 0)
  assert.equal(savedCovers('library', keyOf('D:/coast')).length, 9)
})

test('写锁期间保留首次结果，释放后原样补写', () => {
  setLastScanAt(root)
  const db = getDB()
  const writer = new Database(db.name)
  try {
    writer.exec('BEGIN IMMEDIATE')
    const first = ids()
    assert.equal(db.prepare('SELECT count(*) FROM auto_covers').pluck().get(), 0)
    const other = Array.from({ length: 22 }, (_, i) => 'p' + (i + 1)).find(id => !first.includes(id))
    writer.prepare('UPDATE photos SET rating=5 WHERE id=?').run(other)
    writer.exec('COMMIT')
    assert.deepEqual(ids(), first)
    assert.equal(saved().length, 9)
  } finally { writer.close() }
})

test('满格和不足时稳定读取均不查候选、不写入', t => {
  const db = getDB()
  setLastScanAt(root)
  const a = createAlbum({ name: 'a', filter })
  const prepare = t.mock.method(db, 'prepare')
  for (const size of [9, 2]) {
    if (size === 2) db.exec("DELETE FROM photos WHERE id NOT IN ('p1','p2')")
    assert.equal(ids().length, size)
    assert.equal(canChangeLibraryCover(root), size === 9)
    getAlbum(a.id)
    prepare.mock.resetCalls()
    ids()
    getAlbum(a.id)
    const statements = prepare.mock.calls.map(c => String(c.arguments[0]))
    assert.deepEqual(statements.filter(sql => /^(INSERT|DELETE|UPDATE)|ORDER BY (CASE WHEN p.rating|\(p.dateTaken)|AS extreme[\s\S]*ORDER BY/i.test(sql.trim())), [])
  }
})

test('从未固定主图时改回自动只补首格，入桶恢复不影响其他格', () => {
  const db = getDB()
  const a = createAlbum({ name: 'a', filter, coverPhotoId: 'p4' })
  const [, back, last] = a.previewPhotoIds
  db.prepare('UPDATE photos SET rating=5 WHERE id=?').run(back)
  const preview = previewCover({ albumId: a.id, filter, coverPhotoId: null })
  const front = preview.coverPhotoId!
  assert.deepEqual(preview.photos.map(p => p.id), [front, back, last])
  assert.deepEqual(getAlbum(a.id).previewPhotoIds, a.previewPhotoIds)
  const changed = updateAlbum(a.id, { coverPhotoId: null })
  assert.equal(changed.coverSelectedId, null)
  assert.deepEqual(changed.previewPhotoIds, [front, back, last])
  db.prepare("INSERT INTO trash(photoId,addedAt) VALUES(?,'2026')").run(front)
  const temporary = getAlbum(a.id)
  assert.notEqual(temporary.coverPhotoId, front)
  assert.deepEqual(temporary.previewPhotoIds.slice(1), [back, last])
  db.exec('DELETE FROM trash')
  assert.deepEqual(getAlbum(a.id).previewPhotoIds, changed.previewPhotoIds)
})

test('图库未显示的手选格入桶，整组重选仍保留手选及其替代图', () => {
  const db = getDB()
  setLastScanAt(root)
  const id = ids()[8]
  pinLibraryCover(root, 8, id)
  db.prepare("INSERT INTO trash(photoId,addedAt) VALUES(?,'2026')").run(id)
  const temporary = covers()[8]
  assert.ok(temporary.hasPin && !temporary.pinned)
  const result = changeLibraryCovers(root, { action: 'group' })
  assert.deepEqual(result.covers[8], temporary)
  db.exec('DELETE FROM trash')
  assert.equal(covers()[8].id, id)
  assert.ok(covers()[8].pinned)
})

test('首次扫描在排队或运行时只显示，取消后立即固定并允许重选', async () => {
  const pending = Promise.withResolvers<void>()
  const first = enqueueTask({ kind: 'scan', target: 'D:/other', run: () => pending.promise })
  const running = Promise.withResolvers<void>()
  const second = enqueueTask({ kind: 'scan', target: root, run: () => running.promise })
  try {
    assert.equal(second.task.status, 'queued')
    assert.equal(ids().length, 9)
    assert.equal(saved().length, 0)
    assert.equal(canChangeLibraryCover(root), false)
    getDB().exec("UPDATE photos SET scanRoot='stable', city='Hill' WHERE id='p22'")
    const mixed = createAlbum({ name: '跨图库', filter: { cities: ['Hill','Coast'] } })
    const stable = createAlbum({ name: '不在扫描中', filter: { cities: ['Hill'] } })
    const rows = () => savedCovers('album', String(mixed.id))
    assert.equal(rows().length, 0)
    assert.equal(savedCovers('album', String(stable.id)).length, 1)
    assert.equal(updateAlbum(mixed.id, { coverPhotoId: 'p2' }).coverSelectedId, 'p2')
    assert.equal(rows().length, 0)
    updateAlbum(mixed.id, { autoCoverId: 'p3' })
    assert.equal(rows()[0].photoId, 'p3')
    pending.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(!hasActiveTask('scan', first.task.target))
    assert.throws(() => changeLibraryCovers(root, { action: 'group' }), /扫描/)
    cancelTask(second.task.id)
    running.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(hasActiveTask('scan', root), false)
    assert.equal(ids().length, 9)
    assert.equal(saved().length, 9)
    assert.ok(canChangeLibraryCover(root))
  } finally { pending.resolve(); running.resolve() }
})

test('连续预览按档和拍摄先后排除本轮已看照片，耗尽后重新开始，限制请求长度', () => {
  getDB().exec("DELETE FROM photos WHERE id NOT IN ('p1','p2','p3','p4','p5','p6'); UPDATE photos SET rating=5 WHERE id='p6'; UPDATE photos SET portfolioPick=1 WHERE id IN ('p4','p5'); UPDATE photos SET rating=4 WHERE id='p3'")
  const a = createAlbum({ name: '连续预览', filter })
  const seen = [a.coverPhotoId!]
  const preview = () => previewCover({ albumId: a.id, filter, excludeCoverIds: seen })
  for (let n = 0; n < 5; n++) seen.push(preview().coverPhotoId!)
  assert.deepEqual(seen, ['p6','p4','p5','p3','p1','p2'])
  assert.equal(preview().restarted, true)
  assert.equal(preview().coverPhotoId, 'p6')
  assert.deepEqual(getAlbum(a.id).previewPhotoIds, a.previewPhotoIds)
  assert.throws(() => previewCover({ albumId: a.id, filter, excludeCoverIds: Array(129).fill('p1') }), /无效/)
})

test('重新挑选保存后再手选，改回自动复用之前固定的编号，失效才补选', () => {
  const a = createAlbum({ name: '恢复自动', filter })
  const b = previewCover({ albumId: a.id, filter, excludeCoverIds: [a.coverPhotoId] }).coverPhotoId!
  updateAlbum(a.id, { autoCoverId: b })
  updateAlbum(a.id, { coverPhotoId: 'p9' })
  getDB().exec("UPDATE photos SET rating=5 WHERE id='p8'")
  const restore = () => previewCover({ albumId: a.id, filter, coverPhotoId: null }).coverPhotoId
  assert.equal(restore(), b)
  assert.equal(getAlbum(a.id).coverPhotoId, 'p9')
  assert.equal(updateAlbum(a.id, { coverPhotoId: null }).coverPhotoId, b)
  updateAlbum(a.id, { coverPhotoId: 'p9' })
  assert.equal(updateAlbum(a.id, { coverPhotoId: null }).coverPhotoId, b)
  updateAlbum(a.id, { coverPhotoId: 'p9' })
  getDB().prepare('DELETE FROM photos WHERE id=?').run(b)
  assert.equal(restore(), 'p8')
})

test('清除手选不覆盖入桶的自动主图，恢复后回到原图', () => {
  const a = createAlbum({ name: '入桶', filter })
  updateAlbum(a.id, { coverPhotoId: 'p9' })
  getDB().exec("INSERT INTO trash(photoId,addedAt) VALUES('p1','2026'),('p9','2026')")
  assert.equal(previewCover({ albumId: a.id, filter, coverPhotoId: 'p9' }).reason, 'trash')
  getDB().exec("DELETE FROM trash WHERE photoId='p9'")
  const backup = previewCover({ albumId: a.id, filter, coverPhotoId: null }).coverPhotoId
  assert.notEqual(backup, 'p1')
  assert.equal(updateAlbum(a.id, { coverPhotoId: null }).coverPhotoId, backup)
  getDB().exec('DELETE FROM trash')
  assert.equal(getAlbum(a.id).coverPhotoId, 'p1')
})

test('没有手选时清除封面不改变已固定的三张', () => {
  const a = createAlbum({ name: '自动', filter })
  getDB().exec("UPDATE photos SET rating=5 WHERE id='p8'")
  assert.deepEqual(updateAlbum(a.id, { coverPhotoId: null }).previewPhotoIds, a.previewPhotoIds)
})

test('撤销手选对调恢复两格，其他窗口已改过时报告零格', () => {
  const [a,b,c] = ids()
  const pin = (slot: number, photoId: string) => changeLibraryCovers(root, { action: 'pin', slot, photoId })
  pin(0, a)
  pin(1, b)
  const swap = pin(0, b)
  assert.deepEqual(ids().slice(0,2), [b,a])
  assert.equal(changeLibraryCovers(root, { action: 'undo', token: swap.undoToken }).restored, 2)
  assert.deepEqual(ids().slice(0,2), [a,b])
  const first = pin(0,c)
  pin(0,b)
  assert.equal(changeLibraryCovers(root, { action: 'undo', token: first.undoToken }).restored, 0)
})

test('图库连续换图跳过本轮旧图，同档先用普通比例，用尽才开始下一轮', () => {
  const shown = ids()
  getDB().exec('UPDATE photos SET aspectRatio=4')
  const normal = Array.from({ length: 22 }, (_, i) => 'p' + (i + 1)).find(id => !shown.includes(id))
  getDB().prepare('UPDATE photos SET aspectRatio=1 WHERE id=?').run(normal)
  let excludeCoverIds: string[] = []
  for (let i=0; i<14; i++) {
    const result = changeLibraryCovers(root, { action: 'single', slot: 0, excludeCoverIds })
    const id = result.covers[0].id
    if (!i) assert.equal(id, normal)
    assert.equal(shown.includes(id), i === 13)
    shown.push(id)
    excludeCoverIds = result.nextHistory!
  }
})
