import assert from 'node:assert/strict'
import test from 'node:test'
import { peekKey } from '../../web/src/components/gallery/photoPeek'
import { useShortcuts } from '../../web/src/composables/shortcuts'

const over = { open: false, blocked: false, tabbing: false, overPhoto: true }

function press(key: string, state = over, init: Partial<KeyboardEvent> = {}) {
  let prevented = false
  let stopped = false
  const e = {
    key, ...init,
    preventDefault() { prevented = true },
    stopImmediatePropagation() { stopped = true },
  } as KeyboardEvent
  const action = peekKey(e, state)
  // 放大时不触发聚焦控件的默认点击，也不把按键传给选择模式的监听器。
  assert.equal(prevented, action !== 'pass')
  assert.equal(stopped, action !== 'pass')
  return action
}

test('鼠标停在照片上才能放大，空白处空格与 Shift+空格都不翻页', () => {
  const blank = { ...over, overPhoto: false }
  assert.equal(press(' '), 'open')
  assert.equal(press(' ', blank), 'consume')
  assert.equal(press(' ', blank, { shiftKey: true }), 'consume')
  assert.equal(press(' ', over, { repeat: true }), 'consume')
  assert.equal(press('PageDown', blank), 'pass')
  assert.equal(press('ArrowRight'), 'pass')
  assert.equal(press(' ', { ...over, blocked: true }), 'pass')
  assert.equal(press(' ', over, { isComposing: true }), 'pass')
  const target = { closest: (selector: string) => selector.includes('textarea') } as unknown as HTMLElement
  assert.equal(press(' ', over, { target }), 'pass')
})

test('Tab 聚焦时空格交给勾选框，鼠标移回照片后放大和收回都不改变勾选', () => {
  const target = { closest: (selector: string) => selector.includes('[role=checkbox]') } as unknown as HTMLElement
  assert.equal(press(' ', { ...over, tabbing: true }, { target }), 'pass')
  assert.equal(press(' ', over, { target }), 'open')
  const viewing = { ...over, open: true }
  assert.equal(press('ArrowLeft', viewing), -1)
  assert.equal(press('ArrowRight', viewing), 1)
  assert.equal(press('Escape', viewing), 'close')
  assert.equal(press(' ', viewing, { target }), 'close')
})

test('只允许放大照片占用空格，改键检查画廊冲突，改后仍不翻页', (t) => {
  const keys = useShortcuts()
  t.after(() => keys.resetAll())
  assert.equal(keys.rebind('viewer.full', ' ').reason, 'reserved')
  assert.equal(keys.rebind('gallery.peek', 'ArrowLeft').reason, 'reserved')
  assert.equal(keys.rebind('gallery.peek', 'H').reason, 'conflict')
  assert.ok(keys.rebind('gallery.peek', 'z').ok)
  assert.equal(press(' '), 'consume')
  assert.equal(press('Z'), 'open')
  assert.equal(press('z', { ...over, open: true }), 'close')
  assert.ok(keys.rebind('gallery.peek', ' ').ok)
  assert.equal(press(' '), 'open')
})
