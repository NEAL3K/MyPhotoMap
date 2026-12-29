import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { linkProblem, MAX_GPX_POINTS, type GpxTrack } from '../../../utils/gpx'

// 只在记录点两侧各不到半段的范围内圆转，远处仍沿原来的直线。
const REACH = 30 // 米
const METERS_PER_DEGREE = 111320
function reach(a: number[], b: number[]) {
  const length = METERS_PER_DEGREE * Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360), b[1] - a[1])
  return Math.min(0.48, REACH / length)
}

// 进出记录点共用切线，变向的轴归零。超过直角逐步减弱，转向 120 度及以上保留折返。
function tangent(a: number[], b: number[], c: number[], incoming: number, outgoing: number) {
  const scale = Math.cos(b[1] * Math.PI / 180)
  const x1 = (b[0] - a[0]) * scale, y1 = b[1] - a[1]
  const x2 = (c[0] - b[0]) * scale, y2 = c[1] - b[1]
  const lengths = Math.hypot(x1, y1) * Math.hypot(x2, y2)
  if (!lengths) return [0, 0]
  const cosine = (x1 * x2 + y1 * y2) / lengths
  const slope = (i: number) => {
    const left = b[i] - a[i], right = c[i] - b[i]
    return left * right > 0 ? Math.sign(left) * 2 * Math.min(incoming * Math.abs(left), outgoing * Math.abs(right)) : 0
  }
  const x = slope(0), y = slope(1)
  // 每轴不超过相邻较短跨度，且切线长度至多 27 米。偏离直线最多 27 × 4/27 = 4 米。
  const factor = Math.max(0, Math.min(1, 1 + 2 * cosine)) * Math.min(1, 27 / (METERS_PER_DEGREE * Math.hypot(x * scale, y)))
  return [x * factor, y * factor]
}

// 从原始点向直线平滑过渡。u(1-u)² 是三次 Hermite 插值的起点切线权重。
// 每轴上切线最多是这段位移的两倍，四个贝塞尔控制点依次落在两端点之间。
function arc(a: number[], b: number[], direction: number[], span: number, steps: number, reverse: boolean, out: number[][]) {
  // 远距离段还需要一个点接回直线。预算不够时保留原线，避免把局部弧度拉长到远端。
  if (!steps || (steps === 1 && span < 0.48)) return
  const dx = (b[0] - a[0]) * span, dy = (b[1] - a[1]) * span
  if (Math.abs(dx * direction[1] - dy * direction[0]) < 1e-16) return
  const sign = reverse ? -1 : 1
  for (let j = 1; j <= steps; j++) {
    const u = steps === 1 ? 1 / 3 : (reverse ? steps + 1 - j : j) / steps
    const weight = u * (1 - u) ** 2
    out.push([a[0] + dx * u + (sign * direction[0] - dx) * weight, a[1] + dy * u + (sign * direction[1] - dy) * weight])
  }
}

// 新增点只用于画线。短线两端最多各取 12 个样点，整条轨迹新增顶点不超过读取上限。
function roundTurns(run: number[][], budget: number) {
  if (run.length < 3) return run
  const out = [run[0]]
  const zero = [0, 0]
  let start = zero
  let span = reach(run[0], run[1])
  for (let i = 1; i < run.length; i++) {
    const a = run[i - 1], b = run[i]
    const next = i + 1 < run.length ? reach(b, run[i + 1]) : 0
    const end = next ? tangent(a, b, run[i + 1], span, next) : zero
    // 极长轨迹每段只多一个顶点时，隔一个弯处理一次，避免只修饰每个弯的一侧。
    const steps = budget === 1 ? (i - 1) % 2 : Math.floor(budget / 2)
    arc(a, b, start, span, steps, false, out)
    arc(b, a, end, span, budget - steps, true, out)
    out.push(b)
    start = end
    span = next
  }
  return out
}

// 只把经纬度交给本地 Mapbox 图层。按实际时间检查相邻点，和照片匹配使用同一条断段规则。
export function trackGeometry(track: GpxTrack, limitMs: number): GeoJSON.FeatureCollection {
  const { lat, lng, order } = track
  const lines: number[][][] = []
  const points: number[][] = []
  const budget = Math.min(24, Math.floor(MAX_GPX_POINTS / order.length))
  let run: number[][] = []
  function finish() {
    if (run.length > 1) lines.push(roundTurns(run, budget))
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
