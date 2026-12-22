import test from 'node:test'
import assert from 'node:assert/strict'
import { enterFade, enterProgress, headerFade, lastAtOrAbove, leaveFade, monthOfDay, pinnedAt, veilAmount, veilGradient, VEIL_REACH, type Mark } from '../../web/src/components/gallery/readingPosition'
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

const still = (month: string | null, day: string | null) => ({ month, day, next: null, progress: 0, whole: false })

test('月标题滚到固定行位置之前不显示固定行；停在年标题上也不显示', () => {
  assert.deepEqual(at(0), still(null, null))
  assert.deepEqual(at(to(0)), still(null, null))
  assert.deepEqual(at(to(6)), still(null, null))
  assert.deepEqual(at(to(1)), still('2026-11', null))
})

test('第一个月标题进入固定行时整行换进来', () => {
  const s = at(to(1, PIN + BAR / 2))
  assert.deepEqual(s, { month: null, day: null, next: { month: '2026-11', day: null }, progress: 0.5, whole: true })
  assert.equal(veilAmount(s), 0.5)
})

test('滑到下一天只换日期；下一个是月或年标题时整行换', () => {
  assert.deepEqual(at(to(3, PIN + BAR)), still('2026-11', '2026-11-03'))
  assert.deepEqual(at(to(3, PIN + BAR - 11)), {
    month: '2026-11', day: '2026-11-03', next: { month: '2026-11', day: '2026-11-02' }, progress: 0.25, whole: false,
  })
  assert.deepEqual(at(to(3)), still('2026-11', '2026-11-02'))
  const toMonth = at(to(5, PIN + 22))
  assert.deepEqual(toMonth, { month: '2026-11', day: null, next: { month: '2026-10', day: null }, progress: 0.5, whole: true })
  assert.equal(veilAmount(toMonth), 1)
})

test('换到年标题时固定行消失，底色同步退回原来的样子', () => {
  const s = at(to(6, PIN + 11))
  assert.deepEqual(s, { month: '2026-10', day: null, next: { month: null, day: null }, progress: 0.75, whole: true })
  assert.equal(veilAmount(s), 0.25)
})

test('并排行的小日期只显示年月', () => {
  assert.deepEqual(at(to(4)), still('2026-11', null))
  // 并排行进来时换掉前一天的日期
  assert.deepEqual(at(to(4, PIN + BAR / 2)).next, { month: '2026-11', day: null })
})

test('原标题、旧文字、新文字的淡入淡出错开', () => {
  for (let p = 0; p <= 1; p += 0.01) {
    if (enterFade(p) > 0) {
      assert.equal(headerFade(p), 0)
      assert.equal(leaveFade(p), 0)
    }
  }
  assert.deepEqual([headerFade(0), leaveFade(0), enterFade(1)], [1, 1, 1])
})

test('顶部渐变：两端分别是原来的样子与固定行的样子', () => {
  assert.match(veilGradient(0, PIN), /100%, transparent\) 34px, .* 0%, transparent\) 112px\)$/)
  assert.match(veilGradient(1, PIN), new RegExp(`100%, transparent\\) ${PIN - 4}px, .* 0%, transparent\\) ${PIN + VEIL_REACH}px\\)$`))
})

test('边界：亚像素误差、二分查找、进度、月份键、日期标签', () => {
  assert.equal(lastAtOrAbove(3, (i) => [80.4, 81, 200][i], 80), 0)
  assert.equal(lastAtOrAbove(0, () => 0, 80), -1)
  assert.equal(enterProgress(123.7, PIN, BAR), 0)
  assert.equal(enterProgress(0, PIN, BAR), 1)
  assert.equal(monthOfDay('2026-11-01'), '2026-11')
  assert.equal(monthOfDay('未知日期-00-00'), '未知日期-00')
  assert.equal(withPlace('1日', '墨尔本'), '1日 · 墨尔本')
  assert.equal(withPlace('1日', ''), '1日')
})
