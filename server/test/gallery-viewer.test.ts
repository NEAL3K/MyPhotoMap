import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { getAction, useShortcuts } from '../../web/src/composables/shortcuts'
import { englishLabel } from '../../web/src/composables/uiText'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'
import { groupPhotosByDate } from '../../web/src/utils/groupPhotosByDate'
import { galleryViewerOrder, resultPhotoId } from '../../web/src/utils/galleryViewer'
import { reselect } from '../../web/src/utils/gallerySelection'

function photo(id: string, dateTaken?: string, seqIndex?: number) {
  return {
    id, dateTaken, tzOffset: '+00:00',
    ...(seqIndex && { seqGroupId: 'series', seqKind: 'burst', seqIndex }),
  } as Photo
}

describe('画廊大图的翻看范围', () => {
  it('范围快捷键的名称、适用条件和冲突提示都能在英文界面显示', () => {
    const action = getAction('viewer.scope')
    assert.equal(englishLabel(action.label), 'Switch between filtered results and the entire gallery')
    assert.equal(englishLabel(action.hint!), 'Only when opened from filtered gallery results')
    const keys = useShortcuts()
    const clash = keys.rebind('viewer.scope', keys.keyOf('viewer.portfolio'))
    assert.equal(clash.reason, 'conflict')
    assert.equal(englishLabel(clash.by!), 'Toggle edited status')
    assert.equal(keys.keyOf('viewer.scope'), 'g')
  })

  const photos = [
    photo('unknown'), photo('end', '2025-05-01T00:00:01', 3),
    photo('middle', '2025-04-30T23:59:59', 2), photo('later', '2025-05-01T00:10:00'),
    photo('cover', '2025-04-30T23:59:57', 1), photo('single', '2025-04-30T23:59:58'),
    { ...photo('pair', '2025-04-30T16:30:00'), fileKind: 'jpg+raw' as const },
  ]
  function order(items: Photo[], asc: boolean) {
    return galleryViewerOrder(groupPhotosByDate(items, asc), asc).map((p) => p.id)
  }

  it('逐张保留原有画廊次序，跨日连拍只在封面处展开，JPG + RAW 只占一张', () => {
    const desc = ['later', 'single', 'end', 'middle', 'cover', 'pair', 'unknown']
    assert.deepEqual(order(photos, false), desc)
    assert.deepEqual(order(photos, true), ['later', 'pair', 'cover', 'middle', 'end', 'single', 'unknown'])
    assert.deepEqual(order(photos, false), desc)
  })

  it('部分成员命中时按结果自身重新分组，临时展开不改变选中范围', () => {
    const subset = photos.filter((p) => ['end', 'middle', 'single'].includes(p.id))
    assert.deepEqual(order(subset, true), ['single', 'middle', 'end'])
    assert.deepEqual(order(subset.slice(0, 1), false), ['end'])
    const cards = new Map([['middle', ['middle', 'end']], ['single', ['single']]])
    assert.deepEqual([...reselect(cards, ['end'])], ['middle'])
    assert.deepEqual([...reselect(cards, ['cover'])], [])
  })
})

describe('画廊整库刷新', () => {
  it('最新请求失败后，旧请求迟到、标记变化或刚开始重试都不能让画廊重新使用旧库', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const replies: ((r: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const older = store.load()
    const latest = store.load()
    replies[1](new Response('failed', { status: 503 }))
    await assert.rejects(latest)
    replies[0](Response.json([photo('old')]))
    await older
    store.applyMark({ id: 'old', isFinal: 1, portfolioPick: 1 })
    assert.equal(store.loadFailed, true)
    const retry = store.load()
    assert.equal(store.loadFailed, true)
    replies[2](Response.json([photo('fresh')]))
    await retry
    assert.equal(store.loadFailed, false)
    assert.deepEqual(store.items.map((p) => p.id), ['fresh'])
  })

  it('旧请求迟到的错误不影响新库，成功读到空库也不是失败', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const replies: ((r: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const older = store.load()
    const latest = store.load()
    replies[1](Response.json([]))
    await latest
    replies[0](new Response('failed', { status: 503 }))
    await assert.rejects(older)
    assert.equal(store.loadFailed, false)
    assert.deepEqual(store.items, [])
  })
})

describe('切回筛选结果按照片身份定位', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }))
  const back = (matches: string, current: string, visited = '', gallery = list) =>
    resultPhotoId(gallery, new Map([...matches].map((id) => [id, true])), current, 'c', new Set(visited))

  it('优先原图，再回出发照片，其次找最近看过且仍命中的一张', () => {
    assert.equal(back('ac', 'a'), 'a')
    assert.equal(back('c', 'e'), 'c')
    assert.equal(back('acd', 'e', 'da'), 'c')
    assert.equal(back('abd', 'e', 'dacf'), 'a')
  })

  it('出发照片不再符合时按画廊次序就近返回，等距向后；出发照片移走后从当前张找', () => {
    assert.equal(back('bd', 'a'), 'd')
    assert.equal(back('be', 'f'), 'b')
    assert.equal(back('ad', 'e', '', list.filter((p) => p.id !== 'c')), 'd')
  })

  it('无结果、清库或换库后当前照片失效，不跳到同一下标的其他照片', () => {
    assert.equal(back('', 'd'), null)
    assert.equal(back('', 'd', '', []), null)
    assert.equal(back('abc', 'd', 'c', list.slice(0, 3)), null)
  })
})
