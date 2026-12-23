import test from 'node:test'
import assert from 'node:assert/strict'
import { createSettler, dayMapLabel, noPointsText, pointsOf, readingDays, SETTLE_MS } from '../../web/src/components/gallery/dayMap'
import type { DayGroup } from '../../web/src/utils/groupPhotosByDate'

const day = (fullDate: string, photos: unknown[] = []) =>
  ({ date: String(parseInt(fullDate.split('-')[2])), fullDate, photos, cards: [] }) as unknown as DayGroup

const d9 = day('2026-11-09')
const d7 = day('2026-11-07')
const d6 = day('2026-11-06')
const items = [{ kind: 'day' as const, day: d9 }, { kind: 'row' as const, days: [d7, d6] }]
const unknown = day('未知日期-00-00')

test('正在看的几天：单独的一天只画它，并排行整行一起画，停在年 / 月标题上取第一项', () => {
  assert.deepEqual(readingDays(items, '2026-11-09'), [d9])
  assert.deepEqual(readingDays(items, '2026-11-07'), [d7, d6])
  assert.deepEqual(readingDays(items, null), [d9])
  assert.deepEqual(readingDays(items.slice(1), null), [d7, d6])
  assert.deepEqual(readingDays([], null), [])
})

test('位置：几天合在一起去重；缺坐标、(0, 0) 不画；库里没有时用 EXIF', () => {
  const a = day('2026-11-07', [
    { latitude: 10, longitude: 20 },
    { latitude: 10.000001, longitude: 20 },
    { latitude: 0, longitude: 0 },
    { latitude: 10, longitude: null },
    { latitude: null, longitude: null },
  ])
  const b = day('2026-11-06', [
    { latitude: 10, longitude: 20 },
    { exif: { GPSLatitude: 11, GPSLongitude: 21 } },
  ])
  assert.deepEqual(pointsOf([a, b]), [[20, 10], [21, 11]])
})

test('文字：一天、几天、未知日期', () => {
  assert.equal(dayMapLabel([d9]), '11月9日')
  assert.equal(dayMapLabel([d7, d6]), '11月7日、6日')
  assert.equal(dayMapLabel([unknown]), '未知日期')
  assert.equal(noPointsText([d9]), '这一天的照片没有位置信息')
  assert.equal(noPointsText([d7, d6]), '这几天的照片没有位置信息')
  assert.equal(noPointsText([unknown]), '这些照片没有位置信息')
})

test('停下来才换：连续换天重新计时，滚得快时继续等，取消后不换', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let y = 0
  let applied = 0
  const s = createSettler(() => applied++, () => y, () => 1000)
  s.arm()
  t.mock.timers.tick(SETTLE_MS - 1)
  s.arm()
  t.mock.timers.tick(SETTLE_MS - 1)
  assert.equal(applied, 0)
  y = 900 // 同一天很长，日期没变但还在快速滚动
  t.mock.timers.tick(1)
  assert.equal(applied, 0)
  y = 950
  t.mock.timers.tick(SETTLE_MS)
  assert.equal(applied, 1)
  s.arm()
  s.cancel()
  t.mock.timers.tick(SETTLE_MS * 2)
  assert.equal(applied, 1)
})
