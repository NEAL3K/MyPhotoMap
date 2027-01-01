import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { createEdgeTools, escapeLayer, type Edge } from '../../web/src/components/gallery/useFullView'
import { useShortcuts } from '../../web/src/composables/shortcuts'
import { translations } from '../../web/src/composables/uiText'

/** 窗口高 1000，已经进入占满，鼠标移开过 */
function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const held = new Set<Edge>()
  const tools = createEdgeTools({ height: () => 1000, hold: (edge) => held.has(edge) })
  tools.move(1900, 20)
  tools.hide()
  return { tools, held, wait: (ms: number) => t.mock.timers.tick(ms) }
}

describe('照片占满屏幕时四周的工具', () => {
  it('进入时马上收回，鼠标停在图标上不算，移动 48 像素以后才重新算', (t) => {
    const { tools } = setup(t)
    assert.deepEqual({ ...tools.shown }, { low: false, top: false })
    tools.move(1880, 20)
    assert.equal(tools.shown.top, false)
    tools.move(1840, 20)
    assert.equal(tools.shown.top, true)
  })

  it('进入时鼠标没动，左右翻页按钮也马上收起，移动 48 像素以后才出现', (t) => {
    const { tools, wait } = setup(t)
    assert.equal(tools.still.value, true)
    tools.move(1880, 20)
    assert.equal(tools.still.value, true)
    tools.move(1840, 20)
    assert.equal(tools.still.value, false)
    wait(2000)
    assert.equal(tools.still.value, true)
  })

  it('底部 70 像素以内滑出，超过 156 像素才算离开，0.45 秒后收回', (t) => {
    const { tools, wait } = setup(t)
    tools.move(500, 929)
    assert.equal(tools.shown.low, false)
    tools.move(500, 931)
    assert.equal(tools.shown.low, true)
    tools.move(500, 850)
    wait(1000)
    assert.equal(tools.shown.low, true)
    tools.move(500, 840)
    wait(300)
    // 离开以后接着动，不重新计时
    tools.move(500, 700)
    wait(149)
    assert.equal(tools.shown.low, true)
    wait(1)
    assert.equal(tools.shown.low, false)
  })

  it('顶部 50 像素以内滑出，超过 80 像素才算离开；移出窗口也收回', (t) => {
    const { tools, wait } = setup(t)
    tools.move(500, 51)
    assert.equal(tools.shown.top, false)
    tools.move(500, 49)
    tools.move(500, 79)
    wait(1000)
    assert.equal(tools.shown.top, true)
    tools.out()
    wait(450)
    assert.equal(tools.shown.top, false)
  })

  it('停着不动 2 秒收回，在原来的范围里再动一下又出来', (t) => {
    const { tools, wait } = setup(t)
    tools.move(500, 950)
    tools.move(500, 860)
    wait(2000)
    assert.deepEqual([tools.shown.low, tools.still.value], [false, true])
    tools.move(500, 861)
    assert.deepEqual([tools.shown.low, tools.still.value], [true, false])
  })

  it('加标签等小窗口开着时不收回，关上以后收回', (t) => {
    const { tools, held, wait } = setup(t)
    tools.move(500, 950)
    held.add('low')
    tools.move(500, 300)
    wait(5000)
    assert.equal(tools.shown.low, true)
    held.delete('low')
    wait(400)
    assert.equal(tools.shown.low, false)
  })

  it('正在拖动放大后的照片时不滑出', (t) => {
    const { tools } = setup(t)
    tools.move(500, 500)
    tools.move(500, 960, true)
    assert.equal(tools.shown.low, false)
    tools.move(500, 961)
    assert.equal(tools.shown.low, true)
  })
})

it('Esc 一次退一层：先还原缩放，再退出占满，最后关闭大图', () => {
  const open = { copyMenu: false, shortcuts: true, text: false, people: false, info: false, zoom: true, full: true }
  const steps: string[] = []
  for (;;) {
    const layer = escapeLayer(open)
    steps.push(layer)
    if (layer === 'close') break
    open[layer] = false
  }
  assert.deepEqual(steps, ['shortcuts', 'zoom', 'full', 'close'])
})

it('占满屏幕的开关记在浏览器里，重新打开页面仍然有效', async (t) => {
  const saved = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
  } })
  t.after(() => Reflect.deleteProperty(globalThis, 'localStorage'))
  const load = async (n: number) => (await import(`../../web/src/components/gallery/useFullView?${n}`) as typeof import('../../web/src/components/gallery/useFullView')).useFullView()
  const first = await load(1)
  assert.equal(first.full.value, false)
  first.setFull(true)
  assert.equal((await load(2)).full.value, true)
  first.setFull(false)
  assert.equal((await load(3)).full.value, false)
})

it('占满屏幕默认用 H，可以改键；旧改键占用 H 时保留它', (t) => {
  const keys = useShortcuts()
  t.after(() => keys.resetAll())
  assert.equal(keys.keyOf('viewer.full'), 'h')
  assert.ok(keys.rebind('viewer.full', 'x').ok)
  assert.ok(keys.matches({ key: 'X' } as KeyboardEvent, 'viewer.full'))
  assert.ok(keys.rebind('viewer.info', 'h').ok)
  keys.reset('viewer.full')
  assert.equal(keys.keyOf('viewer.info'), 'h')
  assert.match(keys.keyOf('viewer.full'), /^[a-z]$/)
  assert.notEqual(keys.keyOf('viewer.full'), 'h')
  for (const zh of ['照片占满屏幕', '退出占满', '照片占满屏幕 / 退出占满']) assert.ok(translations[zh as keyof typeof translations], zh)
})
