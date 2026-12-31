import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDetails, type PairIds } from '../../web/src/utils/compareApi'
import { firstPair, replaceSide } from '../../web/src/components/compare/compareSelection'
import type { Photo } from '../../web/src/stores/photos'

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
