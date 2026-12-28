import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { createRenderer, h, nextTick, ref, type Component } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

// 直接挂载内页的说明组件。用可控宽度代替排版，检查按钮是否错误地把自己的宽度也扣了进去。
const componentUrl = new URL('../../web/src/components/album/AlbumDescription.vue', import.meta.url)
const source = readFileSync(componentUrl, 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'description', inlineTemplate: true })
const js = ts.transpile(script.content, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 })
const componentRequire = createRequire(componentUrl)
const AlbumDescription: Component = new Function('require', 'exports', js + '\nreturn exports.default')(componentRequire, {})
const { observeLanguage, setLanguageSetting }: typeof import('../../web/src/composables/uiText') =
  componentRequire('../../composables/uiText')

test('相册内页按实际宽度和换行显示全文入口，文末取消渐隐，下拖收起回焦，编辑和字体变化后重新判断', async t => {
  const text = ref('湖边')
  let width = 100
  let lineWidth = 100
  let resize!: () => void
  let disconnected = false
  const fonts = new EventTarget()
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { fonts } })
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    unobserve() {}
    disconnect() { disconnected = true }
  } })
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: class {
    observe() {}
    disconnect() {}
  } })
  const stop = observeLanguage({ lang: 'zh-CN' } as HTMLElement)
  type El = {
    name?: string, text?: string, label?: string, click?: () => void, scrollTop?: number,
    clientHeight?: number, scrollHeight?: number, classes?: string,
    events?: Record<string, (e: Partial<PointerEvent>) => void>
  }
  const nodes = new Map<string, El>()
  let focus: string | undefined
  const renderer = createRenderer<El, El>({
    createElement: tag => ({
      name: tag,
      focus() { focus = this.name },
      getBoundingClientRect: () => ({ width: tag === 'span' ? lineWidth : width }),
    }),
    createComment: () => ({}), createText: () => ({}), setText() {},
    setElementText(el, value) { el.text = value },
    patchProp(el, key, _, value) {
      if (key === 'class') {
        el.classes = value
        el.name = value.split(' ')[0]
      }
      if (key.startsWith('on')) (el.events ??= {})[key] = value
      if (key === 'aria-label') el.label = value
      if (key === 'onClick') el.click = value
    },
    insert(el) { if (el.name) nodes.set(el.name, el) },
    remove(el) { if (el.name) nodes.delete(el.name) },
    parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp(() => h(AlbumDescription, { text: text.value }))
  t.after(() => {
    app.unmount()
    stop()
    Reflect.deleteProperty(globalThis, 'MutationObserver')
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
    assert.ok(disconnected)
  })
  app.mount({})
  await nextTick()
  assert.equal(nodes.has('read'), false)
  width = 99.5
  resize()
  await nextTick()
  nodes.get('read')!.click!()
  await nextTick()
  assert.equal(focus, 'description-body')
  const panel = nodes.get('description-body')!
  Object.assign(panel, { clientHeight: 200, scrollHeight: 403, scrollTop: 199 })
  resize()
  await nextTick()
  assert.match(nodes.get('reading')!.classes!, /\bmore\b/)
  panel.scrollTop = 202.8
  panel.events!.onScroll({})
  await nextTick()
  assert.doesNotMatch(nodes.get('reading')!.classes!, /\bmore\b/)
  // 短拖、第二根手指、系统取消手势都不能关掉正在读的正文。
  const grip = nodes.get('grip')!.events!
  const finger = {
    pointerId: 1, isPrimary: true, button: 0, clientY: 200,
    currentTarget: { setPointerCapture() {}, parentElement: { offsetHeight: 300 } } as unknown as HTMLElement,
  }
  for (const [type, clientY] of [['pointerup', 220], ['pointercancel', 300]] as const) {
    grip.onPointerdown(finger)
    grip.onPointerup({ ...finger, pointerId: 2, type: 'pointerup', clientY: 320 })
    grip.onPointermove({ ...finger, clientY })
    grip[type === 'pointerup' ? 'onPointerup' : 'onPointercancel']({ ...finger, type, clientY })
    await nextTick()
    assert.equal(nodes.get('description-body'), panel)
    assert.equal(panel.scrollTop, 202.8)
  }
  grip.onPointerdown(finger)
  grip.onPointerup({ ...finger, type: 'pointerup', clientY: 285 })
  await nextTick()
  assert.equal(focus, 'read')
  assert.equal(nodes.has('description-card'), false)
  nodes.get('read')!.click!()
  await nextTick()
  nodes.get('close')!.click!()
  await nextTick()
  assert.equal(focus, 'read')
  assert.equal(nodes.has('description-card'), false)
  width = 100
  resize()
  await nextTick()
  assert.equal(nodes.has('read'), false)
  lineWidth = 120
  fonts.dispatchEvent(new Event('loadingdone'))
  await nextTick()
  assert.ok(nodes.has('read'))
  lineWidth = 30
  text.value = '相册设置\n<b>晚霞</b>'
  await nextTick()
  nodes.get('read')!.click!()
  await nextTick()
  assert.equal(nodes.get('description-body')!.text, text.value)
  const body = nodes.get('description-body')!
  body.scrollTop = 120
  assert.equal(body.label, '相册说明')
  setLanguageSetting('en')
  await nextTick()
  assert.equal(nodes.get('description-body'), body)
  assert.equal(body.text, text.value)
  assert.equal(body.scrollTop, 120)
  assert.equal(body.label, 'Album description')
  assert.equal(nodes.get('close')!.label, 'Hide description')
  assert.equal(focus, 'description-body')
  setLanguageSetting('zh')
  await nextTick()
  assert.equal(body.label, '相册说明')
  text.value = '夜色'
  await nextTick()
  assert.equal(nodes.has('description-card'), false)
  assert.equal(nodes.has('read'), false)
})
