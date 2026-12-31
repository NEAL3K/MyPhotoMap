import test from 'node:test'
import assert from 'node:assert/strict'
import { lastAtOrAbove, monthOfDay, readingAt, timelineDot } from '../../web/src/components/gallery/readingPosition'
import { withPlace } from '../../web/src/utils/dayPlaceLabel'

test('一天的标签还看得见时只写年月，滚过它才写那一天', () => {
  const mark = { kind: 'day', key: '2026-11-03' } as const
  assert.deepEqual(readingAt(mark, false), { month: '2026-11', day: null })
  assert.deepEqual(readingAt(mark, true), { month: '2026-11', day: '2026-11-03' })
})

test('停在折叠的月上时只写年月，停在折叠的年上时只写年份', () => {
  for (const passed of [false, true]) {
    assert.deepEqual(readingAt({ kind: 'month', key: '2026-10' }, passed), { month: '2026-10', day: null })
    assert.deepEqual(readingAt({ kind: 'year', key: '2025' }, passed), { year: '2025', month: null, day: null })
  }
})

// 三天：第一天 0–2000，第二天 2000–2900，最后一天 2900–3000。窗口高 1000，一共能滚 2100
const stops = [{ top: 0, at: 0 }, { top: 2000, at: 0.4 }, { top: 2900, at: 1 }, { top: 3000, at: 1 }]
const dotAt = (scrolled: number, range = 2100) => timelineDot(stops, scrolled, range - scrolled, range, 1000)

test('圆点：最顶时在最上面，最底时在最下面，离底部还远时按读到的那一处算', () => {
  assert.equal(dotAt(0), 0)
  assert.equal(dotAt(1000), 0.2)
  assert.equal(dotAt(2100), 1)
})

test('圆点：最后一屏逐渐加快，每滚一点都往下走，不跳', () => {
  let before = 0
  for (let y = 10; y <= 2100; y += 10) {
    const step = dotAt(y) - dotAt(y - 10)
    assert.ok(step > 0 && step < 0.03, `${y}: ${step}`)
    if (y > 1110 && y <= 2000) assert.ok(step > before)
    before = step
  }
})

test('圆点：只能滚一点时也从最上面走到最下面，不能滚动时停在最上面', () => {
  assert.equal(dotAt(0, 100), 0)
  assert.equal(dotAt(100, 100), 1)
  assert.equal(dotAt(0, 0), 0)
})

test('边界：亚像素误差、二分查找、月份键、日期标签', () => {
  assert.equal(lastAtOrAbove(3, (i) => [80.4, 81, 200][i], 80), 0)
  assert.equal(lastAtOrAbove(3, (i) => [80.4, 81, 200][i], 300), 2)
  assert.equal(lastAtOrAbove(0, () => 0, 80), -1)
  assert.equal(monthOfDay('2026-11-01'), '2026-11')
  assert.equal(monthOfDay('未知日期-00-00'), '未知日期-00')
  assert.equal(withPlace('1日', '墨尔本'), '1日 · 墨尔本')
  assert.equal(withPlace('1日', ''), '1日')
})
