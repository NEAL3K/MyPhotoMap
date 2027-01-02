import type { PhotoMarker } from './clustering'
import type { ScreenNode } from './screenCluster'

const DEG = Math.PI / 180
export const toEcef = (lngDeg: number, latDeg: number): [number, number, number] => {
  const lat = latDeg * DEG, lng = lngDeg * DEG
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)]
}

// 照片列表变化时才重建坐标索引。每次镜头停下重新判断可见性，不跨视角复用投影。
export function indexPositions(photos: PhotoMarker[]) {
  const ids = new Map<string, number>()
  const positions: { lon: number; lat: number; unit: [number, number, number] }[] = []
  const entries = photos.map(p => {
    const lon = p.longitude, lat = p.latitude
    const key = `${lon},${lat}`
    let id = ids.get(key)
    if (id === undefined) {
      id = positions.length
      positions.push({ lon, lat, unit: toEcef(lon, lat) })
      ids.set(key, id)
    }
    return id
  })

  return (
    behind: ((x: number, y: number, z: number) => boolean) | null,
    project: (lon: number, lat: number) => { x: number; y: number },
    width: number, height: number, buffer: number,
  ) => {
    const visible: { x: number; y: number }[] = []
    for (let i = 0; i < positions.length; i++) {
      const position = positions[i]
      if (behind?.(...position.unit)) continue
      const p = project(position.lon, position.lat)
      if (p.x < -buffer || p.y < -buffer || p.x > width + buffer || p.y > height + buffer) continue
      visible[i] = p
    }
    // 仍按照片顺序生成节点，保留每张照片在聚合中心计算中的权重。
    const nodes: ScreenNode<PhotoMarker>[] = []
    for (let i = 0; i < photos.length; i++) {
      const p = visible[entries[i]]
      if (!p) continue
      const pm = photos[i]
      nodes.push({ x: p.x, y: p.y, lon: pm.longitude, lat: pm.latitude, children: [pm], level: 0 })
    }
    return nodes
  }
}
