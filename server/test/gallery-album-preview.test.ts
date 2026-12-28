import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createRenderer, nextTick, reactive } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

// 实际编译建册模板，检查表单的生命周期和拒读事件。表单内的计算单独挂载，无需浏览器或图片。
const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.vue')) return next(url, context)
    let source = 'export default {}'
    if (url.endsWith('/AlbumFields.vue')) {
      source = compileScript(parse(readFileSync(new URL(url), 'utf8')).descriptor, { id: 'fields' }).content
    } else if (url.endsWith('/DialogShell.vue')) {
      source = 'export default { inheritAttrs: false, setup(_, { slots }) { return () => slots.default()[0] } }'
    } else if (url.endsWith('/AlbumCreateDialog.vue')) {
      const { descriptor } = parse(readFileSync(new URL(url), 'utf8'))
      const script = compileScript(descriptor, { id: 'dialog', genDefaultAs: 'dialog' })
      const template = compileTemplate({
        source: descriptor.template!.content, filename: url, id: 'dialog',
        compilerOptions: { bindingMetadata: script.bindings },
      })
      source = [script.content, template.code, 'dialog.render = render; export default dialog'].join('\n')
    }
    return { format: 'module-typescript', source, shortCircuit: true }
  },
})
const { default: Fields } = await import('../../web/src/components/album/AlbumFields.vue')
const { default: Dialog } = await import('../../web/src/components/album/AlbumCreateDialog.vue')
hooks.deregister()

const renderer = createRenderer({
  createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
})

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
  const small = { edited: false, placeGroupIds: [2] }
  const large = { edited: false }
  let denied = 0
  const app = renderer.createApp({ ...Fields, render: () => null }, {
    galleryPreview: true, onDenied: () => denied++, baseFilter: {}, initialFilter: small, name: '合成', description: '说明',
  })
  const instance = app.mount({}).$
  const vm = instance.setupState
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
  instance.props.previewVersion = 1
  await nextTick()
  assert.equal(vm.preview, null)
  const pending = take()
  instance.props.previewPaused = 'loading'
  await nextTick()
  await pending(240)
  assert.equal(vm.preview, null)
  instance.props.previewPaused = undefined
  await nextTick()
  await take()(0)
  vm.preview.zeroHint = { dim: 'edited', label: '成片', count: 2 }
  assert.equal(vm.zeroLabel, '非成片')
  assert.deepEqual(vm.currentObj, small)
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

test('建册按钮和回车共用保护，整库重读、失败或拒读都不能提交，恢复时保留草稿', async t => {
  class Input { type = 'text' }
  Object.assign(globalThis, { HTMLInputElement: Input })
  let writes = 0
  t.mock.method(globalThis, 'fetch', async () => {
    writes++
    return Response.json({})
  })
  const gallery = reactive({
    refreshing: false, loadFailed: false, items: [{ id: 'a' }], version: 1,
    invalidateLibrary() { this.items = []; this.loadFailed = true },
  })
  let mounts = 0
  let deny!: () => void
  t.mock.method(Fields, 'setup', (_props, { emit }) => {
    mounts++
    deny = () => emit('denied')
    return () => null
  })
  const app = renderer.createApp(Dialog, { gallery, initialFilter: { edited: false } })
  app.directive('tooltip', {})
  const vm = app.mount({}).$.setupState
  t.after(() => {
    app.unmount()
    Reflect.deleteProperty(globalThis, 'HTMLInputElement')
  })
  vm.name = '合成'
  vm.description = '草稿'
  vm.valid = true
  assert.equal(vm.canCreate, true)
  gallery.version++
  await nextTick()
  assert.equal(mounts, 1)
  for (const state of [{ refreshing: true }, { refreshing: false, loadFailed: true }, null]) {
    if (state) Object.assign(gallery, state)
    else {
      gallery.loadFailed = false
      await nextTick()
      assert.equal(vm.canCreate, true)
      assert.equal(mounts, 1)
      deny()
      assert.equal(gallery.items.length, 0)
    }
    assert.equal(vm.canCreate, false)
    await vm.create()
    vm.onEnter({ target: new Input(), preventDefault() {} })
    await setImmediate()
    assert.equal(writes, 0)
  }
  Object.assign(gallery, { loadFailed: false, version: 3, items: [{ id: 'b' }] })
  assert.equal(vm.canCreate, true)
  assert.equal(vm.name, '合成')
  assert.equal(vm.description, '草稿')
  assert.deepEqual(vm.filter, { edited: false })
})
