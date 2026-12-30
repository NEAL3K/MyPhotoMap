import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { GpxError, MAX_GPX_POINTS, matchTrack, parseGpx, trackNeighbors } from '../../web/src/utils/gpx'
import { trackGeometry } from '../../web/src/components/gallery/gpx/trackLayers'
import { zoneKey, hasReliableTime, keepReady, matchPhoto, reviewPhotos, trackPhotos } from '../../web/src/utils/gpxPhotos'
import { timeMayBeFromName } from '../src/services/captureTime'
import type { Photo } from '../../web/src/stores/photos'

/** GPX 读取、按时间匹配、按照片拍摄时刻估算位置。轨迹和坐标都是编的 */
const MIN = 60_000
const T0 = Date.UTC(2032, 2, 15, 1, 0, 0)
const iso = (s: number) => new Date(T0 + s * 1000).toISOString()
const pt = (s: number, lat = 10 + s / 1e5, lng = 20 + s / 1e5) => `<trkpt lat="${lat}" lon="${lng}"><ele>3</ele><time>${iso(s)}</time></trkpt>`
const seg = (...p: string[]) => `<trkseg>${p.join('')}</trkseg>`
const gpx = (...s: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1"><trk><name>a &amp; b</name>${s.join('')}</trk></gpx>`
const at = (xml: string, s: number, limit = 2) => matchTrack(parseGpx(xml), T0 + s * 1000, limit * MIN)
const why = (xml: string, s: number, limit?: number) => { const m = at(xml, s, limit); return m.ok ? 'ok' : m.why }
const code = (c: string) => (e: unknown) => e instanceof GpxError && e.code === c

describe('地图轨迹', () => {
  it('转弯两侧逐渐回到直线，稀疏段中间不弯曲，急折返保留原形', () => {
    const line = (end: string) => {
      const t = parseGpx(gpx(seg(pt(0, 10, 20), pt(45, 10.001, 20.001), end)))
      const [dots, lines] = trackGeometry(t, 2 * MIN).features.map(f => f.geometry)
      assert.ok(dots.type === 'MultiPoint' && lines.type === 'MultiLineString')
      return { dots: dots.coordinates, points: lines.coordinates[0] }
    }
    const { points, dots } = line(pt(110, 10.002, 20))
    const corner = points.findIndex(p => p[0] === dots[1][0] && p[1] === dots[1][1])
    assert.ok(corner > 1 && corner < points.length - 2)
    const x = (p: number[]) => (p[0] - dots[1][0]) * 111320 * Math.cos(dots[1][1] * Math.PI / 180)
    const y = (p: number[]) => (p[1] - dots[1][1]) * 111320
    for (const [edge, samples] of [[dots[0], points.slice(1, corner)], [dots[2], points.slice(corner + 1, -1)]] as const) {
      const length = Math.hypot(x(edge), y(edge))
      const offsets = samples.map(p => Math.abs(x(edge) * y(p) - y(edge) * x(p)) / length)
      assert.ok(samples.every(p => Math.hypot(x(p), y(p)) <= 30.01))
      assert.ok(Math.max(...offsets) > 2 && Math.max(...offsets) <= 4.01)
      assert.ok(Math.min(...offsets) < 0.01)
    }
    const reverse = line(pt(110, 10.00108, 20))
    assert.deepEqual(reverse.points, reverse.dots)
  })
  it('转弯只改变线形，逐点通过原坐标，不越出相邻点范围，不跨断段，也不改变估算', () => {
    const track = parseGpx(gpx(
      seg(pt(0, 10, 20), pt(30, 10.001, 20.0002), pt(60, 10.0011, 20.001), pt(90, 10.0008, 20.002)),
      seg(pt(91), pt(100), pt(300), pt(330)),
    ))
    const raw = Array.from(track.order, i => [track.lng[i], track.lat[i]])
    const match = () => matchTrack(track, T0 + 45_000, 2 * MIN)
    const before = match()
    const [points, line] = trackGeometry(track, 2 * MIN).features.map(f => f.geometry)
    assert.ok(points.type === 'MultiPoint' && line.type === 'MultiLineString')
    assert.deepEqual(points.coordinates, raw)
    assert.deepEqual(line.coordinates.slice(1), [raw.slice(4, 6), raw.slice(6)])
    const turn = line.coordinates[0]
    assert.ok(turn.length > 4)
    let j = 0
    for (const p of turn) {
      if (p[0] === raw[j][0] && p[1] === raw[j][1]) { j++; continue }
      assert.ok(j > 0 && j < 4)
      for (const k of [0, 1]) {
        const a = raw[j - 1][k], b = raw[j][k]
        assert.ok(p[k] >= Math.min(a, b) && p[k] <= Math.max(a, b))
      }
    }
    assert.equal(j, 4)
    assert.deepEqual(match(), before)
    assert.deepEqual(match(), { ok: true, lat: 10.00105, lng: 20.0006, before: 15_000, after: 15_000 })
    assert.deepEqual(trackNeighbors(track, T0 + 45_000), { before: 1, after: 2, exact: false })
  })
  it('长轨迹限制显示顶点总量，实测点仍全部保留', () => {
    const n = 20_000
    const t = parseGpx(gpx(seg(Array.from({ length: n }, (_, i) => pt(i, 10 + Math.sin(i) / 10000)).join(''))))
    const [points, lines] = trackGeometry(t, 2 * MIN).features.map(f => f.geometry)
    assert.ok(points.type === 'MultiPoint' && lines.type === 'MultiLineString')
    assert.equal(points.coordinates.length, n)
    assert.equal(lines.coordinates.length, 1)
    assert.ok(lines.coordinates[0].length > n && lines.coordinates[0].length <= n + MAX_GPX_POINTS)
  })
  it('分段、超时和异常速度处不连线，单点保留，图层没有时间和照片资料', () => {
    const track = parseGpx(gpx(seg(pt(0), pt(30), pt(200), pt(210)), seg(pt(220), pt(221, 40))))
    const data = trackGeometry(track, 2 * MIN)
    const [ends, lines] = data.features
    assert.ok(ends.geometry.type === 'MultiPoint' && lines.geometry.type === 'MultiLineString')
    const points = [...track.order].map(i => [track.lng[i], track.lat[i]])
    assert.deepEqual(ends.geometry.coordinates, points)
    assert.deepEqual(lines.geometry.coordinates, [points.slice(0, 2), points.slice(2, 4)])
    assert.ok(data.features.every(f => Object.keys(f.properties ?? {}).length === 0))
    const longer = trackGeometry(track, 5 * MIN).features[1].geometry
    assert.ok(longer.type === 'MultiLineString')
    assert.deepEqual(longer.coordinates, [points.slice(0, 4)])
  })
  it('只有孤立记录点时不添加空折线', () => {
    const track = parseGpx(gpx(seg(pt(60)), seg(pt(0))))
    const data = trackGeometry(track, 2 * MIN)
    assert.deepEqual(data.features.map(f => f.geometry.type), ['MultiPoint'])
  })
})

describe('读取 GPX', () => {
  it('注释、CDATA、扩展数据、命名空间前缀、带偏移的时间都能读；扩展里的同名标签不当成轨迹点', () => {
    const xml = `\uFEFF<!-- <trkpt> --><x:gpx xmlns:x="u"><x:trk><x:trkseg><x:trkpt lon='20' lat='10'><x:extensions><x:time>1999-01-01T00:00:00Z</x:time><x:trkpt lat="1" lon="1"/></x:extensions><x:time><![CDATA[2032-03-15T09:00:00.5+08:00]]></x:time></x:trkpt></x:trkseg></x:trk></x:gpx>`
    const t = parseGpx(xml)
    assert.deepEqual([...t.t], [T0 + 500])
    assert.deepEqual([t.lat[0], t.lng[0]], [10, 20])
  })
  it('损坏或不支持的文件各有原因', () => {
    for (const bad of ['', 'x', '<html/>x', '<gpx><trk></gpx>', gpx(seg(pt(0))).slice(0, -3), gpx(seg(pt(0))) + '<gpx/>', '<!DOCTYPE gpx [<!ENTITY a "b">]>' + gpx(seg(pt(0))), '<gpx>' + '<a>'.repeat(200) + '</a>'.repeat(200) + '</gpx>'])
      assert.throws(() => parseGpx(bad), code('format'), bad.slice(0, 40))
    assert.throws(() => parseGpx('<gpx/>'), code('track'))
    assert.throws(() => parseGpx(gpx(seg('<trkpt lat="1" lon="1"/>'))), code('time'))
    assert.throws(() => parseGpx(gpx(seg('<trkpt lat="1" lon="1"><time>2032-03-15T01:00:00</time></trkpt>'))), code('zone'))
    assert.throws(() => parseGpx(gpx(seg('<trkpt lat="1" lon="1"/>'.repeat(MAX_GPX_POINTS + 1)))), code('points'))
  })
  it('上限大小的轨迹和刁难写法都能很快结束', () => {
    const start = performance.now()
    const t = parseGpx(gpx(seg(Array.from({ length: MAX_GPX_POINTS }, (_, i) => pt(i, 10 + (i % 900) / 1e5, 20)).join(''))))
    assert.equal(t.t.length, MAX_GPX_POINTS)
    for (const evil of ['<gpx' + ' '.repeat(4e6), '<gpx ' + 'a'.repeat(4e6), '<gpx ' + 'a="1" '.repeat(1e6), '<gpx>' + '<'.repeat(4e6), '<gpx a="' + 'x'.repeat(4e6)])
      assert.throws(() => parseGpx(evil))
    assert.ok(performance.now() - start < 15_000)
  })
})

describe('按时间匹配', () => {
  const line = gpx(seg(pt(0), pt(60), pt(120), pt(420)))
  it('时间轴按真实时刻找严格相邻记录，缺一侧留空，断点可查但不可估算', () => {
    const t = parseGpx(gpx(seg(pt(420)), seg(pt(0), pt(60), pt(60), pt(120))))
    const around = (s: number) => trackNeighbors(t, T0 + s * 1000)
    assert.deepEqual(around(-1), { before: null, after: 1, exact: false })
    assert.deepEqual(around(60), { before: 1, after: 4, exact: true })
    assert.deepEqual(around(60.1), { before: 3, after: 4, exact: false })
    assert.deepEqual(around(180), { before: 4, after: 0, exact: false })
    assert.deepEqual(around(421), { before: 0, after: null, exact: false })
    assert.deepEqual(matchTrack(t, T0 + 180_000, 2 * MIN), { ok: false, why: 'break' })
    assert.equal(why(line, 180), 'gap')
  })
  it('正好落在记录点上用记录点，之间按时间比例估算，并给出前后相隔', () => {
    assert.deepEqual(at(line, 60), { ok: true, lat: 10.0006, lng: 20.0006, before: 0, after: 0 })
    assert.deepEqual(at(line, 75), { ok: true, lat: 10.00075, lng: 20.00075, before: 15_000, after: 45_000 })
  })
  it('默认 2 分钟，放宽到 5 分钟才能跨过更长的间隔；轨迹时间之外不填', () => {
    assert.equal(why(line, 200), 'gap')
    assert.equal(why(line, 200, 5), 'ok')
    assert.equal(why(line, -1), 'outside')
    assert.equal(why(line, 421), 'outside')
  })
  it('不同轨迹段之间、缺时间、没写时区、坐标无效、占位坐标的点两侧都不连', () => {
    assert.equal(why(gpx(seg(pt(0)), seg(pt(60))), 30), 'break')
    for (const bad of ['<trkpt lat="10" lon="20"/>', '<trkpt lat="10" lon="20"><time>2032-03-15T01:00:30</time></trkpt>', '<trkpt lat="10" lon="20"><time>2032-02-30T01:00:30Z</time></trkpt>', pt(30, 91), pt(30, 10, 181), pt(30, 0, 0)])
      assert.equal(why(gpx(seg(pt(0), bad, pt(60))), 20), 'break', bad)
  })
  it('时间倒退、几段重叠、同一时刻两处位置都算冲突，冲突之外照常匹配', () => {
    const back = gpx(seg(pt(0), pt(60), pt(30), pt(90), pt(120)))
    assert.deepEqual([10, 30, 45, 60, 75, 100].map((s) => why(back, s)), ['conflict', 'conflict', 'conflict', 'conflict', 'conflict', 'ok'])
    const overlap = gpx(seg(pt(0), pt(60), pt(120)), seg(pt(90, 11), pt(150, 11), pt(200, 11)))
    assert.deepEqual([30, 90, 100, 120, 170].map((s) => why(overlap, s)), ['ok', 'conflict', 'conflict', 'conflict', 'ok'])
    const twice = gpx(seg(pt(0), pt(60), pt(60, 10.01), pt(100)))
    assert.equal(why(twice, 60), 'conflict')
    assert.equal(why(gpx(seg(pt(0), pt(60)), seg(pt(60), pt(100))), 60), 'ok') // 前一段的终点就是后一段的起点
  })
  it('平均速度超过每秒 60 米时不估算，跳点本身也不用；跨 180° 经线不估算，记录点仍可用', () => {
    const jump = gpx(seg(pt(0), pt(60), pt(120, 10.5), pt(180), pt(240)))
    assert.deepEqual([30, 60, 90, 120, 210].map((s) => why(jump, s)), ['ok', 'speed', 'speed', 'speed', 'ok'])
    const date = gpx(seg(pt(0, 10, 179.9995), pt(60, 10, -179.9995)))
    assert.equal(why(date, 30), 'meridian')
    assert.equal(why(date, 0), 'ok')
  })
})

describe('按照片拍摄时刻估算位置', () => {
  const photo = (p: Partial<Photo> = {}): Photo => ({ id: 'a', dateTaken: '2032-03-15T09:01:00.000', tzOffset: '+08:00', cameraName: 'X M', ...p }) as Photo
  const track = parseGpx(gpx(seg(pt(0), pt(60), pt(120))))
  const reason = (p: Photo, zone?: string) => { const m = matchPhoto(p, track, zone, 2 * MIN); return m === null || m.ok ? 'ok' : m.why }

  it('按轨迹首尾日期各留一天，文件日期可列出但不能填；更远的日期不进列表', () => {
    const rows = [13, 14, 15, 16, 17, 18].map(day => photo({ id: String(day), dateTaken: `2032-03-${day}T09:00:00.000` }))
    const file = photo({ id: 'file', timeFromFile: 1 })
    const items = [...rows, file, photo({ dateTaken: undefined })]
    assert.deepEqual(trackPhotos(items, track).map(p => p.id), ['14', '15', '16', 'file'])
    const reversed = parseGpx(gpx(seg(pt(86400)), seg(pt(0))))
    assert.deepEqual(trackPhotos(items, reversed).map(p => p.id), ['14', '15', '16', '17', 'file'])
    assert.equal(reason(file), 'time')
    assert.equal(reason(rows[1]), 'outside')
  })
  it('可填的按拍摄时刻排列，其余缺位置的在已有地点之前，同一时刻保持原顺序', () => {
    const rows = [photo({ id: 'placed', locationName: '湖边' }), photo({ id: 'zone', tzOffset: null }), photo({ id: 'b' }), photo({ id: 'a' }),
      photo({ id: 'early', dateTaken: '2032-03-15T09:00:30.000' })]
    const review = (zone?: string) => reviewPhotos(rows, new Map(rows.map(p => [p.id, matchPhoto(p, track, p.id === 'zone' ? zone : undefined, 2 * MIN)])))
    assert.deepEqual(review().ordered.map(p => p.id), ['early', 'b', 'a', 'zone', 'placed'])
    const withZone = review('+08:00')
    assert.deepEqual(withZone.ready.map(row => row.p.id), ['early', 'zone', 'b', 'a'])
    assert.deepEqual(withZone.ordered.map(p => p.id), ['early', 'zone', 'b', 'a', 'placed'])
  })
  it('补时区不扩大勾选，失效后再恢复也要重新选', () => {
    const photos = [...'abcd'].map(id => photo({ id })).concat(photo({ id: 'e', tzOffset: null }), photo({ id: 'f', locationName: '湖边' }))
    const ready = (zone?: string) => new Set(photos.filter(p => reason(p, zone) === 'ok').map(p => p.id))
    const first = ready(), more = ready('+08:00')
    assert.equal(first.size, 4)
    assert.equal(more.size, 5)
    assert.equal(keepReady(new Set(), first).size, 0)
    const three = new Set(['a', 'b', 'c'])
    assert.deepEqual(keepReady(three, more), three)
    assert.deepEqual(keepReady(keepReady(more, first), more), first)
  })
  it('放宽记录间隔不追加勾选，收紧后恢复也不勾回', () => {
    const tr = parseGpx(gpx(seg(pt(0), pt(60), pt(420))))
    const rows = [photo(), photo({ id: 'gap', dateTaken: '2032-03-15T09:04:00.000' })]
    const ready = (limit: number) => new Set(rows.filter(p => matchPhoto(p, tr, undefined, limit * MIN)?.ok).map(p => p.id))
    const short = ready(2), long = ready(10)
    assert.deepEqual(short, new Set(['a']))
    assert.deepEqual(long, new Set(['a', 'gap']))
    assert.deepEqual(keepReady(short, long), short)
    assert.deepEqual(keepReady(keepReady(long, short), long), short)
  })
  it('照片自己的时区优先，没有才用给相机选的，没选不猜', () => {
    const m = matchPhoto(photo(), track, '+01:00', 2 * MIN)
    assert.ok(m?.ok && m.at === T0 + 60_000)
    assert.equal(reason(photo({ tzOffset: null })), 'zone')
    assert.equal(reason(photo({ tzOffset: null }), '+08:00'), 'ok')
  })
  it('已有坐标、只写了地名、时间不可靠的照片都不匹配', () => {
    assert.equal(reason(photo({ geoLat: 1, geoLng: 2 })), 'placed')
    assert.equal(reason(photo({ locationName: '湖边' })), 'placed')
    for (const p of [{ dateTaken: undefined }, { timeFromFile: 1 }, { timePending: 1 }, { tzOffset: null, cameraName: null }, { tzOffset: null, timeMayBeFromName: true }]) assert.equal(reason(photo(p), '+08:00'), 'time')
    assert.equal(hasReliableTime(photo({ tzOffset: null })), true)
  })
  it('只按原拍摄时刻在相邻记录间插值，超出范围不向最近的记录靠拢', () => {
    const p = photo({ dateTaken: '2032-03-15T09:00:15.000' })
    const result = matchPhoto(p, track, undefined, 2 * MIN)
    assert.ok(result?.ok)
    assert.equal(result.at, T0 + 15_000)
    assert.equal(result.before, 15_000)
    assert.equal(result.after, 45_000)
    assert.ok(Math.abs(result.lat - 10.00015) < 1e-9)
    assert.ok(Math.abs(result.lng - 20.00015) < 1e-9)
    assert.equal(p.dateTaken, '2032-03-15T09:00:15.000')
    assert.equal(reason(photo({ dateTaken: '2032-03-15T09:02:01.000' })), 'outside')
  })
  it('没有时区、时间又和文件名相同的，标为可能来自文件名', () => {
    const name = { dateTaken: '2024-03-15T09:01:00.000', tzOffset: null, storageKey: '/lib/IMG_20240315_090100.jpg' }
    assert.equal(timeMayBeFromName(name), true)
    assert.equal(timeMayBeFromName({ ...name, dateTaken: '2024-03-15T00:00:00.000', storageKey: '/lib/2024-03-15.jpg' }), true)
    for (const p of [{ tzOffset: '+08:00' }, { dateTaken: '2024-03-15T09:01:00.120' }, { storageKey: '/20240315_090100/DSC1.jpg' }, { dateTaken: null }]) assert.equal(timeMayBeFromName({ ...name, ...p }), false)
  })
  it('补充时区只在同一机身共用，只有型号时分开', () => {
    const key = (id: string, p: Partial<Photo>) => zoneKey(photo({ id, ...p }))
    assert.equal(key('a', { bodySerial: '1' }), key('b', { bodySerial: '1' }))
    assert.notEqual(key('a', {}), key('b', {}))
    assert.notEqual(key('a', { bodySerial: '1' }), key('b', { bodySerial: '2' }))
    assert.notEqual(key('a', { cameraName: null }), key('b', { cameraName: null }))
  })
})
