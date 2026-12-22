import test from 'node:test'
import assert from 'node:assert/strict'
import { lastAtOrAbove, monthOfDay, pinnedAt, pushOffset, type Mark } from '../../web/src/components/gallery/readingPosition'
import { withPlace } from '../../web/src/utils/dayPlaceLabel'

const PIN = 80
const BAR = 44

/** 页面上的标记与它们在文档里的位置 */
const page: [Mark['kind'], string, number][] = [
  ['year', '2026', 300],
  ['month', '2026-11', 360],
  ['day', '2026-11-03', 420],
  ['day', '2026-11-02', 900],
  ['row', '2026-11', 1400],
  ['month', '2026-10', 1900],
  ['year', '2025', 2400],
  ['month', '2025-12', 2460],
]

const at = (scroll: number) =>
  pinnedAt(page.length, (i) => ({ kind: page[i][0], key: page[i][1] }), (i) => page[i][2] - scroll, PIN, BAR)
/** 让第 i 个标记的顶边落在视口 top 处的滚动距离 */
const to = (i: number, top = PIN) => page[i][2] - top

test('月标题滚到固定行位置之前不显示固定行；停在年标题上也不显示', () => {
  assert.equal(at(0).month, null)
  assert.equal(at(to(0)).month, null)
  assert.equal(at(to(6)).month, null)
  assert.equal(at(to(1, PIN + 1)).month, null)
  assert.deepEqual(at(to(1)), { month: '2026-11', day: null, push: 0, pushAll: false })
})

test('滑到下一天只推走日期；下一个是月或年标题时整行推走', () => {
  assert.deepEqual(at(to(3, PIN + BAR)), { month: '2026-11', day: '2026-11-03', push: 0, pushAll: false })
  assert.deepEqual(at(to(3, PIN + BAR - 10)), { month: '2026-11', day: '2026-11-03', push: -10, pushAll: false })
  assert.deepEqual(at(to(3)), { month: '2026-11', day: '2026-11-02', push: 0, pushAll: false })
  assert.deepEqual(at(to(5, PIN + 20)), { month: '2026-11', day: null, push: -24, pushAll: true })
  assert.equal(at(to(6, PIN + 20)).pushAll, true)
})

test('并排行的小日期只显示年月', () => {
  assert.deepEqual(at(to(4)), { month: '2026-11', day: null, push: 0, pushAll: true })
  // 并排行推走前一天的日期
  assert.equal(at(to(4, PIN + 30)).push, -14)
})

test('只显示年月时，下一个日期标题不推任何东西', () => {
  assert.equal(at(to(2, PIN + 10)).push, 0)
})

test('边界：亚像素误差、二分查找、推走距离、月份键、日期标签', () => {
  assert.equal(lastAtOrAbove(3, (i) => [80.4, 81, 200][i], 80), 0)
  assert.equal(lastAtOrAbove(0, () => 0, 80), -1)
  assert.equal(pushOffset(123.7, PIN, BAR), 0)
  assert.equal(pushOffset(0, PIN, BAR), -BAR)
  assert.equal(monthOfDay('2026-11-01'), '2026-11')
  assert.equal(monthOfDay('未知日期-00-00'), '未知日期-00')
  assert.equal(withPlace('1日', '墨尔本'), '1日 · 墨尔本')
  assert.equal(withPlace('1日', ''), '1日')
})
