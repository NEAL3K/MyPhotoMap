import test from 'node:test'
import assert from 'node:assert/strict'
import { dayLabel, gearOf, noPointsText, pointsOf, readingDays, summaryText } from '../../web/src/components/gallery/sidebarStats'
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
  assert.equal(dayLabel([d9]), '11月9日')
  assert.equal(dayLabel([d7, d6]), '11月7日、6日')
  assert.equal(dayLabel([unknown]), '未知日期')
  assert.equal(noPointsText([d9], 'day'), '这一天的照片没有位置信息')
  assert.equal(noPointsText([d7, d6], 'day'), '这几天的照片没有位置信息')
  assert.equal(noPointsText([d9], 'month'), '这个月的照片没有位置信息')
  for (const range of ['day', 'month'] as const) assert.equal(noPointsText([unknown], range), '这些照片没有位置信息')
})

test('张数：按日一天只写张数，几天并排合计；按月始终写天数；未知日期没有天数', () => {
  const a = day('2026-11-07', [{}, {}])
  const b = day('2026-11-06', [{}])
  assert.equal(summaryText([a], 'day'), '共 2 张')
  assert.equal(summaryText([a, b], 'day'), '拍摄 2 天 · 3 张')
  assert.equal(summaryText([a], 'month'), '拍摄 1 天 · 2 张')
  for (const range of ['day', 'month'] as const) assert.equal(summaryText([day('未知日期-00-00', [{}])], range), '共 1 张')
})

test('器材：几天合在一起数，多的在前，最多三个，没有信息的不计入', () => {
  const a = day('2026-11-07', [{ cameraName: 'A' }, { cameraName: 'B', lensName: 'L' }, {}])
  const b = day('2026-11-06', [{ cameraName: 'B' }, { cameraName: 'C' }, { cameraName: 'D' }])
  assert.deepEqual(gearOf([a, b]), {
    cameras: [{ name: 'B', count: 2 }, { name: 'A', count: 1 }, { name: 'C', count: 1 }],
    lenses: [{ name: 'L', count: 1 }],
  })
  assert.deepEqual(gearOf([day('2026-11-05', [{}])]), { cameras: [], lenses: [] })
})
