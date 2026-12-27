import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { useOverlayDismiss } from '../../web/src/composables/overlayDismiss'

const panel = {}

/** 遮罩包着面板；事件落在谁身上由 target 决定 */
function setup() {
  const overlay = {}
  let closed = 0
  const on = useOverlayDismiss(() => closed++)
  const ev = (target: object) => ({ target, currentTarget: overlay }) as unknown as Event
  return {
    overlay,
    closed: () => closed,
    down: (t: object) => on.pointerdownCapture(ev(t)),
    up: (t: object) => on.pointerupCapture(ev(t)),
    click: (t: object) => on.click(ev(t)),
  }
}

describe('点弹窗外面关闭', () => {
  it('按下和松开都在外面：关闭', () => {
    const o = setup()
    o.down(o.overlay)
    o.up(o.overlay)
    o.click(o.overlay)
    assert.equal(o.closed(), 1)
  })

  it('里面按下、外面松开：不关闭（浏览器把 click 派发给遮罩）', () => {
    const o = setup()
    o.down(panel)
    o.up(o.overlay)
    o.click(o.overlay)
    assert.equal(o.closed(), 0)
  })

  it('外面按下、里面松开：不关闭（click 同样派发给遮罩）', () => {
    const o = setup()
    o.down(o.overlay)
    o.up(panel)
    o.click(o.overlay)
    assert.equal(o.closed(), 0)
  })

  it('点里面：不关闭', () => {
    const o = setup()
    o.down(panel)
    o.up(panel)
    o.click(panel)
    assert.equal(o.closed(), 0)
  })

  it('外面按下后没等到松开，下一次从里面拖到外面仍不关闭', () => {
    const o = setup()
    o.down(o.overlay)
    o.down(panel)
    o.up(o.overlay)
    o.click(o.overlay)
    assert.equal(o.closed(), 0)
  })

  it('外面按下、外面松开但没有 click，下一次从外面拖到里面仍不关闭', () => {
    const o = setup()
    o.down(o.overlay)
    o.up(o.overlay)
    o.down(o.overlay)
    o.click(o.overlay)
    assert.equal(o.closed(), 0)
  })

  it('一次点击的记录只用一次', () => {
    const o = setup()
    o.down(o.overlay)
    o.up(o.overlay)
    o.click(o.overlay)
    o.click(o.overlay)
    assert.equal(o.closed(), 1)
  })
})
