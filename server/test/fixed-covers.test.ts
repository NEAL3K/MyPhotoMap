import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import Database from 'better-sqlite3'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, closeDB, prepareDB } = await import('../src/db')
const { createAlbum, updateAlbum, getAlbum, previewCover, deleteAlbum } = await import('../src/services/albums')
const { canChangeLibraryCover, libraryCovers, pinLibraryCover, changeLibraryCovers, moveLibraryCovers } = await import('../src/services/libraryCovers')
const { keyOf, setLastScanAt } = await import('../src/services/librarySettings')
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

test('完成首次扫描才固定，新增五星和成片、缺缩略图、重启均保留原格序', () => {
  const first = ids()
  assert.equal(saved().length, 0)
  setLastScanAt(root)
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
  const preview = previewCover({ albumId: id, filter, excludeCoverId: 'p2' })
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
  moveLibraryCovers(root, 'D:/coast')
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

test('手选封面改回自动时先预览，交换相纸后再保存，入桶恢复不影响其他格', () => {
  const db = getDB()
  const a = createAlbum({ name: 'a', filter, coverPhotoId: 'p4' })
  const [, back, last] = a.previewPhotoIds
  db.prepare('UPDATE photos SET rating=5 WHERE id=?').run(back)
  const preview = previewCover({ albumId: a.id, filter, excludeCoverId: 'p4' })
  assert.deepEqual(preview.photos.map(p => p.id), [back, 'p4', last])
  assert.deepEqual(getAlbum(a.id).previewPhotoIds, a.previewPhotoIds)
  const changed = updateAlbum(a.id, { autoCoverId: back })
  assert.equal(changed.coverSelectedId, null)
  assert.deepEqual(changed.previewPhotoIds, [back, 'p4', last])
  db.prepare("INSERT INTO trash(photoId,addedAt) VALUES(?,'2026')").run(back)
  const temporary = getAlbum(a.id)
  assert.notEqual(temporary.coverPhotoId, back)
  assert.deepEqual(temporary.previewPhotoIds.slice(1), ['p4', last])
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
