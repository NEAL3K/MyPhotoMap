import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { linkProblem, type GpxTrack } from '../../../utils/gpx'

// 只把经纬度交给本地 Mapbox 图层。按实际时间检查相邻点，和照片匹配使用同一条断段规则。
export function trackGeometry(track: GpxTrack, limitMs: number): GeoJSON.FeatureCollection {
  const { lat, lng, order } = track
  const lines: number[][][] = []
  const ends: number[][] = []
  let run: number[][] = []
  function finish() {
    if (!run.length) return
    ends.push(run[0])
    if (run.length > 1) {
      lines.push(run)
      ends.push(run[run.length - 1])
    }
    run = []
  }
  for (let i = 0; i < order.length; i++) {
    const k = order[i]
    if (i && linkProblem(track, order[i - 1], k, limitMs)) finish()
    run.push([lng[k], lat[k]])
  }
  finish()
  const features: GeoJSON.Feature[] = [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: ends } }]
  if (lines.length) features.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } })
  return { type: 'FeatureCollection', features }
}

const source = 'pm-gpx'
export function showTrack(map: MapboxMap, data: GeoJSON.FeatureCollection) {
  const existing = map.getSource<GeoJSONSource>(source)
  if (existing) return existing.setData(data)
  map.addSource(source, { type: 'geojson', data })
  for (const [id, color, width] of [['pm-gpx-edge', '#ffffff', 6], ['pm-gpx-route', '#00857b', 3.5]] as const) {
    map.addLayer({
      id, source, type: 'line', filter: ['==', '$type', 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width, 'line-emissive-strength': 1 },
    })
  }
  map.addLayer({
    id: 'pm-gpx-ends', source, type: 'circle', filter: ['==', '$type', 'Point'],
    paint: { 'circle-color': '#00857b', 'circle-radius': 3, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5, 'circle-emissive-strength': 1 },
  })
}

export function hideTrack(map: MapboxMap) {
  for (const id of ['pm-gpx-ends', 'pm-gpx-route', 'pm-gpx-edge']) if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource(source)) map.removeSource(source)
}
