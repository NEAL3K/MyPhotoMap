import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { funnel } from '../../web/src/components/trash/genie'

const photo = { left: 80, top: 60, width: 960, height: 640 }
const targets = [
  { name: '右上角', x: 1170, y: 30 },
  { name: '正下方', x: 560, y: 760 },
  { name: '照片内', x: 980, y: 80 },
  { name: '中心重合', x: 560, y: 380 },
  { name: '左侧', x: 20, y: 380 },
]
type Point = { x: number; y: number }
function area(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

for (const target of targets) describe('垃圾桶在' + target.name, () => {
  const width = 12
  const mesh = funnel(photo, { ...target, width })
  const grid = (u: number) => {
    const move = mesh.at(u)
    return mesh.rows.map(t => mesh.columns.map(s => move(s, t)))
  }

  it('开头每个点在原位，结束时整张照片都在桶口内', () => {
    const start = grid(0)
    const end = grid(1)
    for (const [j, row] of start.entries()) for (const [i, p] of row.entries()) {
      const q = mesh.point(mesh.columns[i], mesh.rows[j])
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-8)
      const last = end[j][i]
      assert.ok(Math.hypot(last.x - target.x, last.y - target.y) <= width / 2 + 1e-8)
    }
  })

  it('收口和滑入时两个三角形都不翻折，已进入桶口的允许重合', () => {
    for (let frame = 0; frame <= 45; frame++) {
      const rows = grid(frame / 45)
      for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < rows[j].length - 1; i++) {
        const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i], d = rows[j + 1][i + 1]
        assert.ok(area(a, b, c) >= -1e-8)
        assert.ok(area(b, d, c) >= -1e-8)
      }
    }
  })
})
