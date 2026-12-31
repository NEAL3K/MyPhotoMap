import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { timelineScale } from '../../web/src/components/gallery/timeline'

describe('画廊时间轴', () => {
    it('空结果不画轴；只有一天时指针在任何位置都落在这一天', () => {
        assert.equal(timelineScale([]), null)
        assert.equal(timelineScale(['未知日期-00-00']), null)
        const single = timelineScale(['2024-08-19'])!
        assert.deepEqual(single.positions, [0])
        assert.deepEqual(single.ticks(480).map(t => [t.fraction, t.year, t.label]), [[0, 2024, true]])
        for (const f of [-1, 0, 0.5, 1, 2]) {
            assert.deepEqual(single.at(f), { date: '2024-08-19', index: 0 })
        }
    })

    it('相邻拍摄日按日历距离分布，空档不压缩，没有照片的日子落在最近的拍摄日', () => {
        const scale = timelineScale(['2025-01-01', '2024-12-31', '2024-01-01'])!
        assert.deepEqual(scale.positions, [0, 1 / 366, 1])
        assert.deepEqual(scale.at(0.4), { date: '2024-12-31', index: 1 })
        assert.deepEqual(scale.at(0.6), { date: '2024-01-01', index: 2 })
        assert.deepEqual(scale.at(-1), { date: '2025-01-01', index: 0 })
        assert.deepEqual(scale.at(1.5), { date: '2024-01-01', index: 2 })
    })

    it('相同月份的正倒序互为镜像，等距时都落在较新的拍摄日', () => {
        const dates = ['2024-10-01', '2024-10-09', '2024-10-11']
        const asc = timelineScale(dates)!
        const desc = timelineScale([...dates].reverse())!
        assert.deepEqual(asc.positions, [0, 0.8, 1])
        assert.deepEqual(desc.positions, [0, 0.2, 1])
        for (const s of [asc, desc]) {
            s.positions.forEach((f, index) => assert.deepEqual(s.at(f), { date: s.dates[index], index }))
        }
        // 10 月 5 日离 1 日和 9 日一样近
        assert.deepEqual(asc.at(0.4), { date: '2024-10-09', index: 1 })
        assert.deepEqual(desc.at(0.6), { date: '2024-10-09', index: 1 })
    })

    it('第一年和最后一年只画有照片的部分，闰年与月长反映在刻度间距', () => {
        const asc = timelineScale(['2023-11-20', '2024-03-10'])!
        const desc = timelineScale(['2024-03-10', '2023-11-20'])!
        // 每月在进入该月的第一天画线：正序是 1 日，倒序是最后一天
        const ticks = (s: typeof asc) => s.ticks(1200).map(t => [t.month, Math.round(t.fraction * 111)])
        assert.deepEqual(ticks(asc), [[11, 0], [12, 11], [1, 42], [2, 73], [3, 102]])
        assert.deepEqual(ticks(desc), [[3, 0], [2, 10], [1, 39], [12, 70], [11, 101]])
        for (const s of [asc, desc]) {
            assert.deepEqual(s.ticks(1200).filter(t => t.label).map(t => t.year), s === asc ? [2023, 2024] : [2024, 2023])
        }
    })

    it('第一年只剩几天、放不下两个年份时，写后面那一年', () => {
        const labels = timelineScale(['2026-01-04', '2023-06-01'])!.ticks(600).filter(t => t.label)
        assert.deepEqual(labels.map(t => t.year), [2025, 2024, 2023])
    })

    it('不超过两个月时每天一条刻度', () => {
        const short = timelineScale(['2026-10-05', '2026-10-01'])!
        assert.equal(short.byDay, true)
        assert.deepEqual(short.ticks(600).map(t => t.fraction), [0, 0.25, 0.5, 0.75, 1])
        assert.equal(timelineScale(['2026-10-05', '2026-07-01'])!.byDay, false)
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
