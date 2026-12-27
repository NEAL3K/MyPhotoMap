import assert from 'node:assert/strict'
import { it } from 'node:test'
import { forgetThumb, isThumbSeen, markThumbSeen, mountThumb } from '../../web/src/components/gallery/seenThumbs'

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

it('原地重渲染不打断初次淡入，移出范围后再挂载才跳过淡入', () => {
  const first = mountThumb('e', '/thumb/e.webp')
  first.ready = true
  markThumbSeen(first.id, first.url!)
  assert.equal(mountThumb(first.id, first.url, first), first)
  assert.equal(first.seen, false)
  const back = mountThumb(first.id, first.url)
  assert.equal(back.seen, true)
  assert.equal(back.ready, false, '回滚时仍要垫着占位，等新元素解码')
})

it('相同照片换地址后不沿用旧图的就绪或失败状态，再次挂载能重试', () => {
  markThumbSeen('f', '/thumb/f.webp?v=1')
  const old = mountThumb('f', '/thumb/f.webp?v=1')
  old.ready = true
  const fresh = mountThumb('f', '/thumb/f.webp?v=2', old)
  assert.deepEqual([fresh.seen, fresh.ready, fresh.failed], [false, false, false])
  fresh.ready = fresh.failed = true
  const retry = mountThumb(fresh.id, fresh.url)
  assert.deepEqual([retry.seen, retry.ready, retry.failed], [false, false, false])
  const missing = mountThumb(fresh.id, undefined, retry)
  assert.deepEqual([missing.seen, missing.ready, missing.failed], [false, true, true])
})
