import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { createEdge, escapeLayer } from '../../web/src/components/gallery/useFullView'
import { useShortcuts } from '../../web/src/composables/shortcuts'
import { translations } from '../../web/src/composables/uiText'

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const bar = { held: false, resting: false }
  const edge = createEdge({ reach: () => 110, hold: () => bar.held, resting: () => bar.resting })
  return { edge, bar, wait: (ms: number) => t.mock.timers.tick(ms) }
}

describe('大图顶栏和底栏', () => {
  it('两边独立，靠近 70 像素内滑出，移出栏高立即收起', t => {
    const { edge: top } = setup(t)
    const bottom = createEdge({ reach: () => 96, hold: () => false, resting: () => false })
    top.move(71)
    assert.equal(top.shown.value, false)
    top.move(69)
    top.move(109)
    assert.equal(top.shown.value, true)
    bottom.move(10)
    top.move(110)
    assert.equal(top.shown.value, false)
    assert.equal(bottom.shown.value, true)
    bottom.stop()
    assert.equal(bottom.shown.value, false)
  })

  it('停住两秒收回，在原来的范围里再动一下又出来', t => {
    const { edge, wait } = setup(t)
    edge.move(50)
    wait(1000)
    edge.move(90)
    wait(1999)
    assert.equal(edge.shown.value, true)
    wait(1)
    assert.equal(edge.shown.value, false)
    edge.move(91)
    assert.equal(edge.shown.value, true)
  })

  it('停在按钮上或菜单打开时保持显示，在栏外关闭菜单立即收起', t => {
    const { edge, bar, wait } = setup(t)
    edge.move(50)
    bar.resting = true
    wait(5000)
    assert.equal(edge.shown.value, true)
    bar.resting = false
    bar.held = true
    edge.move(Infinity)
    wait(5000)
    assert.equal(edge.shown.value, true)
    bar.held = false
    edge.release()
    assert.equal(edge.shown.value, false)
  })
})

for (const panel of ['text', 'people'] as const) {
  it(`Esc 先关菜单和快捷键，再关${panel === 'text' ? '图中文字' : '人物'}，还原缩放后退出大图`, () => {
    const open = { menu: true, shortcuts: true, text: panel === 'text', people: panel === 'people', zoom: true }
    const steps: string[] = []
    for (;;) {
      const layer = escapeLayer(open)
      steps.push(layer)
      if (layer === 'close') break
      open[layer] = false
    }
    assert.deepEqual(steps, ['menu', 'shortcuts', panel, 'zoom', 'close'])
  })
}

it('只开人物时第一次 Esc 关闭人物，第二次关闭大图', () => {
  const open = { menu: false, shortcuts: false, text: false, people: true, zoom: false }
  assert.equal(escapeLayer(open), 'people')
  open.people = false
  assert.equal(escapeLayer(open), 'close')
})

it('两栏默认固定，照片信息默认收起，忽略旧开关，分别记住上次的选择', async (t) => {
  const saved = new Map<string, string>([['viewer-full', '1']])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
  } })
  t.after(() => Reflect.deleteProperty(globalThis, 'localStorage'))
  const load = async (n: number) => (await import(`../../web/src/components/gallery/useFullView?${n}`) as typeof import('../../web/src/components/gallery/useFullView')).useFullView()
  const first = await load(1)
  const values = (view: typeof first) => [view.toolsOn.value, view.savedInfo.value]
  assert.deepEqual(values(first), [true, false])
  first.setTools(false)
  assert.deepEqual(values(await load(2)), [false, false])
  first.setInfo(true)
  first.setTools(true)
  assert.deepEqual(values(await load(3)), [true, true])
  first.setInfo(false)
  assert.deepEqual(values(await load(4)), [true, false])
})

it('固定两栏默认用 H，可以改键；旧改键占用 H 时保留它', (t) => {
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
  for (const zh of ['固定顶栏和底栏', '固定 / 收起顶栏和底栏']) assert.ok(translations[zh as keyof typeof translations], zh)
})
