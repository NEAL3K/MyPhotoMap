import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { useTempHome } from './helpers'
import { isAllSelected, toggleAllSelected } from '../../web/src/utils/gallerySelection'

describe('画廊全选：按钮状态与点击结果', () => {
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
