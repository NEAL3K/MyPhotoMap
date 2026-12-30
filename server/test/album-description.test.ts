import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { createRenderer, h, nextTick, ref, watch, type Component } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

// 直接挂载内页的说明一行和扉页。用可控尺寸代替排版，不依赖浏览器。
function load(name: string): Component {
  const url = new URL(`../../web/src/components/album/${name}.vue`, import.meta.url)
  const script = compileScript(parse(readFileSync(url, 'utf8')).descriptor, { id: name, inlineTemplate: true })
  const js = ts.transpile(script.content, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 })
  const real = createRequire(url)
  const link = (props: { to: string }, { slots }: { slots: { default?: () => unknown } }) => h('a', { class: 'link', href: props.to }, slots.default?.() as never)
  return new Function('require', 'exports', js + '\nreturn exports.default')(
    (id: string) => (id === 'vue-router' ? { RouterLink: Object.assign(link, { props: ['to'] }) } : real(id)), {})
}
const { returnReaderFocus }: typeof import('../../web/src/composables/readerFocus') =
  createRequire(new URL('../../web/src/components/album/AlbumReader.vue', import.meta.url))('../../composables/readerFocus')
const AlbumDescription = load('AlbumDescription')
const AlbumReader = load('AlbumReader')
const AlbumCardDescription = load('AlbumCardDescription')
const { observeLanguage, setLanguageSetting }: typeof import('../../web/src/composables/uiText') =
  createRequire(new URL('../../web/src/components/album/AlbumReader.vue', import.meta.url))('../../composables/uiText')

type El = {
  tag?: string, name?: string, text?: string, label?: string, src?: string, classes: string, children: El[], parent?: El,
  events: Record<string, (e?: unknown) => void>, scrollTop: number, clientHeight: number, scrollHeight: number, offsetHeight: number,
  box: { width: number, top: number, bottom: number },
}

function stage(t: test.TestContext, view: () => ReturnType<typeof h>) {
  let resize = () => {}
  let disconnected = false
  const fonts = new EventTarget()
  const globals = {
    document: { fonts },
    getComputedStyle: () => ({ getPropertyValue: () => '20', lineHeight: '20px', fontSize: '20px' }),
    ResizeObserver: class {
      constructor(callback: () => void) { resize = callback }
      observe() {}
      disconnect() { disconnected = true }
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  }
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  const stop = observeLanguage({ lang: 'zh-CN' } as HTMLElement)
  const state = { focus: undefined as string | undefined }
  const make = (tag?: string) => {
    const el: El & { focus(): void, getBoundingClientRect(): El['box'] } = {
      tag, classes: '', children: [], events: {}, scrollTop: 0, clientHeight: 0, scrollHeight: 0, offsetHeight: 0,
      box: { width: 100, top: 0, bottom: 0 },
      focus() { state.focus = el.name },
      getBoundingClientRect: () => el.box,
    }
    return el
  }
  const detach = (el: El) => { el.parent?.children.splice(el.parent.children.indexOf(el), 1) }
  const root = make('root')
  const renderer = createRenderer<El, El>({
    createElement: make, createComment: () => make(),
    createText: text => Object.assign(make(), { text }),
    setText(el, text) { el.text = text },
    setElementText(el, text) { el.text = text },
    patchProp(el, key, _, value) {
      if (key === 'class') {
        el.classes = value
        el.name = value.split(' ')[0]
      } else if (key.startsWith('on')) el.events[key] = value
      else if (key === 'aria-label') el.label = value
      else if (key === 'src' || key === 'href') el.src = value
    },
    insert(el, parent, anchor) {
      detach(el)
      el.parent = parent
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, el)
    },
    remove: detach,
    parentNode: el => el.parent ?? null,
    nextSibling: el => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
  })
  const find = (name: string, from = root): El | undefined =>
    from.name === name ? from : from.children.map(el => find(name, el)).find(Boolean)
  const app = renderer.createApp(view)
  t.after(() => {
    app.unmount()
    stop()
    for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key)
    assert.ok(disconnected)
  })
  app.mount(root)
  return { find, state, fonts, resize: async () => { resize(); await nextTick(); await nextTick() } }
}

