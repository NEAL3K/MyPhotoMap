import assert from 'node:assert/strict'
import { it } from 'node:test'
import { KEEP_SCREENS, MOUNT_SCREENS, locateCard, nextRange, registerLocator, type CardRange } from '../../web/src/components/gallery/cardWindow'

const VH = 1000
const H = 100_000

it('来回滚动时，屏幕上下的预留范围始终都在，且不会越留越多', () => {
  let r: CardRange | null = null
  for (const [from, to] of [[-3000, 60_000], [60_000, 20_000], [20_000, H + 3000]]) {
    const dir = Math.sign(to - from)
    for (let y = from; y !== to; y += dir * 100) {
      r = nextRange(r, -y, VH, H)
      const clamp = (v: number) => Math.min(H, Math.max(0, v))
      assert.ok(r[0] <= clamp(y - MOUNT_SCREENS * VH), `上边 ${y} ${r}`)
      assert.ok(r[1] >= clamp(y + VH + MOUNT_SCREENS * VH), `下边 ${y} ${r}`)
      assert.ok(r[1] - r[0] <= (1 + 2 * KEEP_SCREENS) * VH, `太多 ${y} ${r}`)
    }
  }
})

it('小幅滚动时范围不变，不触发重渲染', () => {
  const r = nextRange(null, -50_000, VH, H)
  assert.equal(nextRange(r, -50_100, VH, H), r)
})

it('跳到远处时重新开始，不保留中间的卡片', () => {
  const r = nextRange(nextRange(null, 0, VH, H), -50_000, VH, H)
  assert.ok(r[0] >= 50_000 - KEEP_SCREENS * VH)
})

it('整组都在附近时，范围就是整组，滚动也不变', () => {
  const r = nextRange(null, 200, VH, 600)
  assert.deepEqual(r, [0, 600])
  assert.equal(nextRange(r, -300, VH, 600), r)
})

it('退出看图时只使用当前分组的位置，离开页面和折叠后不返回旧坐标', () => {
  let collapsed = false
  const old = registerLocator(id => id === 'cover' ? { top: 100, height: 120 } : null)
  const current = registerLocator(id => !collapsed && id === 'cover' ? { top: 60000, height: 320 } : null)
  try {
    old()
    assert.deepEqual(locateCard('cover'), { top: 60000, height: 320 })
    collapsed = true
    assert.equal(locateCard('cover'), null)
    collapsed = false
    current()
    assert.equal(locateCard('cover'), null)
  } finally {
    old()
    current()
  }
})
