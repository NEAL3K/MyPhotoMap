import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSpots, type NightLight } from '../../web/src/utils/nightLights'
import { takenMs } from '../../web/src/utils/localDay'
import { distanceMeters } from '../../web/src/utils/photoPoint'
import type { PhotoMarker } from '../../web/src/utils/clustering'
import { indexPositions } from '../../web/src/utils/mapPositions'

// 旧版逐格查找和排序，作为光点内容、位置和顺序的对照。
const DEG = Math.PI / 180
const EARTH_KM = 6371

function distanceKm(a: [number, number], b: [number, number]): number {
  return distanceMeters({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) / 1000
}

function originalSpots(markers: PhotoMarker[]): NightLight[] {
  const size = 0.005 // 公里
  const bins = new Map<string, NightLight[]>()
  const spots: NightLight[] = []
  for (const p of [...markers].sort((a, b) => a.id.localeCompare(b.id))) {
    const lat = p.latitude * DEG, lon = p.longitude * DEG
    const r = EARTH_KM / size
    const [x, y, z] = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
      .map(v => Math.floor(v * r))
    const lngLat: [number, number] = [p.longitude, p.latitude]
    let nearest: NightLight | undefined
    let best = size
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++)
        for (let k = z - 1; k <= z + 1; k++) {
          for (const spot of bins.get([i, j, k].join()) ?? []) {
            const d = distanceKm(spot.lngLat, lngLat)
            if (d <= best) { best = d; nearest = spot }
          }
        }
    if (!nearest) {
      nearest = { lngLat, photos: [], count: 0, name: '' }
      const key = [x, y, z].join()
      if (!bins.has(key)) bins.set(key, [])
      bins.get(key)!.push(nearest)
      spots.push(nearest)
    }
    nearest.photos.push(p)
    nearest.count++
  }
  for (const spot of spots) {
    spot.photos.sort((a, b) => (takenMs(a) ?? Infinity) - (takenMs(b) ?? Infinity))
    spot.name = spot.photos.find(p => p.locationName?.trim())?.locationName?.trim() || ''
  }
  return spots
}

test('光点与旧版一致，包括重复位置、日期变更线、两极和等距的中心', () => {
  let seed = 631
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  function compare(coords: number[][]) {
    const photos = coords.map(([longitude, latitude], i) => ({
      longitude, latitude, id: String(i), locationName: i % 4 ? ' 地点' + i : '',
      dateTaken: i % 5 ? '2020-01-0' + (i % 7 + 1) + 'T12:00:00' : undefined,
      tzOffset: i % 3 ? '+03:00' : '-02:00',
    }))
    assert.deepEqual(buildSpots(photos), originalSpots(photos))
  }
  // 第二个位置先归到左侧，右侧更近的中心出现后，同坐标照片必须重新选中心。
  compare([[0, 0], [0.00004, 0], [0.00006, 0], [0.00004, 0]])
  compare([[-0.00004, 0], [0.00004, 0], [0, 0]])
  compare(Array.from({ length: 500 }, () => [1, 2]))
  for (const sign of [-1, 1]) {
    compare(Array.from({ length: 300 }, () => [random() * 360 - 180, sign * (90 - random() * 0.0002)]))
  }
  compare(Array.from({ length: 300 }, (_, i) => [(i % 2 ? 1 : -1) * (180 - random() * 0.0001), 0]))
  for (let i = 0; i < 80; i++) {
    const x = random() * 358 - 179, y = random() * 178 - 89
    compare(Array.from({ length: 150 }, () => [x + random() * 0.0005, y + random() * 0.0005]))
  }
})

test('镜头每次停下，同一位置只判断和投影一次，保留交错的照片顺序', () => {
  const photos = [1, 2, 1, 180, 180, 30, 30, 2].map((longitude, i) =>
    ({ longitude, latitude: 0, id: String(i) }))
  const projectPositions = indexPositions(photos)
  let checks = 0, projections = 0
  const nodes = projectPositions(x => { checks++; return x < 0 }, (x, y) => {
    projections++
    return { x, y }
  }, 1, 1, 1)
  assert.equal(checks, 4)
  assert.equal(projections, 3)
  assert.deepEqual(nodes, [0, 1, 2, 7].map(i => ({
    x: photos[i].longitude, y: 0, lon: photos[i].longitude, lat: 0, children: [photos[i]], level: 0,
  })))
  const moved = projectPositions(null, (x, y) => ({ x: x - 180, y }), 1, 1, 1)
  assert.deepEqual(moved.map(n => n.children[0].id), ['3', '4'])
})
