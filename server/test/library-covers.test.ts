import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { clearLibraryCovers, libraryCovers, moveLibraryCovers, pinLibraryCover } = await import('../src/services/libraryCovers')
prepareDB()
const db = getDB()
after(() => home.cleanup())

const A = 'D:/demo/a'
const B = 'D:/demo/b'
/** day 是拍摄日期，final 是不是成片，stars 是星级，ratio 是宽高比 */
const add = (id: string, o: { root?: string; day?: number; final?: boolean; stars?: number; ratio?: number } = {}) =>
  db.prepare('INSERT INTO photos (id, storageKey, scanRoot, thumbnailUrl, dateTaken, aspectRatio, portfolioPick, rating) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, `${o.root ?? A}/${id}.jpg`, o.root ?? A, `/thumb/${id}.webp`, `2026-01-${String(o.day ?? 1).padStart(2, '0')}T10:00:00.000`, o.ratio ?? 1.5, o.final ? 1 : null, o.stars ?? null)
const covers = (root = A) => libraryCovers([A, B]).get(root)!
const ids = (root = A) => covers(root).map((c) => c.id)

beforeEach(() => db.exec('DELETE FROM library_covers; DELETE FROM trash; DELETE FROM photos'))

describe('图库封面自动挑选', () => {
  it('先用成片，不够再用其他照片补；同一档里全景和长截图排最后', () => {
    add('final-old', { final: true, day: 1 })
    add('final-new', { final: true, day: 9 })
    add('final-pano', { final: true, day: 20, ratio: 4 })
    for (let i = 0; i < 8; i++) add(`rest-${i}`, { day: i + 1 })
    add('0-tall', { ratio: 0.3 })
    const got = ids()
    assert.deepEqual(got.slice(0, 3), ['final-new', 'final-old', 'final-pano'])
    assert.equal(got.length, 9)
    assert.ok(!got.includes('0-tall'))
    assert.deepEqual(ids(), got, '每次读取结果一样')
  })

  it('先后是五星、成片、四星、其他，选过的那一格不动', () => {
    for (let i = 0; i < 12; i++) add(`0-rest-${i}`, { day: i + 1, stars: i % 4 || undefined })
    add('four', { stars: 4, day: 30 })
    add('final', { final: true, day: 28 })
    add('final-four', { final: true, stars: 4, day: 27 })
    add('five', { stars: 5, day: 21 })
    add('final-five', { final: true, stars: 5, day: 20 })
    const got = ids()
    assert.deepEqual(got.slice(0, 5), ['five', 'final-five', 'final', 'final-four', 'four'])
    assert.equal(new Set(got).size, 9)
    pinLibraryCover(A, 0, '0-rest-0')
    db.prepare("UPDATE photos SET rating = 5 WHERE id = 'four'").run()
    assert.equal(ids()[0], '0-rest-0')
  })

  it('照片不够时有几张给几张，全景这时也用上', () => {
    add('p1')
    add('p2', { ratio: 5 })
    assert.deepEqual(ids(), ['p1', 'p2'])
  })
})

describe('选过的封面', () => {
  beforeEach(() => {
    for (let i = 0; i < 15; i++) add(`p${String(i).padStart(2, '0')}`, { day: i + 1 })
    add('other', { root: B })
  })

  it('选中的留在那一格，其他格子不动，同一张照片不出现两次', () => {
    const before = ids()
    const unused = Array.from({ length: 15 }, (_, i) => `p${String(i).padStart(2, '0')}`).find((id) => !before.includes(id))!
    assert.ok(pinLibraryCover(A, 2, unused))
    assert.deepEqual(ids(), before.with(2, unused))
    // 选一张本来自动挑在第 5 格的
    assert.ok(pinLibraryCover(A, 0, before[5]))
    assert.deepEqual(ids(), before.with(2, unused).with(0, before[5]).with(5, before[0]))
    // 把已经选在第 2 格的换到第 0 格：对调
    assert.ok(pinLibraryCover(A, 0, unused))
    assert.deepEqual([ids()[0], ids()[2]], [unused, before[5]])
    assert.equal(new Set(ids()).size, 9)
    assert.deepEqual(ids(B), ['other'], '每个图库各记各的')
    clearLibraryCovers(A)
    assert.deepEqual(ids(), before)
  })

  it('选过的照片放进垃圾桶、移出图库或被删除以后，那一格变回自动', () => {
    const pinned = () => covers().filter((c) => c.pinned).map((c) => c.id)
    const pick = ids()[4]
    pinLibraryCover(A, 0, pick)
    assert.deepEqual(pinned(), [pick])
    db.prepare("INSERT INTO trash (photoId, addedAt) VALUES (?, '2026-01-01')").run(pick)
    assert.deepEqual(pinned(), [])
    assert.ok(!ids().includes(pick))
    db.exec('DELETE FROM trash')
    assert.deepEqual(pinned(), [pick])
    db.prepare('UPDATE photos SET scanRoot = ? WHERE id = ?').run(B, pick)
    assert.deepEqual(pinned(), [])
    db.prepare('UPDATE photos SET scanRoot = ? WHERE id = ?').run(A, pick)
    db.prepare('DELETE FROM photos WHERE id = ?').run(pick)
    assert.deepEqual(pinned(), [])
    assert.equal(ids().length, 9)
  })

  it('不在这个图库里的照片选不了；改图库位置后跟着走', () => {
    assert.equal(pinLibraryCover(A, 0, 'other'), false)
    const pick = ids()[4]
    pinLibraryCover(A, 0, pick)
    db.prepare('UPDATE photos SET scanRoot = ? WHERE scanRoot = ?').run('E:/moved', A)
    moveLibraryCovers(A, 'E:/moved')
    assert.equal(libraryCovers(['E:/moved']).get('E:/moved')![0].id, pick)
  })
})
