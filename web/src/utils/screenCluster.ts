export interface ScreenNode<T> {
  x: number
  y: number
  lon: number
  lat: number
  children: T[]
  level: number
}

interface Cell {
  cx: number
  cy: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  points: number[]
}

const cellKey = (cx: number, cy: number) => `${cx},${cy}`

// 两格各自已经连通，只需找到一对距离足够近的点。
function connected<T>(a: Cell, b: Cell, nodes: ScreenNode<T>[], t2: number) {
  const gapX = Math.max(0, a.minX - b.maxX, b.minX - a.maxX)
  const gapY = Math.max(0, a.minY - b.maxY, b.minY - a.maxY)
  if (gapX * gapX + gapY * gapY >= t2) return false

  for (const i of a.points) {
    const { x, y } = nodes[i]
    const gx = Math.max(0, b.minX - x, x - b.maxX)
    const gy = Math.max(0, b.minY - y, y - b.maxY)
    if (gx * gx + gy * gy >= t2) continue
    for (const j of b.points) {
      const dx = x - nodes[j].x
      const dy = y - nodes[j].y
      if (dx * dx + dy * dy < t2) return true
    }
  }
  return false
}

// 合并后的中心重新投影到屏幕，再进入下一轮，直到没有可合并的点。
export function clusterByGrid<T>(
  input: ScreenNode<T>[],
  threshold: number,
  project: (lon: number, lat: number) => { x: number; y: number },
  maxRounds = 32,
): ScreenNode<T>[] {
  let nodes = input
  const t2 = threshold * threshold
  if (!(t2 > 0)) return input
  const size = Math.abs(threshold) * 0.7
  for (let round = 0; round < maxRounds; round++) {
    const n = nodes.length
    if (n <= 1) break

    // 格子对角线小于合并距离，同格内的点一定连通。
    const grid = new Map<string, number>()
    const cells: Cell[] = []
    const cellOf = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      const { x, y } = nodes[i]
      // 无效投影和任何点都不满足距离判断，各自保留为独立组。
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        cellOf[i] = -i - 1
        continue
      }
      const cx = Math.floor(x / size), cy = Math.floor(y / size)
      const key = cellKey(cx, cy)
      let id = grid.get(key)
      if (id === undefined) {
        id = cells.length
        grid.set(key, id)
        cells.push({ cx, cy, minX: x, maxX: x, minY: y, maxY: y, points: [] })
      }
      const cell = cells[id]
      cell.minX = Math.min(cell.minX, x)
      cell.maxX = Math.max(cell.maxX, x)
      cell.minY = Math.min(cell.minY, y)
      cell.maxY = Math.max(cell.maxY, y)
      cell.points.push(i)
      cellOf[i] = id
    }

    const parent = new Int32Array(cells.length)
    for (let i = 0; i < cells.length; i++) parent[i] = i
    const find = (x: number): number => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] }
      return x
    }

    // 相差三格时至少隔了两个格宽。只看一半方向，每对格子检查一次。
    let merged = cells.some(cell => cell.points.length > 1)
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i]
      for (let dx = 0; dx <= 2; dx++) {
        for (let dy = dx === 0 ? 1 : -2; dy <= 2; dy++) {
          const j = grid.get(cellKey(a.cx + dx, a.cy + dy))
          if (j === undefined) continue
          const ri = find(i), rj = find(j)
          if (ri !== rj && connected(a, cells[j], nodes, t2)) {
            parent[ri] = rj
            merged = true
          }
        }
      }
    }
    if (!merged) break

    // 按输入顺序分组，保持照片顺序和浮点数累加顺序。
    const groups = new Map<number, number[]>()
    for (let i = 0; i < n; i++) {
      const r = cellOf[i] < 0 ? cellOf[i] : find(cellOf[i])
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
