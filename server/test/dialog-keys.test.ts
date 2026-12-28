import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { dialogKeys } from '../../web/src/composables/dialogKeys'

// 模拟焦点和按键传播。按实际顺序先调用窗口捕获监听，再交给文档冒泡监听。
function setup(t: TestContext) {
  const doc = { activeElement: null as HTMLElement | null }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const cleanup: (() => void)[] = []
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
  t.after(() => {
    for (const close of cleanup.reverse()) close()
    if (original) Object.defineProperty(globalThis, 'document', original)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  function field() {
    return {
      isConnected: true, tabIndex: 0, offsetParent: {}, closest: () => null,
      focus() { doc.activeElement = this as unknown as HTMLElement },
    } as unknown as HTMLElement
  }
  function panel(dismiss: () => void) {
    const first = field()
    const last = field()
    const root = Object.assign(field(), {
      contains: (el: HTMLElement) => [root, first, last].includes(el),
      querySelectorAll: () => [first, last],
    })
    const keys = dialogKeys(() => root, dismiss)
    keys.open()
    cleanup.push(keys.close)
    first.focus()
    keys.remember({ target: first } as unknown as FocusEvent)
    return { keys, first, last }
  }
  return { doc, panel }
}

function key(key: string, options: Partial<KeyboardEvent> = {}) {
  return Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { key, ...options }) as KeyboardEvent
}

test('建册 → 设置 → 确认逐层关闭，取消回到原字段，按住 Esc 不会放弃草稿', (t) => {
  const { panel, doc } = setup(t)
  const closed: string[] = []
  const draft = panel(() => closed.push('建册'))
  draft.last.focus()
  draft.keys.remember({ target: draft.last } as unknown as FocusEvent)
  const settings = panel(() => closed.push('设置'))
  const confirm = panel(() => closed.push('确认'))
  const first = key('Escape')
  draft.keys.onKey(first)
  confirm.keys.onKey(first)
  assert.equal(first.cancelBubble, true)
  assert.equal(first.defaultPrevented, true)
  assert.deepEqual(closed, ['确认'])
  confirm.keys.close()
  assert.equal(doc.activeElement, settings.first)
  const press = (e: KeyboardEvent) => {
    draft.keys.onKey(e)
    if (!e.cancelBubble) settings.keys.onKey(e)
  }
  press(key('Escape', { repeat: true }))
  press(key('Escape', { isComposing: true }))
  const handled = key('Escape')
  handled.preventDefault()
  press(handled)
  assert.deepEqual(closed, ['确认'])
  press(key('Escape'))
  assert.deepEqual(closed, ['确认', '设置'])
  settings.keys.close()
  assert.equal(doc.activeElement, draft.last)
  draft.keys.onKey(key('Escape', { repeat: true }))
  draft.keys.onKey(key('Escape', { isComposing: true }))
  assert.deepEqual(closed, ['确认', '设置'])
  draft.keys.onKey(key('Escape'))
  assert.deepEqual(closed, ['确认', '设置', '建册'])
})

test('Tab 及 Shift+Tab 只在最上层循环，移除下层不抢焦点', (t) => {
  const { panel, doc } = setup(t)
  const under = panel(() => assert.fail())
  const top = panel(() => assert.fail())
  for (const shiftKey of [true, false]) {
    const e = key('Tab', { shiftKey })
    under.keys.onKey(e)
    assert.equal(e.defaultPrevented, false)
    top.keys.onKey(e)
    assert.equal(e.defaultPrevented, true)
    assert.equal(doc.activeElement, shiftKey ? top.last : top.first)
  }
  under.keys.close()
  assert.equal(doc.activeElement, top.first)
  const ordinary = key('Tab')
  top.keys.onKey(ordinary)
  assert.equal(ordinary.defaultPrevented, false)
})

test('繁忙的确认框可以拒绝关闭，Esc 不传给下面的设置', (t) => {
  const { panel } = setup(t)
  const settings = panel(() => assert.fail())
  let busy = true
  let closed = false
  const confirm = panel(() => { if (!busy) closed = true })
  const e = key('Escape')
  confirm.keys.onKey(e)
  assert.equal(e.cancelBubble, true)
  assert.equal(closed, false)
  settings.keys.onKey(key('Escape'))
  busy = false
  confirm.keys.onKey(key('Escape'))
  assert.equal(closed, true)
})
