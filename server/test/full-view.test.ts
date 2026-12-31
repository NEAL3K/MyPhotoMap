import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { createEdgeTools, escapeLayer } from '../../web/src/components/gallery/useFullView'
import { useShortcuts } from '../../web/src/composables/shortcuts'
import { translations } from '../../web/src/composables/uiText'

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const bar = { held: false, height: 84 }
  const tools = createEdgeTools({ height: () => 1000, barHeight: () => bar.height, hold: () => bar.held })
  return { tools, bar, wait: (ms: number) => t.mock.timers.tick(ms) }
}

describe('大图底栏', () => {
  it('鼠标离底边 70 像素以内滑出，超过实际栏高加 12 像素立即收回，收回边界比滑出边界远', t => {
    const { tools, bar } = setup(t)
    for (bar.height of [84, 146, 96, 48]) {
      tools.move(929)
      assert.equal(tools.shown.value, false)
      tools.move(931)
      assert.equal(tools.shown.value, true)
      tools.move(1000 - Math.max(71, bar.height + 11))
      assert.equal(tools.shown.value, true)
      tools.move(1000 - Math.max(80, bar.height + 13))
      assert.equal(tools.shown.value, false)
    }
    tools.move(980)
    tools.out()
    assert.equal(tools.shown.value, false)
  })

  it('停着不动 2 秒收回，在原来的范围里再动一下又出来', t => {
    const { tools, wait } = setup(t)
    assert.equal(tools.still.value, true)
    tools.move(950)
    tools.move(910)
    assert.equal(tools.still.value, false)
    wait(2000)
    assert.deepEqual([tools.shown.value, tools.still.value], [false, true])
    tools.move(911)
    assert.deepEqual([tools.shown.value, tools.still.value], [true, false])
  })

  it('翻看范围菜单开着和刚选完时不收回', t => {
    const { tools, bar, wait } = setup(t)
    tools.move(950)
    bar.held = true
    tools.move(800)
    wait(5000)
    assert.equal(tools.shown.value, true)
    bar.held = false
    tools.keep()
    tools.move(801)
    wait(1999)
    assert.equal(tools.shown.value, true)
    wait(1)
    assert.equal(tools.shown.value, false)
  })

  it('拖动照片时不滑出', t => {
    const { tools } = setup(t)
    tools.move(960, true)
    assert.equal(tools.shown.value, false)
    tools.move(961)
    assert.equal(tools.shown.value, true)
  })
})

it('Esc 一次退一层，关闭大图之前不改底栏和照片信息的选择', () => {
  const open = { menu: true, shortcuts: true, text: true, zoom: true }
  const steps: string[] = []
  for (;;) {
    const layer = escapeLayer(open)
    steps.push(layer)
    if (layer === 'close') break
    open[layer] = false
  }
  assert.deepEqual(steps, ['menu', 'shortcuts', 'text', 'zoom', 'close'])
})

it('底栏和照片信息默认收起，忽略旧开关，分别记住上次的选择', async (t) => {
  const saved = new Map<string, string>([['viewer-full', '1']])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
  } })
  t.after(() => Reflect.deleteProperty(globalThis, 'localStorage'))
  const load = async (n: number) => (await import(`../../web/src/components/gallery/useFullView?${n}`) as typeof import('../../web/src/components/gallery/useFullView')).useFullView()
  const first = await load(1)
  const values = (view: typeof first) => [view.pinned.value, view.savedInfo.value]
  assert.deepEqual(values(first), [false, false])
  first.setPinned(true)
  assert.deepEqual(values(await load(2)), [true, false])
  first.setInfo(true)
  first.setPinned(false)
  assert.deepEqual(values(await load(3)), [false, true])
  first.setInfo(false)
  assert.deepEqual(values(await load(4)), [false, false])
})

it('固定底栏默认用 H，可以改键；旧改键占用 H 时保留它', (t) => {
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
  for (const zh of ['固定底栏', '收起底栏', '固定底栏 / 收起底栏']) assert.ok(translations[zh as keyof typeof translations], zh)
})
