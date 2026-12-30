import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDetails } from '../../web/src/utils/compareApi'
import { selectPhoto, replaceSide } from '../../web/src/components/compare/compareSelection'
import type { Photo } from '../../web/src/stores/photos'

test('对照缩略图和双图共用大小标注，配套文件只标 JPG 的大小', () => {
  const photo = { width: 640, height: 480, fileSize: 1024 } as Photo
  assert.equal(compareDetails(photo).replace(/\s/g, ' '), '640 × 480 · 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw' }).replace(/\s/g, ' '), '640 × 480 · JPG 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw', fileSize: undefined }), '640 × 480')
})

test('选第二和第三张，自主替换左右，第三次点击和其它组不替换已选项', () => {
  const select = (picks: string[], id: string) => selectPhoto(picks, id, ['a', 'b', 'c'], () => false)
  const picks = select(select([], 'b'), 'c')
  assert.deepEqual(picks, ['b', 'c'])
  assert.deepEqual(select(picks, 'a'), picks)
  assert.deepEqual(select(['b'], 'outside'), ['b'])
  assert.deepEqual(selectPhoto(['b'], 'c', ['a', 'b', 'c'], () => true), ['b'])
  assert.deepEqual(replaceSide(['b', 'c'], 0, 'a'), ['a', 'c'])
  assert.deepEqual(replaceSide(['b', 'c'], 1, 'a'), ['b', 'a'])
})
