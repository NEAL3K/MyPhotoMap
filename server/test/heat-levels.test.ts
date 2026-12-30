import assert from 'node:assert/strict'
import test from 'node:test'
import { breathSeconds, HEAT_LEGEND, heatLevel } from '../../web/src/components/gallery/heatLevels'

test('热力图的分档边界和呼吸快慢', () => {
  const steps: [count: number, level: number, seconds?: number][] = [
    [0, 0], [1, 1], [20, 1], [21, 2], [50, 2], [51, 3], [100, 3], [101, 4], [200, 4], [201, 5], [500, 5],
    [501, 6, 6], [999, 6, 6], [1000, 6, 3.6], [1499, 6, 3.6], [1500, 6, 2.2], [9999, 6, 2.2],
  ]
  for (const [count, level, seconds] of steps) assert.deepEqual([heatLevel(count), breathSeconds(count)], [level, seconds], `${count} 张`)
})

test('图例和分档一致', () => {
  assert.deepEqual(HEAT_LEGEND.map((s) => s.text), ['1–20', '21–50', '51–100', '101–200', '201–500', '500+', '1,000+', '1,500+'])
  assert.deepEqual(HEAT_LEGEND.map((s) => heatLevel(s.count)), [1, 2, 3, 4, 5, 6, 6, 6])
  assert.deepEqual(HEAT_LEGEND.slice(5).map((s) => breathSeconds(s.count)), [6, 3.6, 2.2])
})