test('相册内页按实际宽度和换行显示全文入口，变宽和字体变化不关扉页，说明改短后才关上', async t => {
  const text = ref('湖边')
  const open = ref(false)
  const { find, state, fonts, resize } = stage(t, () =>
    h(AlbumDescription, { text: text.value, open: open.value, 'onUpdate:open': (v: boolean) => { open.value = v } }))
  await nextTick()
  const row = find('album-sub')!
  const line = find('excerpt')!.children[0]
  assert.equal(find('read'), undefined)
  row.box.width = 99.5
  await resize()
  find('read')!.events.onClick()
  await nextTick()
  assert.equal(open.value, true)
  // 变宽、换字体后一行放得下：入口撤掉，正在读的扉页不关
  row.box.width = 100
  await resize()
  assert.equal(open.value, true)
  assert.equal(find('read'), undefined)
  line.box.width = 120
  fonts.dispatchEvent(new Event('loadingdone'))
  await nextTick()
  assert.ok(find('read'))
  line.box.width = 90
  fonts.dispatchEvent(new Event('loadingdone'))
  await nextTick()
  assert.equal(find('read'), undefined)
  assert.equal(open.value, true)
  // 入口已撤掉时改长不关，改短才关
  text.value = '湖边晨雾'
  await nextTick()
  await nextTick()
  assert.equal(open.value, true)
  text.value = '湖'
  await nextTick()
  await nextTick()
  assert.equal(open.value, false)
  line.box.width = 120
  fonts.dispatchEvent(new Event('loadingdone'))
  await nextTick()
  assert.ok(find('read'))
  line.box.width = 30
  text.value = '相册设置\n<b>晚霞</b>'
  await nextTick()
  await nextTick()
  assert.equal(find('read')!.label, '全文')
  open.value = true
  text.value = '夜色'
  await nextTick()
  await nextTick()
  assert.equal(open.value, false)
  assert.equal(state.focus, undefined)
})

test('相册墙的说明超过三行才接「全文」，清空或改短后撤掉，变宽后重新判断', async t => {
  const text = ref<string | null>('湖'.repeat(40))
  let reads = 0
  // 每行 10 个字，行高 20
  let perRow = 10
  const { find, resize } = stage(t, () => h(AlbumCardDescription, { text: text.value, name: '春游', onRead: () => { reads++ } }))
  const root = find('card-description')! as El & { clientWidth: number }
  const full = root.children.find(el => el.name === 'probe')!.children.find(el => el.tag === 'p')!
  let at = 0
  Object.defineProperties(full, {
    firstChild: { get: () => (text.value ? {} : undefined) },
    offsetHeight: { get: () => Math.ceil((text.value ?? '').length / perRow) * 20 },
    getBoundingClientRect: { value: () => ({ top: 0, right: perRow * 20, height: Math.ceil((text.value ?? '').length / perRow) * 20 }) },
  })
  Object.assign(document, { createRange: () => ({
    setStart: (_: unknown, i: number) => { at = i }, setEnd() {},
    getClientRects: () => [{ left: (at % perRow) * 20, right: (at % perRow + 1) * 20, top: Math.floor(at / perRow) * 20, bottom: Math.floor(at / perRow) * 20 + 20 }],
  }) })
  find('tail')!.box.width = 50
  const width = async (rowLength: number) => { perRow = rowLength; root.clientWidth = rowLength * 20; await resize() }
  const button = () => find('shown')!.children.flatMap(el => el.children).find(el => el.tag === 'button')
  const said = () => find('shown')!.children[0]?.text ?? find('shown')!.text

  await width(10)
  // 第三行让出「… 全文」和半个字：200 - 50 - 10 = 140，放得下 7 个字
  assert.equal(said(), '湖'.repeat(27))
  assert.equal(button()!.label, '全文 · 春游')
  button()!.events.onClick()
  assert.equal(reads, 1)

  await width(14)
  assert.equal(button(), undefined)
  await width(10)
  assert.ok(button())
  text.value = null
  await nextTick()
  await nextTick()
  assert.equal(button(), undefined)
  text.value = '夜色'
  await nextTick()
  await nextTick()
  assert.equal(button(), undefined)
  assert.equal(said(), '夜色')
})

