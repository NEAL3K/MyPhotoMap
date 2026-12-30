import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { useTempHome } from './helpers'
import { isAllSelected, outsideResults, pickAll, pickCard, pickedCards, pickedInLibrary, toggleAllSelected } from '../../web/src/utils/gallerySelection'

describe('垃圾桶全选：按钮状态与点击结果', () => {
  const cards = new Map([['a', ['a']], ['b', ['b', 'b2', 'b3']]])

  it('没全选时选上全部卡片，已全选时清空', () => {
    const all = toggleAllSelected(cards, new Set(['a']))
    assert.deepEqual([...all], ['a', 'b'])
    assert.equal(isAllSelected(cards, all), true)
    assert.equal(toggleAllSelected(cards, all).size, 0)
  })

  it('筛选放宽后回到未全选；收窄后剩下的都已选则仍是全选', () => {
    const selected = new Set(['a', 'b'])
    assert.equal(isAllSelected(new Map([...cards, ['c', ['c']]]), selected), false)
    assert.equal(isAllSelected(new Map([['b', ['b']]]), selected), true)
  })

  it('没有任何卡片时不算全选', () => {
    assert.equal(isAllSelected(new Map(), new Set()), false)
  })
})

describe('画廊勾选：换条件后保留', () => {
  // 换条件前 b 组有三张命中，换条件后只剩 b2，另外多出 c 组
  const before = new Map([['a', ['a']], ['b', ['b', 'b2', 'b3']]])
  const after = new Map([['b2', ['b2']], ['c', ['c', 'c2']]])
  const ids = (picked: ReadonlySet<string>) => [...picked].sort()
  const spots = (...list: string[]) => list.map((id) => ({ id }))

  it('换条件不改变已选照片，写得出几张不在结果中，也不带上没勾过的照片', () => {
    const picked = pickCard(pickCard(new Set(), before, spots('a', 'b'), { id: 'a' }, null, false), before, spots('a', 'b'), { id: 'b' }, { id: 'a' }, false)
    assert.deepEqual(ids(picked), ['a', 'b', 'b2', 'b3'])
    assert.deepEqual([...pickedCards(after, picked).all], ['b2'])
    assert.deepEqual(ids(outsideResults(picked, [{ id: 'b2' }, { id: 'c' }, { id: 'c2' }])), ['a', 'b', 'b3'])
  })

  it('全选只加上当前结果，取消全选只去掉当前结果', () => {
    const all = pickAll(new Set(['a']), after)
    assert.deepEqual(ids(all), ['a', 'b2', 'c', 'c2'])
    assert.deepEqual(ids(pickAll(all, after)), ['a'])
  })

  it('一组里只选了几张时标为部分选中，点一下选上整组，再点去掉整组', () => {
    const some = new Set(['a', 'c'])
    assert.deepEqual([...pickedCards(after, some).some], ['c'])
    const whole = pickCard(some, after, spots('b2', 'c'), { id: 'c' }, null, false)
    assert.deepEqual(ids(whole), ['a', 'c', 'c2'])
    assert.deepEqual(ids(pickCard(whole, after, spots('b2', 'c'), { id: 'c' }, null, false)), ['a'])
  })

  it('Shift+点击只加上范围内的卡片，结果以外的不变', () => {
    assert.deepEqual(ids(pickCard(new Set(['a', 'b2']), after, spots('b2', 'c'), { id: 'c' }, { id: 'b2' }, true)), ['a', 'b2', 'c', 'c2'])
  })

  it('同一张照片在综合搜索的两段里都有时，Shift+点击只选同一段里的范围', () => {
    const cards = new Map(['a', 'b', 'c', 'd', 'e'].map((id) => [id, [id]]))
    const order = [...['a', 'b', 'c', 'd'].map((id) => ({ id, part: 'name' })), ...['e', 'a', 'b'].map((id) => ({ id, part: 'ocr' }))]
    const pick = (at: { id: string; part: string }, anchor: { id: string; part: string }) => ids(pickCard(new Set([anchor.id]), cards, order, at, anchor, true))
    assert.deepEqual(pick({ id: 'e', part: 'ocr' }, { id: 'a', part: 'ocr' }), ['a', 'e'])
    assert.deepEqual(pick({ id: 'b', part: 'ocr' }, { id: 'a', part: 'ocr' }), ['a', 'b'])
    assert.deepEqual(pick({ id: 'b', part: 'name' }, { id: 'a', part: 'name' }), ['a', 'b'])
    // 起点在上一段、终点在下一段时，中间的都算
    assert.deepEqual(pick({ id: 'e', part: 'ocr' }, { id: 'c', part: 'name' }), ['c', 'd', 'e'])
    // 起点那张已经不显示：只切换点的这一张
    assert.deepEqual(pick({ id: 'b', part: 'ocr' }, { id: 'x', part: 'ocr' }), ['b', 'x'])
  })

  it('照片已从图库删除时从已选里去掉', () => {
    assert.deepEqual(ids(pickedInLibrary(new Set(['a', 'c']), [{ id: 'c' }, { id: 'd' }])), ['c'])
  })
})

describe('几千张一次加入 / 移出相册', () => {
  const env = useTempHome()
  const ids = Array.from({ length: 6000 }, (_, i) => `p${i}`)
  let albums: typeof import('../src/services/albums')

  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const insert = getDB().prepare('INSERT INTO photos (id) VALUES (?)')
    getDB().transaction(() => ids.forEach((id) => insert.run(id)))()
    albums = await import('../src/services/albums')
  })
  after(() => env.cleanup())

  it('全部写入，不截断', () => {
    const { id } = albums.createAlbum({ name: '全选' })
    assert.equal(albums.addPhotos(id, { ids }).changed, ids.length)
    assert.equal(albums.getAlbum(id).photoCount, ids.length)
    assert.equal(albums.removePhotos(id, { ids }).changed, ids.length)
    assert.equal(albums.getAlbum(id).photoCount, 0)
  })

  it('超过 20000 张整批拒绝', () => {
    const { id } = albums.createAlbum({ name: '超限' })
    const tooMany = Array.from({ length: 20001 }, (_, i) => `p${i}`)
    assert.throws(() => albums.addPhotos(id, { ids: tooMany }), /一次最多 20000 张/)
    assert.equal(albums.getAlbum(id).photoCount, 0)
  })
})

describe('地点对话框的全选：选项是照片 id', () => {
  it('部分选中时点了选上全部，全选后点了清空', () => {
    const ids = new Set(['a', 'b'])
    const all = toggleAllSelected(ids, new Set(['b']))
    assert.deepEqual([...all], ['a', 'b'])
    assert.equal(isAllSelected(ids, all), true)
    assert.equal(toggleAllSelected(ids, all).size, 0)
  })
})
