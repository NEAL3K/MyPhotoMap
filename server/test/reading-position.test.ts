import test from 'node:test'
import assert from 'node:assert/strict'
import { lastAtOrAbove, monthOfDay, readingAt } from '../../web/src/components/gallery/readingPosition'
import { withPlace } from '../../web/src/utils/dayPlaceLabel'

test('一天的标签还看得见时只写年月，滚过它才写那一天', () => {
  const mark = { kind: 'day', key: '2026-11-03' } as const
  assert.deepEqual(readingAt(mark, false), { month: '2026-11', day: null })
  assert.deepEqual(readingAt(mark, true), { month: '2026-11', day: '2026-11-03' })
})

test('几天共用一行、停在折叠的月上时只写年月，停在折叠的年上时只写年份', () => {
  for (const passed of [false, true]) {
    assert.deepEqual(readingAt({ kind: 'row', key: '2026-11', day: '2026-11-03' }, passed), { month: '2026-11', day: null })
    assert.deepEqual(readingAt({ kind: 'month', key: '2026-10' }, passed), { month: '2026-10', day: null })
    assert.deepEqual(readingAt({ kind: 'year', key: '2025' }, passed), { year: '2025', month: null, day: null })
  }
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
