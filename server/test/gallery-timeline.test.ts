import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { timelineScale } from '../../web/src/components/gallery/timeline'

describe('画廊时间轴', () => {
    it('空结果不画轴；只有一天时指针在任何位置都落在这一天', () => {
        assert.equal(timelineScale([]), null)
        assert.equal(timelineScale(['未知日期-00-00']), null)
        const single = timelineScale(['2024-08-19'])!
        assert.deepEqual(single.positions, [0])
        assert.equal(single.ticks(480).length, 1)
        for (const f of [-1, 0, 0.5, 1, 2]) {
            assert.deepEqual(single.at(f), { date: '2024-08-19', index: 0 })
        }
    })

    it('相邻拍摄日按日历距离分布，空档不压缩，悬停与跳转各取对应日期', () => {
        const scale = timelineScale(['2025-01-01', '2024-12-31', '2024-01-01'])!
        assert.deepEqual(scale.positions, [0, 1 / 366, 1])
        assert.deepEqual(scale.at(0.5), { date: '2024-07-02', index: 1 })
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
        assert.deepEqual(asc.at(0.4), { date: '2024-10-05', index: 1 })
        assert.deepEqual(desc.at(0.6), asc.at(0.4))
    })

    it('闰年与月长反映在刻度间距，年界不偏移', () => {
        const asc = timelineScale(['2023-12-31', '2024-03-01'])!
        assert.deepEqual(asc.ticks(620).map(t => t.fraction), [0, 1 / 61, 32 / 61, 1])
        const desc = timelineScale(['2024-03-01', '2023-12-31'])!
        assert.deepEqual(desc.ticks(620).map(t => t.fraction), [0, 1 / 61, 30 / 61, 1])
        for (const s of [asc, desc]) {
            for (const tick of s.ticks(620)) {
                const [year, month] = s.at(tick.fraction).date.split('-').map(Number)
                assert.deepEqual([year, month], [tick.year, tick.month])
            }
        }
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
