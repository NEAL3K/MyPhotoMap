import assert from 'node:assert/strict'
import test from 'node:test'
import { FIT, moveFrames, zoomStep } from '../../web/src/components/compare/compareFrames'

const both = () => true
const max = [4, 4]
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('同步缩放移动：两边始终相同，缩回去正好放下整张', () => {
  let f = moveFrames([FIT, FIT], both, max, { factor: 2, px: 0.25, py: 0.75 })
  assert.deepEqual(f[0], f[1])
  assert.equal(f[0].z, 2)
  near(f[0].x, -0.25)
  f = moveFrames(f, both, max, { dx: 9, dy: -9 })
  near(f[0].x, 0)
  near(f[0].y, -1)
  assert.deepEqual(moveFrames(f, both, max, { factor: 0.01 }), [FIT, FIT])
})

test('单独对齐后再同步：位移差和倍数之比不变，碰到边缘也不错开', () => {
  const only = (i: number) => i === 1
  let f = moveFrames([{ x: -1, y: -1, z: 3 }, { x: -1, y: -1, z: 3 }], only, max, { factor: 1.1, dx: 0.1 })
  assert.deepEqual(f[0], { x: -1, y: -1, z: 3 })
  const gap = f[1].x - f[0].x
  f = moveFrames(f, both, max, { dx: 5 })
  near(f[1].x - f[0].x, gap)
  const before = f[1].z / f[0].z
  f = moveFrames(f, both, max, { factor: 3 })
  near(f[1].z / f[0].z, before)
  assert.ok(Math.max(f[0].z, f[1].z) <= 4 + 1e-9)
  for (const { x, y, z } of f) assert.ok(x <= 1e-9 && y <= 1e-9 && x + z >= 1 - 1e-9 && y + z >= 1 - 1e-9)
})

test('单独调整一边时滚轮的步子更小', () => {
  assert.equal(zoomStep(1, 1, 1, false), 1.25)
  near(2 * zoomStep(1, 1, 2, true), 2.05)
})
