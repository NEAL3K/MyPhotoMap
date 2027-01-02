import assert from 'node:assert/strict'
import test from 'node:test'
import { clusterByGrid, type ScreenNode } from '../../web/src/utils/screenCluster'

// 保留旧版逐点比较，作为聚合结果的对照。
// 格坐标编成一个数字键；屏幕坐标加上缓冲后远小于这个范围
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

function originalCluster<T>(
  input: ScreenNode<T>[],
  threshold: number,
  project: (lon: number, lat: number) => { x: number; y: number },
  maxRounds = 32,
): ScreenNode<T>[] {
  let nodes = input
  const t2 = threshold * threshold
  for (let round = 0; round < maxRounds; round++) {
    const n = nodes.length
    if (n <= 1) break

    const parent = new Int32Array(n)
    for (let i = 0; i < n; i++) parent[i] = i
    const find = (x: number): number => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] }
      return x
    }

    const grid = new Map<number, number[]>()
    let merged = false
    for (let i = 0; i < n; i++) {
      const a = nodes[i]
      const cx = Math.floor(a.x / threshold)
      const cy = Math.floor(a.y / threshold)
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.get(cellKey(cx + dx, cy + dy))
          if (!bucket) continue
          for (const j of bucket) {
            const b = nodes[j]
            const ddx = a.x - b.x
            const ddy = a.y - b.y
            if (ddx * ddx + ddy * ddy < t2) {
              const ri = find(i), rj = find(j)
              if (ri !== rj) { parent[ri] = rj; merged = true }
            }
          }
        }
      }
      const key = cellKey(cx, cy)
      const own = grid.get(key)
      if (own) own.push(i)
      else grid.set(key, [i])
    }
    if (!merged) break

    const groups = new Map<number, number[]>()
    for (let i = 0; i < n; i++) {
      const r = find(i)
      const g = groups.get(r)
      if (g) g.push(i)
      else groups.set(r, [i])
    }
    const next: ScreenNode<T>[] = []
    for (const arr of groups.values()) {
      if (arr.length === 1) { next.push(nodes[arr[0]]); continue }
      const children: T[] = []
      let sumLon = 0, sumLat = 0, maxLevel = 0
      for (const idx of arr) {
        const nd = nodes[idx]
        sumLon += nd.lon
        sumLat += nd.lat
        for (const c of nd.children) children.push(c)
        if (nd.level > maxLevel) maxLevel = nd.level
      }
      const lon = sumLon / arr.length
      const lat = sumLat / arr.length
      const p = project(lon, lat)
      next.push({ x: p.x, y: p.y, lon, lat, children, level: maxLevel + 1 })
    }
    nodes = next
  }
  return nodes
}

const project = (lon: number, lat: number) => ({ x: lon * 3, y: lat * 7 })
function point(x: number, y: number, id: number): ScreenNode<number> {
  return { x, y, lon: x / 3, lat: y / 7, children: [id], level: id % 3 }
}

function compare(coords: number[][], distance = 50) {
  const nodes = coords.map(([x, y], i) => point(x, y, i))
  const expected = originalCluster(nodes, distance, project)
  assert.deepEqual(clusterByGrid(nodes, distance, project), expected)
}

test('足迹气泡：密集、临界距离和无效投影与旧版一致', () => {
  compare(Array.from({ length: 500 }, (_, i) => [i % 5, i % 7]))
  compare(Array.from({ length: 200 }, (_, i) => [i % 2 ? 51.001 : 1, i % 5]))
  compare([[0, 0], [30, 40]])
  // 外圈先连成一组，重新投影后才和圆心合并。
  compare([[0, 0], ...Array.from({ length: 12 }, (_, i) =>
    [60 * Math.cos(i * Math.PI / 6), 60 * Math.sin(i * Math.PI / 6)])])
  compare([[NaN, 1], [0, 0], [NaN, 1], [Infinity, 2], [Infinity, 2], [1, 2], [0, -Infinity]])
  compare([[0, 0], [35, -65536 * 35]])
})

test('足迹气泡：固定种子对照合并后的位置、层级、照片和顺序', () => {
  let seed = 87231
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  for (let scene = 0; scene < 500; scene++) {
    const span = random() * 1500
    compare(Array.from({ length: Math.floor(random() * 180) }, () =>
      [(random() - 0.5) * span, (random() - 0.5) * span]), 10 + random() * 80)
  }
})

test('足迹气泡：五万张照片挤在一起时，限制坐标读取次数', t => {
  let reads = 0
  const nodes: ScreenNode<number>[] = Array.from({ length: 50_000 }, (_, i) => ({
    ...point(i % 10, 0, i),
    get x() {
      // 超限就停止，避免退回逐对比较时拖慢整套测试。
      if (++reads > 20 * nodes.length) assert.fail('密集区域重复读取坐标过多')
      return i % 10
    },
  }))
  const result = clusterByGrid(nodes, 50, project)
  assert.equal(result.length, 1)
  assert.equal(result[0].children.length, nodes.length)
  t.diagnostic(`读取 x 坐标 ${reads} 次`)
})
