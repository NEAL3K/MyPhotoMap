import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { linkProblem, MAX_GPX_POINTS, type GpxTrack } from '../../../utils/gpx'

// 分轴限幅的三次 Hermite 曲线。转向时该轴切线归零，其余不超过两侧较短的跨度，
// 因而每一小段都在两端点的矩形内。再把控制柄限制在约 2.6 米，避免长直线附近弯得太远。
function tangent(a: number[], b: number[], c: number[]) {
  const slope = (i: number) => {
    const left = b[i] - a[i], right = c[i] - b[i]
    return left * right > 0 ? Math.sign(left) * Math.min(Math.abs(left), Math.abs(right)) : 0
  }
  const x = slope(0), y = slope(1)
  const scale = Math.max(1, Math.hypot(x * Math.cos(b[1] * Math.PI / 180), y) * 111320 / 7.8)
  return [x / scale, y / scale]
}

// 只给地图添加折线顶点。保留每个原点，直线不细分，整条轨迹新增顶点不超过读取上限。
function roundTurns(run: number[][], steps: number) {
  if (run.length < 3) return run
  const out = [run[0]]
  const zero = [0, 0]
  let start = zero
  for (let i = 1; i < run.length; i++) {
    const a = run[i - 1], b = run[i]
    const end = i + 1 < run.length ? tangent(a, b, run[i + 1]) : zero
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const bends = (v: number[]) => Math.abs(dx * v[1] - dy * v[0]) > 1e-16
    if (bends(start) || bends(end)) {
      for (let j = 1; j < steps; j++) {
        const u = j / steps, w = 1 - u
        out.push(a.map((x, k) => x + (b[k] - x) * u * u * (3 - 2 * u) + u * w * (w * start[k] - u * end[k])))
      }
    }
    out.push(b)
    start = end
  }
  return out
}

// 只把经纬度交给本地 Mapbox 图层。按实际时间检查相邻点，和照片匹配使用同一条断段规则。
export function trackGeometry(track: GpxTrack, limitMs: number): GeoJSON.FeatureCollection {
  const { lat, lng, order } = track
  const lines: number[][][] = []
  const points: number[][] = []
  const steps = Math.min(12, 1 + Math.floor(MAX_GPX_POINTS / order.length))
  let run: number[][] = []
  function finish() {
    if (run.length > 1) lines.push(roundTurns(run, steps))
    run = []
  }
  for (let i = 0; i < order.length; i++) {
    const k = order[i]
    if (i && linkProblem(track, order[i - 1], k, limitMs)) finish()
    const point = [lng[k], lat[k]]
    points.push(point)
    run.push(point)
  }
  finish()
  const features: GeoJSON.Feature[] = [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: points } }]
  if (lines.length) features.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } })
  return { type: 'FeatureCollection', features }
}

const source = 'pm-gpx'
export function showTrack(map: MapboxMap, data: GeoJSON.FeatureCollection) {
  const existing = map.getSource<GeoJSONSource>(source)
  if (existing) return existing.setData(data)
  map.addSource(source, { type: 'geojson', data, tolerance: 0 })
  for (const [id, color, width] of [['pm-gpx-edge', '#ffffff', 6], ['pm-gpx-route', '#00857b', 3.5]] as const) {
    map.addLayer({
      id, source, type: 'line', filter: ['==', '$type', 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width, 'line-emissive-strength': 1 },
    })
  }
  map.addLayer({
    id: 'pm-gpx-ends', source, type: 'circle', filter: ['==', '$type', 'Point'],
    paint: {
      'circle-color': '#00857b', 'circle-stroke-color': '#fff', 'circle-emissive-strength': 1,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 1, 15, 2.7, 17, 4],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 16, 1.3],
    },
  })
}

export function hideTrack(map: MapboxMap) {
  for (const id of ['pm-gpx-ends', 'pm-gpx-route', 'pm-gpx-edge']) if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource(source)) map.removeSource(source)
}
