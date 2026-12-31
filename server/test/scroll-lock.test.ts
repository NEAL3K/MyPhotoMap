import assert from 'node:assert/strict'
import test from 'node:test'
import { lockPageScroll } from '../../web/src/components/settings/useScrollLock'

test('缩放后的滚动条保留小数宽度，地点窗口关闭时不释放查看器的锁', (t) => {
  const vars = new Map<string, string>()
  const style = {
    overflow: '', paddingRight: '', scrollbarGutter: '', overflowAnchor: 'auto',
    getPropertyValue: (key: string) => vars.get(key) ?? '',
    setProperty: (key: string, value: string) => vars.set(key, value),
    removeProperty: (key: string) => vars.delete(key),
  }
  const root = {
    style, clientWidth: 2062,
    getBoundingClientRect: () => {
      if (style.overflow !== 'hidden' || style.scrollbarGutter) return { width: 2062 }
      assert.equal(style.overflowAnchor, 'none')
      return { width: 2077.3335 }
    },
  }
  Object.assign(globalThis, { document: { documentElement: root }, window: { innerWidth: 2077 } })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })

  const viewer = lockPageScroll('padding')
  assert.equal(style.overflowAnchor, 'auto')
  const places = lockPageScroll('padding')
  places()
  places()
  assert.equal(style.overflow, 'hidden')
  assert.equal(parseFloat(style.paddingRight), 2077.3335 - 2062)
  assert.equal(vars.get('--scroll-lock-w'), style.paddingRight)
  viewer()
  assert.equal(style.overflow, '')
  assert.equal(style.paddingRight, '')
  assert.equal(vars.size, 0)

  const settings = lockPageScroll()
  assert.equal(style.scrollbarGutter, 'stable')
  assert.equal(style.paddingRight, '')
  settings()
  assert.equal(style.scrollbarGutter, '')

  root.clientWidth = 2077
  const noScrollbar = lockPageScroll('padding')
  assert.equal(style.paddingRight, '')
  assert.equal(vars.size, 0)
  noScrollbar()
})