test('扉页把封面、标题和日期排成一组，接着上次的位置读，坏图只留文字，文末取消渐隐', async t => {
  const text = ref('\n　　湖边\n<b>风</b>\r\n\r\n \n第二段\n')
  const progress = ref(0.5)
  const photo = ref({ id: 'a', thumbnailUrl: '/thumb/a.webp', aspectRatio: 1.5 })
  let closed = 0
  const album = { id: 1, dateFrom: '2026-05-16', dateTo: '2026-05-18', photoCount: 24 }
  const { find, state, resize } = stage(t, () => h(AlbumReader, {
    album, title: '海风来信', text: text.value, photo: photo.value, progress: progress.value,
    'onUpdate:progress': (v: number) => { progress.value = v }, onClose: () => { closed++ },
  }))
  const page = find('page')!
  const words = find('words')!
  Object.assign(page, { clientHeight: 300, scrollHeight: 700, box: { width: 100, top: 0, bottom: 300 } })
  Object.assign(words, { offsetHeight: 600, box: { width: 100, top: 0, bottom: 420 } })
  await nextTick()
  await nextTick()
  assert.equal(page.scrollTop, 200)
  assert.equal(state.focus, 'page')
  const texts = (el: El): string => (el.text ?? '') + el.children.map(texts).join('|')
  const paragraphs = () => words.children.filter(el => el.tag === 'p').map(texts)
  assert.deepEqual(paragraphs(), ['　　湖边\n<b>风</b>', '第二段'])
  assert.equal(find('meta')!.text, '2026.05.16 – 05.18 · 24 张')
  assert.equal(find('art')!.children.filter(el => el.tag).map(el => el.name).join(), 'cover,caption')

  await resize()
  const reader = find('album-reader')!
  assert.match(reader.classes, /\bhas-cover\b.*\blong\b.*\bmore\b/)
  page.scrollTop = 400
  words.box.bottom = 220
  page.events.onScroll()
  await nextTick()
  assert.equal(progress.value, 1)
  assert.doesNotMatch(reader.classes, /\bmore\b/)

  // 切换语言不打断阅读
  setLanguageSetting('en')
  await nextTick()
  assert.equal(find('back')!.label, 'Back to photos')
  assert.equal(find('meta')!.text, '2026.05.16 – 05.18 · 24 photos')
  assert.equal(page.scrollTop, 400)
  setLanguageSetting('zh')
  await nextTick()

  find('cover')!.events.onError()
  await nextTick()
  assert.equal(find('cover'), undefined)
  assert.equal(find('meta'), undefined)
  assert.doesNotMatch(reader.classes, /\bhas-cover\b/)
  photo.value = { id: 'b', thumbnailUrl: '/thumb/b.webp', aspectRatio: 0.67 }
  await nextTick()
  assert.equal(find('cover')!.src, '/thumb/b.webp')

  find('back')!.events.onClick()
  find('end')!.events.onClick()
  assert.equal(closed, 2)
  text.value = '改过的说明'
  await nextTick()
  assert.equal(page.scrollTop, 0)
  assert.deepEqual(paragraphs(), ['改过的说明'])
})

test('扉页在转屏、改宽和换字体后停在原来读到的那段，转回来不偏移', async t => {
  const progress = ref(0)
  const { find, resize } = stage(t, () => h(AlbumReader, {
    album: { id: 1, photoCount: 2 }, title: '海风来信', text: '一\n\n二\n\n三', progress: progress.value,
    'onUpdate:progress': (v: number) => { progress.value = v },
  }))
  await nextTick()
  await nextTick()
  const page = find('page')! as El & { clientWidth: number }
  const words = find('words')!
  // 正文从 start 开始，每段高 height、相隔 20；页面顶边在 0，位置随滚动变
  let start = 100
  let height = 200
  const at = (el: El, top: () => number, tall: () => number) => Object.defineProperty(el, 'box', {
    get: () => ({ width: 100, top: top() - page.scrollTop, bottom: top() + tall() - page.scrollTop }) })
  const total = () => height * 3 + 40
  at(words, () => start, total)
  words.children.filter(el => el.tag === 'p').forEach((el, i) => at(el, () => start + i * (height + 20), () => height))
  const layout = async (width: number, top: number, tall: number) => {
    start = top
    height = tall
    Object.assign(page, { clientWidth: width, clientHeight: 300, scrollHeight: top + total() })
    words.offsetHeight = total()
    await resize()
  }
  const scrollTo = (top: number) => { page.scrollTop = top; page.events.onScroll() }

  // 还没读到正文：不动
  await layout(800, 100, 200)
  scrollTo(60)
  await layout(400, 100, 400)
  assert.equal(page.scrollTop, 60)

  // 第二段读到一半：窄了以后仍在第二段一半，放回去引起的滚动不改变记下的地方
  await layout(800, 100, 200)
  scrollTo(420)
  await layout(400, 300, 401)
  assert.equal(page.scrollTop, 300 + 421 + 200.5)
  assert.equal(progress.value, page.scrollTop / (page.scrollHeight - 300))
  page.events.onScroll()
  await layout(800, 100, 200)
  assert.equal(page.scrollTop, 420)

  // 尺寸已变、还没放回去时由浏览器引起的滚动不算读到了那里
  page.clientWidth = 400
  scrollTo(150)
  await layout(400, 300, 400)
  assert.equal(page.scrollTop, 300 + 420 + 200)
  // 停在两段之间的空白里
  await layout(800, 100, 200)
  scrollTo(310)
  await layout(400, 300, 400)
  assert.equal(page.scrollTop, 300 + 420 - 10)
})

