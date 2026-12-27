import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createRenderer, h } from 'vue'
import { decodeThumb, forgetThumb, isThumbSeen, markThumbSeen, mountThumb, retireThumb } from '../../web/src/components/gallery/seenThumbs'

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

it('远跳后只有已卸载且离开文档的旧图片跳过解码，同地址回看仍解码', async () => {
  let calls = 0
  // 用 Vue 的卸载钩子，故意延迟物理移除来模拟离场过渡。
  const { render } = createRenderer<object, object>({
    createElement: () => ({ isConnected: true, decode: async () => { calls++ } }),
    createText: () => ({}), createComment: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const root = {}
  const mount = () => {
    const vnode = h('img', { src: '/thumb/g.webp', onVnodeBeforeUnmount: retireThumb })
    render(vnode, root)
    return vnode.el as HTMLImageElement & { isConnected: boolean }
  }
  const old = mount()
  render(null, root)
  await decodeThumb(old)
  assert.equal(calls, 1, '离场动画中的图片仍可见')
  old.isConnected = false
  const back = mount()
  assert.equal(decodeThumb(old), undefined)
  assert.equal(calls, 1, '迟到的 load 不再请求解码')
  await decodeThumb(back)
  assert.equal(calls, 2)
  render(null, root)
})

it('尚未插入或临时移出文档不能当成卸载，解码失败仍交给原回调处理', async () => {
  let calls = 0
  const img = {
    isConnected: false,
    async decode() {
      if (++calls === 2) throw new Error('decode failed')
    },
  }
  const load = () => decodeThumb(img as HTMLImageElement)
  const first = load()
  img.isConnected = true
  await first
  assert.equal(calls, 1)
  img.isConnected = false
  await assert.rejects(load()!, /decode failed/)
  img.isConnected = true
  await load()
  assert.equal(calls, 3)
})
