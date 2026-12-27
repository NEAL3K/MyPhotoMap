import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createRenderer, h, markRaw } from 'vue'
import { columnCount, gridWidth, useGridProbe } from '../../web/src/components/gallery/groupMetrics'

it('反复离开画廊时释放宽度探针，返回后只跟随新探针换列', (t) => {
  const originalObserver = globalThis.ResizeObserver
  const originalStyle = globalThis.getComputedStyle
  t.after(() => {
    globalThis.ResizeObserver = originalObserver
    globalThis.getComputedStyle = originalStyle
  })
  const active = new Map<Element, () => void>()
  globalThis.ResizeObserver = class {
    constructor(private notify: () => void) {}
    observe(el: Element) { active.set(el, this.notify) }
    disconnect() {
      for (const [el, notify] of active) if (notify === this.notify) active.delete(el)
    }
  } as unknown as typeof ResizeObserver
  globalThis.getComputedStyle = () => ({ paddingLeft: '32px', paddingRight: '0px' } as CSSStyleDeclaration)

  // 用 Vue 本身挂载模板 ref，卸载时它会在 onUnmounted 运行前清空。
  let width = 0
  const { createApp } = createRenderer<object, object>({
    createElement: () => markRaw({ get clientWidth() { return width + 32 } }),
    createText: () => ({}), createComment: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  })
  for (const start of [1300, 800, 1200, 900, 1250]) {
    width = start
    const app = createApp({
      setup() {
        const { probeRef } = useGridProbe()
        return () => h('div', { ref: probeRef })
      },
    })
    app.mount({})
    assert.equal(active.size, 1)
    assert.equal(gridWidth.value, start)
    const [notify] = active.values()
    width = 1100
    notify()
    assert.equal(columnCount.value, 4)
    width = 960
    notify()
    assert.equal(columnCount.value, 3)
    app.unmount()
    assert.equal(active.size, 0)
    width = 1500
    notify()
    assert.equal(gridWidth.value, 960, '旧探针的排队通知不能改新布局')
  }
})