test('关上扉页后焦点回到指定的控件，不滚动页面，不抢对话框和别处的焦点', async t => {
  type Node = { closest: () => unknown }
  const body: Node = { closest: () => null }
  const inReader: Node = { closest: () => ({}) }
  const other: Node = { closest: () => null }
  const doc = { body, activeElement: inReader as Node, modal: null as unknown, querySelector: () => doc.modal }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  const calls: unknown[] = []
  const shut = ref(false)
  let after = body
  // 和真实页面一样，扉页在 Vue 更新页面时才离开，焦点随之变化
  const stop = watch(shut, () => { doc.activeElement = after })
  t.after(stop)
  const target = { focus: (options: unknown) => { calls.push(options) } } as unknown as HTMLElement
  // before、then：扉页关上前后焦点所在
  const close = async (manual: boolean, before: Node, then: Node, modal: unknown = null) => {
    calls.length = 0
    Object.assign(doc, { activeElement: before, modal })
    after = then
    returnReaderFocus(() => { shut.value = !shut.value }, () => {
      assert.equal(doc.activeElement, then)
      return target
    }, manual)
    assert.equal(calls.length, 0)
    await nextTick()
    await nextTick()
    return calls.length
  }
  assert.equal(await close(false, inReader, body), 1)
  assert.deepEqual(calls, [{ preventScroll: true }])
  assert.equal(await close(false, body, body), 1)
  assert.equal(await close(true, inReader, body), 1)
  assert.equal(await close(true, other, other), 1) // 点导航关上
  assert.equal(await close(false, other, other), 0)
  assert.equal(await close(false, inReader, other), 0)
  assert.equal(await close(false, inReader, body, {}), 0)
  assert.equal(await close(true, inReader, body, {}), 0)
  returnReaderFocus(() => {}, () => null, true)
  await nextTick()
})

test('扉页封面先用高像素预览，失败依次退回缩略图和纯文字，宽高比大于 2 才横跨上方', async t => {
  const photo = ref<Record<string, unknown>>({ id: 'a', previewUrl: '/screen/a.jpg', thumbnailUrl: '/thumb/a.webp', originalUrl: '/original/a.jpg', aspectRatio: 3.3 })
  const wall = ref(true)
  const album = { id: 7, dateFrom: '2026-05-16', dateTo: '2026-05-18', photoCount: 24 }
  const { find } = stage(t, () => h(AlbumReader, { album, title: '海风来信', text: '湖边', photo: photo.value, wall: wall.value }))
  await nextTick()
  const reader = find('album-reader')!
  assert.equal(find('cover')!.src, '/screen/a.jpg')
  assert.match(reader.classes, /\bpano\b/)
  // 一屏放得下也从顶部排起
  assert.match(reader.classes, /\blong\b/)

  // 在相册墙上打开：返回的是墙，另给一条进相册的链接
  assert.equal(find('back')!.label, '返回相册墙')
  assert.equal(find('link')!.src, '/albums/7')
  wall.value = false
  await nextTick()
  assert.equal(find('back')!.label, '返回照片')

  find('cover')!.events.onError()
  await nextTick()
  assert.equal(find('cover')!.src, '/thumb/a.webp')
  assert.match(reader.classes, /\bpano\b/)
  find('cover')!.events.onError()
  await nextTick()
  assert.equal(find('cover'), undefined)
  assert.doesNotMatch(reader.classes, /\bpano\b/)

  for (const [aspectRatio, pano] of [[2, false], [2.01, true], [1.5, false], [0.4, false]] as const) {
    photo.value = { id: `r${aspectRatio}`, previewUrl: null, thumbnailUrl: `/thumb/${aspectRatio}.webp`, aspectRatio }
    await nextTick()
    assert.equal(find('cover')!.src, `/thumb/${aspectRatio}.webp`)
    assert.equal(/\bpano\b/.test(reader.classes), pano, String(aspectRatio))
  }
})
