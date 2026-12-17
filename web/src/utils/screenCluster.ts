// 屏幕像素空间的层级聚合：网格分桶（格宽 = 聚合距离），每个点只和周围 3×3 格里的点比距离，
// 每轮 O(N)。合并后的新中心重新投影到屏幕，再进入下一轮，直到没有可合并的点。

export interface ScreenNode<T> {
  x: number
  y: number
  lon: number
  lat: number
  children: T[]
  level: number
}

// 格坐标编成一个数字键；屏幕坐标加上缓冲后远小于这个范围
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

export function clusterByGrid<T>(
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
