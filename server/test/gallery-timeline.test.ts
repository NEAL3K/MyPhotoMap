import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { timelineScale } from '../../web/src/components/gallery/timeline'

describe('画廊时间轴', () => {
    it('空结果不画轴；只有一天时指针在任何位置都落在这一天', () => {
        assert.equal(timelineScale([]), null)
        assert.equal(timelineScale(['未知日期-00-00']), null)
        const single = timelineScale(['2024-08-19'])!
        // 两头补满整年，从 12 月 31 日排到 1 月 1 日
        assert.deepEqual(single.positions, [134 / 365])
        assert.equal(single.ticks(480).length, 12)
        for (const f of [-1, 0, 0.5, 1, 2]) {
            assert.deepEqual(single.at(f), { date: '2024-08-19', index: 0 })
        }
    })

    it('相邻拍摄日按日历距离分布，空档不压缩，没有照片的日子落在最近的拍摄日', () => {
        const scale = timelineScale(['2025-01-01', '2024-12-31', '2024-01-01'])!
        assert.deepEqual(scale.positions, [364 / 730, 365 / 730, 1])
        assert.deepEqual(scale.at(0.7), { date: '2024-12-31', index: 1 })
        assert.deepEqual(scale.at(0.8), { date: '2024-01-01', index: 2 })
        assert.deepEqual(scale.at(-1), { date: '2025-01-01', index: 0 })
        assert.deepEqual(scale.at(1.5), { date: '2024-01-01', index: 2 })
    })

    it('相同月份的正倒序互为镜像，等距时都落在较新的拍摄日', () => {
        const dates = ['2024-10-01', '2024-10-09', '2024-10-11']
        const asc = timelineScale(dates)!
        const desc = timelineScale([...dates].reverse())!
        assert.deepEqual(asc.positions, [274 / 365, 282 / 365, 284 / 365])
        assert.deepEqual(desc.positions, [81 / 365, 83 / 365, 91 / 365])
        for (const s of [asc, desc]) {
            s.positions.forEach((f, index) => assert.deepEqual(s.at(f), { date: s.dates[index], index }))
        }
        // 10 月 5 日离 1 日和 9 日一样近
        assert.deepEqual(asc.at(278 / 365), { date: '2024-10-09', index: 1 })
        assert.deepEqual(desc.at(87 / 365), { date: '2024-10-09', index: 1 })
    })

    it('闰年与月长反映在刻度间距，年界不偏移', () => {
        const asc = timelineScale(['2023-12-31', '2024-03-01'])!
        const desc = timelineScale(['2024-03-01', '2023-12-31'])!
        for (const s of [asc, desc]) {
            const ticks = s.ticks(1200)
            assert.equal(ticks.length, 24)
            assert.deepEqual(ticks.filter(t => t.major).map(t => t.year), s === asc ? [2023, 2024] : [2024, 2023])
        }
        // 每月在进入该月的第一天画线：正序是 1 日，倒序是最后一天
        const at = (s: typeof asc, year: number, month: number) => Math.round(Math.abs(s.ticks(1200).find(t => t.year === year && t.month === month)!.fraction) * 730)
        assert.deepEqual([at(asc, 2024, 1), at(asc, 2024, 2), at(asc, 2024, 3)], [365, 396, 425])
        assert.deepEqual([at(desc, 2024, 12), at(desc, 2024, 2), at(desc, 2023, 12)], [0, 306, 366])
    })

    it('跨越许多年时按可用高度减少文字，不改变跳转位置', () => {
        const s = timelineScale(['2090-02-20', '1980-01-31', '1900-01-03'])!
        for (const h of [0, 120, 500, 4000]) {
            const ticks = s.ticks(h)
            const labels = ticks.filter(t => t.label)
            assert.ok(ticks.length <= Math.ceil(h / 4) + 1)
            assert.ok(labels.length > 0)
            labels.slice(1).forEach((t, i) => assert.ok((t.fraction - labels[i].fraction) * h >= 26))
            assert.equal(s.at(s.positions[1]).index, 1)
        }
    })
})
