import test from 'node:test'
import assert from 'node:assert/strict'
import { lastAtOrAbove, monthOfDay, readingAt, readingLine } from '../../web/src/components/gallery/readingPosition'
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

test('读到哪里的线：离底部还远时在顶部栏下面，往下滚时逐渐下移，到最底落在照片区末尾', () => {
  // 照片区高 3000，从 60 开始，窗口高 1000，最下面留 48：一共能滚 2108
  const max = 60 + 3000 + 48 - 1000
  const at = (scrolled: number) => readingLine(60, 60 + 3000 - scrolled, scrolled, max - scrolled)
  assert.equal(at(0), 60)
  assert.equal(at(max - 900), 60)
  assert.equal(at(max), 1000 - 48)
  // 在照片区里读到的位置只会跟着往下，不会倒退
  for (let s = 10; s <= max; s += 10) assert.ok(at(s) + s > at(s - 10) + s - 10)
})

test('读到哪里的线：只能滚一点时从顶部栏下面开始，到底也落在末尾；不能滚动时不动', () => {
  const at = (scrolled: number) => readingLine(60, 1052 - scrolled, scrolled, 100 - scrolled)
  assert.equal(at(0), 60)
  assert.equal(at(100), 952)
  assert.equal(readingLine(60, 700, 0, 0), 60)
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
