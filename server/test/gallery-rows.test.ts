import test from 'node:test'
import assert from 'node:assert/strict'
import { dateRows, rowBreaks, rowMetrics, type RowMetrics } from '../../web/src/components/gallery/galleryRows'
import type { DayGroup, YearGroup } from '../../web/src/utils/groupPhotosByDate'

const GAP = 3
const WIDTH = 1500
const m = rowMetrics(WIDTH, 1920, 'm')
const none = () => false

function day(fullDate: string, count: number, locationName = ''): DayGroup {
  const photos = Array.from({ length: count }, (_, i) => ({ id: `${fullDate}-${i}`, width: 3, height: 2, locationName })) as unknown as DayGroup['photos']
  return { date: fullDate.slice(8), fullDate, photos, cards: photos.map((photo) => ({ photo, seq: null })) }
}

/** 按 年-月 收成分组，日子按给的顺序排 */
function group(...days: DayGroup[]): YearGroup[] {
  const years: YearGroup[] = []
  for (const d of days) {
    const [year, month] = [d.fullDate.slice(0, 4), d.fullDate.slice(0, 7)]
    let y = years.find((v) => v.year === year)
    if (!y) years.push(y = { year, label: `${year}年`, months: [], photoCount: 0 })
    let mo = y.months.find((v) => v.fullMonth === month)
    if (!mo) y.months.push(mo = { month: month.slice(5), fullMonth: month, label: `${+month.slice(5)}月`, days: [], photoCount: 0 })
    mo.days.push(d)
  }
  return years
}

const rowsOf = (days: DayGroup[], metrics: RowMetrics = m, folded: (id: string) => boolean = none) => dateRows(group(...days), metrics, folded)
const headDays = (layout: ReturnType<typeof dateRows>) => layout.heads.map((h) => h.days.map((d) => d.day.fullDate))

test('三档行高，窄窗口按比例缩小', () => {
  assert.deepEqual((['s', 'm', 'l'] as const).map((s) => rowMetrics(WIDTH, 1920, s).target), [160, 235, 320])
  assert.deepEqual((['s', 'm', 'l'] as const).map((s) => Math.round(rowMetrics(380, 390, s).target)), [75, 110, 150])
})

test('除末行外每行左右撑满、行高接近所选大小；末行不拉伸；顺序就是时间顺序', () => {
  const d = day('2026-05-03', 38)
  const { rows } = rowsOf([d])
  assert.deepEqual(rows.flatMap((r) => r.cells.map((c) => c.card.photo.id)), d.photos.map((p) => p.id))
  for (const r of rows.slice(0, -1)) {
    const last = r.cells[r.cells.length - 1]
    assert.ok(Math.abs(last.left + last.width - WIDTH) < 0.01)
    assert.ok(r.height > m.target * 0.62 && r.height < m.target * 1.4, `行高 ${r.height}`)
  }
  assert.ok(rows[rows.length - 1].height <= m.target)
  rows.slice(1).forEach((r, i) => assert.ok(Math.abs(r.top - rows[i].top - rows[i].height - GAP) < 0.01))
})

test('比一行还宽的全景单独一行，缩到页面宽度', () => {
  assert.deepEqual(rowBreaks([20, 1.5], m), [1, 2])
})

test('照片少的相邻几天共用一行，标签对齐各自的第一张；一天超过一行时单独起行', () => {
  const layout = rowsOf([day('2026-05-09', 12), day('2026-05-03', 1, '广州市'), day('2026-05-02', 2), day('2026-05-01', 12)])
  assert.deepEqual(headDays(layout), [['2026-05-03', '2026-05-02'], ['2026-05-01']])
  const [shared] = layout.heads
  const row = layout.rows.find((r) => r.top === shared.top + shared.height)!
  assert.equal(row.cells.length, 3)
  assert.deepEqual(shared.days.map((d) => d.left), [row.cells[0].left, row.cells[1].left])
})

test('不跨月共用一行；照片比标签窄时让开标签的宽度，左右不撑满', () => {
  assert.deepEqual(headDays(rowsOf([day('2026-05-09', 12), day('2026-05-01', 1), day('2026-04-30', 1)])), [['2026-05-01'], ['2026-04-30']])
  const narrow = day('2026-05-02', 1, '广州市')
  Object.assign(narrow.photos[0], { width: 1, height: 2 })
  const layout = rowsOf([day('2026-05-09', 12), narrow, day('2026-05-01', 1)])
  assert.deepEqual(headDays(layout), [['2026-05-02', '2026-05-01']])
  const [first, second] = layout.heads[0].days
  assert.equal(second.left, first.left + m.labelWidth(narrow))
  const row = layout.rows[layout.rows.length - 1]
  assert.equal(row.height, m.target)
  assert.equal(row.cells[1].left, second.left)
})

test('最前面单独起行的一天由顶部栏的日期代替，照片从顶端开始；换月时标签带上月份，年份不写在列表里', () => {
  const layout = rowsOf([day('2026-05-03', 12), day('2026-04-02', 12), day('2025-12-01', 12)])
  assert.deepEqual(layout.lead, { year: '2026', month: '2026-05', day: '2026-05-03' })
  assert.equal(layout.rows[0].top, 0)
  assert.deepEqual(layout.heads.map((h) => [h.year?.year ?? null, h.month?.fullMonth ?? null]), [[null, '2026-04'], [null, '2025-12']])
  // 第一行由几天共用时，每一天都写出来
  assert.deepEqual(headDays(rowsOf([day('2026-05-03', 1), day('2026-05-02', 1)])), [['2026-05-03', '2026-05-02']])
})

test('折叠一天只留标签，折叠一个月只留月份；折叠起来的日期没有跳转位置', () => {
  const days = [day('2026-05-09', 12), day('2026-05-03', 1), day('2026-05-02', 1), day('2026-04-02', 3)]
  const folded = (id: string) => id === 'day-2026-05-03' || id === 'month-2026-04'
  const layout = rowsOf(days, m, folded)
  assert.deepEqual(headDays(layout), [['2026-05-03', '2026-05-02'], []])
  assert.ok(!layout.rows.some((r) => r.cells.some((c) => c.card.photo.id.startsWith('2026-05-03') || c.card.photo.id.startsWith('2026-04'))))
  assert.ok(layout.tops.has('day-2026-05-03') && layout.tops.has('month-2026-04') && !layout.tops.has('day-2026-04-02'))
  assert.equal(layout.height, layout.heads[1].top + layout.heads[1].height)
  // 折叠一年只留年份
  const [year] = rowsOf(days, m, (id) => id === 'year-2026').heads
  assert.deepEqual([year.year?.year, year.month, year.days], ['2026', null, []])
})
