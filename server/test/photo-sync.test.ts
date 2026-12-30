import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { coalesce, mergePhotos, patchPhotos } from '../../web/src/utils/photoSync'
import { pickedCards } from '../../web/src/utils/gallerySelection'

describe('前端收到改动后更新照片', () => {
  it('重新读取时同一张照片沿用原对象，增删按新结果', () => {
    const a = { id: 'a', previewUrl: null as string | null, name: '旧' }
    const out = mergePhotos([a, { id: 'gone', previewUrl: null, name: '' }], [{ id: 'b', previewUrl: null, name: '' }, { id: 'a', previewUrl: null, name: '新' }])
    assert.deepEqual(out.map((p) => p.id), ['b', 'a'])
    assert.equal(out[1], a)
    assert.equal(a.name, '新')
  })

  it('现场生成地址不被同一张预览的文件地址替换；其他变化照常更新', () => {
    const one = (old: string | null, next: string | null) => mergePhotos([{ id: 'a', previewUrl: old }], [{ id: 'a', previewUrl: next }])[0].previewUrl
    assert.equal(one('/api/photos/a/screen', '/screen/a.jpg?v=1'), '/api/photos/a/screen')
    assert.equal(one('/api/photos/a/screen', null), null)
    assert.equal(one('/screen/a.jpg?v=1', '/api/photos/a/screen'), '/api/photos/a/screen')
  })

  it('写入字段：没有变化或照片不在列表里时返回 false', () => {
    const items = [{ id: 'a', isFinal: 0 }]
    assert.equal(patchPhotos(items, [{ id: 'a', isFinal: 1 }]), true)
    assert.equal(items[0].isFinal, 1)
    assert.equal(patchPhotos(items, [{ id: 'a', isFinal: 1 }]), false)
    assert.equal(patchPhotos(items, [{ id: 'x', isFinal: 1 }]), false)
  })

  it('连续多次通知合并成一次读取；读取期间来的通知之后再读一次', async () => {
    let runs = 0
    const trigger = coalesce(async () => { runs++; await sleep(30) }, 5)
    trigger(); trigger(); trigger()
    await sleep(15)
    assert.equal(runs, 1)
    trigger(); trigger()
    await sleep(80)
    assert.equal(runs, 2)
  })

  it('组的封面换了仍保持选中，新加进来的成员没勾过则标为部分选中', () => {
    const cards = new Map([['b', ['b', 'c']], ['d', ['d']]])
    assert.deepEqual([...pickedCards(cards, new Set(['b', 'c'])).all], ['b'])
    assert.deepEqual([...pickedCards(cards, new Set(['c'])).some], ['b'])
  })
})
