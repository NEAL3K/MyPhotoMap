import test from 'node:test'
import assert from 'node:assert/strict'
import { rulerLayout } from '../../web/src/utils/rulerLayout'

test('标尺三栏的文字中心、长刻度和指针位置一致', () => {
  const { ticks, centers } = rulerLayout(3)
  assert.equal(ticks.length, 25)
  assert.deepEqual(ticks.filter(t => t.h === '12px').map(t => t.k), [4, 12, 20])
  assert.deepEqual(ticks.filter(t => t.h === '8px').map(t => t.k), [0, 8, 16, 24])
  assert.deepEqual(centers, [1 / 6, 1 / 2, 5 / 6].map(x => `${x * 100}%`))
})
