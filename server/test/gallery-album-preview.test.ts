import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createRenderer, nextTick } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

// 只挂载表单的 setup，不需要浏览器或图片。子组件在这里不渲染。
const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.vue')) return next(url, context)
    const source = url.endsWith('/AlbumFields.vue')
      ? compileScript(parse(readFileSync(new URL(url), 'utf8')).descriptor, { id: 'fields' }).content
      : 'export default {}'
    return { format: 'module-typescript', source, shortCircuit: true }
  },
})
const { default: Fields } = await import('../../web/src/components/album/AlbumFields.vue')
hooks.deregister()

test('画廊存成相册按当前草稿预览，改条件即撤下旧图和旧张数', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { window: globalThis, document: { documentElement: { dataset: { motion: 'low' } } } })
  const requests: { signal: AbortSignal; respond: (data: unknown, status?: number) => void }[] = []
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    if (url.endsWith('/facets')) return Promise.resolve(Response.json({}))
    return new Promise<Response>(resolve => requests.push({
      signal: init.signal!,
      respond: (data, status = 200) => resolve(Response.json(data, { status })),
    }))
  })
  const renderer = createRenderer({
    createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const small = { edited: false, placeGroupIds: [2] }
  const large = { edited: false }
  let denied = 0
  const app = renderer.createApp({ ...Fields, render: () => null }, {
    galleryPreview: true, onDenied: () => denied++, baseFilter: {}, initialFilter: small, name: '合成', description: '说明',
  })
  const vm = app.mount({}).$.setupState
  t.after(() => {
    app.unmount()
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
  })
  let active: AbortSignal | undefined
  function take(delay = 150) {
    t.mock.timers.tick(delay)
    assert.equal(requests.length, 2)
    const [summary, page] = requests.splice(0)
    active = summary.signal
    assert.equal(active, page.signal)
    return async (total: number, status = 200) => {
      summary.respond(status === 200 ? { total } : { error: '读取失败' }, status)
      page.respond({ photos: total ? [{ id: String(total) }] : [] })
      await setImmediate()
    }
  }
  async function change(filter: object) {
    vm.onSentenceChange(filter)
    await nextTick()
    assert.equal(vm.preview, null)
    if (active) assert.equal(active.aborted, true)
    assert.equal(vm.previewMeta, '')
    assert.equal(vm.showZero, false)
    assert.deepEqual(vm.tiles, [])
  }
  await take(0)(2)
  assert.equal(vm.displayCount, 2)
  await change(large)
  assert.equal(vm.previewing, true)
  await take()(240)
  assert.equal(vm.displayCount, 240)
  assert.equal(vm.tiles[0].id, '240')
  await change(small)
  await take()(0, 503)
  assert.equal(vm.previewError, '读取失败')
  assert.equal(vm.showZero, false)
  assert.deepEqual(vm.tiles, [])
  await change(large)
  const old = take()
  await change(small)
  // 在下一次预览的 150ms 等待期内返回，旧成功也不应结束加载。
  await old(240)
  assert.equal(vm.previewing, true)
  assert.equal(vm.preview, null)
  await take()(0)
  assert.equal(vm.showZero, true)
  await change(large)
  const late = take()
  await change(small)
  await take()(2)
  await late(240, 403)
  assert.equal(denied, 0)
  assert.equal(vm.previewError, '')
  assert.equal(vm.displayCount, 2)
  await change(large)
  const cleared = take()
  await change({})
  await cleared(240)
  assert.equal(vm.preview, null)
  assert.equal(vm.previewing, false)
  await change(small)
  await take()(0, 403)
  assert.equal(denied, 1)
})
