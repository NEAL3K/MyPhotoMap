import assert from 'node:assert/strict'
import { it } from 'node:test'
import { forgetThumb, isThumbSeen, markThumbSeen } from '../../web/src/components/gallery/seenThumbs'

it('显示过的缩略图算看过，没显示过的不算', () => {
  assert.equal(isThumbSeen('a', '/thumb/a.webp?v=1'), false)
  markThumbSeen('a', '/thumb/a.webp?v=1')
  assert.equal(isThumbSeen('a', '/thumb/a.webp?v=1'), true)
  assert.equal(isThumbSeen('b', '/thumb/a.webp?v=1'), false)
})

it('缩略图地址的版本变了，当作新图', () => {
  markThumbSeen('c', '/thumb/c.webp?v=1')
  assert.equal(isThumbSeen('c', '/thumb/c.webp?v=2'), false)
})

it('加载失败后不再算看过', () => {
  markThumbSeen('d', '/thumb/d.webp?v=1')
  forgetThumb('d')
  assert.equal(isThumbSeen('d', '/thumb/d.webp?v=1'), false)
})
