import test from 'node:test'
import assert from 'node:assert/strict'
import { blocksWithin, dateRows, partRows, rowBreaks, rowMetrics, type RowMetrics } from '../../web/src/components/gallery/galleryRows'
import { nextRange, type CardRange } from '../../web/src/components/gallery/cardWindow'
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
const headDays = (layout: ReturnType<typeof dateRows>) => layout.heads.map((h) => h.day?.fullDate ?? null)

test('画廊从几千张增加到几万张，屏幕附近同时生成的卡片数仍有上限', () => {
  const viewport = 900
  function counts(total: number) {
    const { rows, height } = rowsOf([day('2026-05-03', total)])
    const middle = rows[Math.floor(rows.length / 2)].top
    let range: CardRange | null = null
    return [0, middle, middle + viewport, height - viewport, 0].map(top => {
      range = nextRange(range, -top, viewport, height)
      const count = blocksWithin(rows, range).reduce((sum, row) => sum + row.cells.length, 0)
      // 上下各最多保留三屏，另算两端不完整的行。
      const limit = (Math.ceil(7 * viewport / rows[0].height) + 2) * rows[0].cells.length
      assert.ok(count > 0 && count <= limit)
      return count
    })
  }
  assert.deepEqual(counts(4_000), counts(40_000))
})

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

test('每天从新的一行开始：只有一张的几天也各占一行，靠左，不拉伸', () => {
  const layout = rowsOf([day('2026-05-09', 12), day('2026-05-03', 1, '广州市'), day('2026-05-02', 2), day('2026-05-01', 1)])
  assert.deepEqual(headDays(layout), ['2026-05-03', '2026-05-02', '2026-05-01'])
  const own = layout.heads.map((h) => layout.rows.find((r) => r.top === h.top + h.height)!)
  assert.deepEqual(own.map((r) => r.cells.length), [1, 2, 1])
  for (const [i, row] of own.entries()) {
    assert.deepEqual([row.cells[0].left, row.height], [0, m.target])
    assert.ok(row.cells.every((c) => c.card.photo.id.startsWith(layout.heads[i].day!.fullDate)))
  }
})

test('最前面的一天由顶部栏的日期代替，照片从顶端开始；换月时标签带上月份，年份不写在列表里', () => {
  const layout = rowsOf([day('2026-05-03', 12), day('2026-04-02', 12), day('2025-12-01', 12)])
  assert.deepEqual(layout.lead, { year: '2026', month: '2026-05', day: '2026-05-03' })
  assert.equal(layout.rows[0].top, 0)
  assert.deepEqual(layout.heads.map((h) => [h.year?.year ?? null, h.month?.fullMonth ?? null]), [[null, '2026-04'], [null, '2025-12']])
})

test('折叠一天只留标签，折叠一个月只留月份；折叠起来的日期没有跳转位置', () => {
  const days = [day('2026-05-09', 12), day('2026-05-03', 1), day('2026-05-02', 1), day('2026-04-02', 3)]
  const folded = (id: string) => id === 'day-2026-05-03' || id === 'month-2026-04'
  const layout = rowsOf(days, m, folded)
  assert.deepEqual(headDays(layout), ['2026-05-03', '2026-05-02', null])
  assert.ok(!layout.rows.some((r) => r.cells.some((c) => c.card.photo.id.startsWith('2026-05-03') || c.card.photo.id.startsWith('2026-04'))))
  assert.ok(layout.tops.has('day-2026-05-03') && layout.tops.has('month-2026-04') && !layout.tops.has('day-2026-04-02'))
  assert.equal(layout.height, layout.heads[2].top + layout.heads[2].height)
  // 折叠一年只留年份
  const [year] = rowsOf(days, m, (id) => id === 'year-2026').heads
  assert.deepEqual([year.year?.year, year.month, year.day], ['2026', null, null])
})

test('综合搜索分两段：各先显示两行，收起只留标题，展开全部后没有「显示全部」', () => {
  const [a, b] = [day('2026-05-03', 60).cards, day('2026-05-04', 2).cards]
  const layout = (more: object) => partRows([
    { key: 'name', cards: a, folded: false, brief: true, ...more }, { key: 'ocr', cards: b, folded: false, brief: true },
  ], m)
  const kinds = (l: ReturnType<typeof partRows>) => l.parts.map((p) => `${p.part.key}:${p.kind}`)
  const cells = (l: ReturnType<typeof partRows>, key: string) => l.rows.flatMap((r) => r.cells).filter((c) => c.part === key).length

  const brief = layout({})
  assert.deepEqual(kinds(brief), ['name:title', 'name:more', 'ocr:title'])
  assert.equal(brief.rows.length, 3)
  assert.equal(cells(brief, 'ocr'), 2)
  const all = layout({ brief: false })
  assert.deepEqual(kinds(all), ['name:title', 'ocr:title'])
  assert.equal(cells(all, 'name'), 60)
  const folded = layout({ folded: true })
  assert.deepEqual(kinds(folded), ['name:title', 'ocr:title'])
  assert.equal(cells(folded, 'name'), 0)
})
