import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDetails, type PairIds } from '../../web/src/utils/compareApi'
import { nextRange } from '../../web/src/components/gallery/cardWindow'
import { filmIndices, fixedTrack } from '../../web/src/components/gallery/useFilmWindow'
import { viewerHistory } from '../../web/src/components/gallery/viewerHistory'
import { firstPair, initialPair, nextMember, replaceSide } from '../../web/src/components/compare/compareSelection'
import type { Photo } from '../../web/src/stores/photos'

test('对照胶片滚远后保留键盘焦点，照片增多时画格数量不增加', () => {
  for (const step of [98, 128, 70]) {
    const counts = [4_000, 40_000].map(n => {
      const track = fixedTrack(n, step)
      const indices = filmIndices(track, nextRange(null, -track.width / 2, 960, track.width), 8, 50)
      assert.ok(indices.includes(50) && indices.length <= Math.ceil(7 * 960 / step) + 7)
      return indices.length
    })
    assert.equal(counts[0], counts[1])
  }
})

test('缩略图和双图共用大小标注，配套文件只标 JPG 的大小', () => {
  const photo = { width: 640, height: 480, fileSize: 1024 } as Photo
  assert.equal(compareDetails(photo).replace(/\s/g, ' '), '640 × 480 · 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw' }).replace(/\s/g, ' '), '640 × 480 · JPG 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw', fileSize: undefined }), '640 × 480')
})

test('进组时点的那张放左边，跳过已忽略的照片对，全部忽略过时没有可对比的', () => {
  const members = ['a', 'b', 'c']
  const skip = (...pairs: PairIds[]) => (a: string, b: string) => pairs.some((p) => p.includes(a) && p.includes(b))
  assert.deepEqual(firstPair(members, skip()), ['a', 'b'])
  assert.deepEqual(firstPair(members, skip(), 'c'), ['c', 'a'])
  assert.deepEqual(firstPair(members, skip(['a', 'c']), 'c'), ['c', 'b'])
  assert.deepEqual(firstPair(members, skip(['a', 'c'], ['b', 'c']), 'c'), ['a', 'b'])
  assert.equal(firstPair(['a', 'b'], skip(['a', 'b'])), null)
})

test('换左、换右只替换那一侧', () => {
  assert.deepEqual(replaceSide(['b', 'c'], 0, 'a'), ['a', 'c'])
  assert.deepEqual(replaceSide(['b', 'c'], 1, 'a'), ['b', 'a'])
})

test('从当前照片往后再往前，跳过另一侧和垃圾桶里的照片', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const gone = new Set(['d'])
  assert.deepEqual(initialPair(ids, id => gone.has(id), 'e'), ['e', 'c'])
  assert.deepEqual(initialPair(ids, id => gone.has(id), 'c'), ['c', 'e'])
  const next = () => nextMember(ids, 'c', id => id === 'e' || gone.has(id))
  assert.equal(next(), 'b')
  gone.add('b').add('a')
  assert.equal(next(), undefined)
})

test('撤销按点击顺序逐步回到原照片和左右位置，未改动的不算，关闭后清空', async () => {
  const history = viewerHistory()
  const shown: unknown[] = []
  const undo = () => history.undo(() => false, at => shown.push(at), () => {})
  const at = { key: 'b', comparison: { pair: ['a', 'b'] as PairIds, end: null, side: 1 as const } }
  let finish!: () => void
  const first = new Promise<void>(resolve => { finish = resolve })
  const back = () => async () => true
  history.record({ key: 'a' }, first, back)
  history.record(at, Promise.resolve(), back)
  history.record({ key: 'c' }, Promise.resolve(), () => null)
  finish()
  await undo()
  assert.deepEqual(shown, [at])
  await undo()
  assert.deepEqual(shown, [at, { key: 'a' }])
  history.record(at, Promise.resolve(), back)
  history.clear()
  await undo()
  assert.equal(shown.length, 2)
})

test('提示和快捷键共用看图历史，点过撤销按钮的步骤不再执行', async () => {
  const h = viewerHistory()
  const log: string[] = []
  const undo = () => h.undo(() => false, () => {}, () => {})
  h.record({ key: 'a' }, Promise.resolve(), () => async () => { log.push('星级'); return true })
  const click = h.recordNotice('b', Promise.resolve('地点'), async name => { log.push(name) })
  h.recordNotice('c', Promise.resolve('人物'), async name => { log.push(name) })
  await undo()
  await click()
  await undo()
  assert.deepEqual(log, ['人物', '地点', '星级'])
})

test('撤销抛错可重试，返回 false 后用掉这一步', async () => {
  const h = viewerHistory()
  let attempts = 0
  h.record({ key: 'a' }, Promise.resolve(), () => async () => {
    if (++attempts === 1) throw new Error('offline')
    return false
  })
  for (let i = 0; i < 3; i++) await h.undo(() => false, () => assert.fail(), () => {})
  assert.equal(attempts, 2)
})

test('冲突和已失效的地点撤销各用掉一步，下一次能继续往前撤', async () => {
  const h = viewerHistory()
  const shown: string[] = []
  const errors: string[] = []
  h.record({ key: 'a' }, Promise.resolve(), () => async () => true)
  for (const error of [Object.assign(new Error('changed'), { status: 409 }), AbortSignal.abort().reason]) {
    h.recordNotice('b', Promise.resolve(), async () => { throw error })
  }
  for (let i = 0; i < 3; i++) await h.undo(() => false, at => shown.push(at.key), (msg, failed) => { if (failed) errors.push(msg) })
  assert.equal(errors.length, 2)
  assert.deepEqual(shown, ['a'])
})

test('提示按钮撤销断网后原位重试，不越过新操作也不重复撤销', async () => {
  const h = viewerHistory()
  const log: string[] = []
  const add = (key: string) => h.recordNotice(key, Promise.resolve(), async () => { log.push(key) })
  add('a')
  let offline = true
  const click = h.recordNotice('b', Promise.resolve(), async () => {
    if (offline) throw new Error('offline')
    log.push('b')
  })
  add('c')
  await assert.rejects(click(), /offline/)
  offline = false
  for (let i = 0; i < 3; i++) await h.undo(() => false, () => {})
  await click()
  assert.deepEqual(log, ['c', 'b', 'a'])
})

test('保存未完成时连续撤销两次，按键后新增的操作留到下次', async () => {
  const h = viewerHistory()
  const log: string[] = []
  let finish!: () => void
  const add = (key: string, ready = Promise.resolve()) => h.recordNotice(key, ready, async () => { log.push(key) })
  const undo = () => h.undo(() => false, () => {})
  add('a')
  add('b', new Promise<void>(resolve => { finish = resolve }))
  const both = Promise.all([undo(), undo()])
  add('c')
  finish()
  await both
  assert.deepEqual(log, ['b', 'a'])
  await undo()
  assert.deepEqual(log, ['b', 'a', 'c'])
})
