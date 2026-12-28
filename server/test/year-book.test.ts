import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { yearBook } = await import('../src/services/yearBook')
const { sunsetMinute } = await import('../src/utils/sunset')
const { photosRouter } = await import('../src/routes/photos')

prepareDB()
const db = getDB()

type Input = {
  id: string; at: string; final?: boolean; camera?: string; lens?: string; mm?: number; burst?: [string, number]; bracket?: string
  place?: string; city?: string; lat?: number; lng?: number; tz?: string; inferred?: boolean; fileTime?: boolean; big?: boolean
}
function add(p: Input) {
  const exif = JSON.stringify({ Make: p.camera ? 'Test' : undefined, Model: p.camera, LensModel: p.lens, FocalLength: p.mm })
  db.prepare(
    `INSERT INTO photos (id, dateTaken, tzOffset, tzInferred, timeFromFile, isEdited, exif, width, height, mimeType, seqGroupId, seqKind, seqIndex, country, city, locationName, latitude, longitude)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image/jpeg', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(p.id, `${p.at}.000`, p.tz ?? null, p.inferred ? 1 : 0, p.fileTime ? 1 : 0, p.final ? 1 : 0, exif, p.big ? 6000 : 3000, p.big ? 4000 : 2000,
    p.burst?.[0] ?? p.bracket ?? null, p.burst ? 'burst' : p.bracket ? 'exposure-bracket' : null, p.burst?.[1] ?? null,
    p.city ? '测试国' : null, p.city ?? null, p.place ?? null, p.lat ?? null, p.lng ?? null)
}

describe('年度画册的统计', () => {
  beforeEach(() => db.exec('DELETE FROM photos; DELETE FROM trash'))
  after(() => home.cleanup())

  it('按拍摄日归年，张数、成片、天数和十二个月都齐全，空缺月份为 0', () => {
    add({ id: 'before', at: '2023-12-31T23:59:59', tz: '-08:00' })
    add({ id: 'a', at: '2024-01-01T00:00:00', tz: '+14:00' })
    add({ id: 'b', at: '2024-08-02T10:00:00', final: true })
    add({ id: 'c', at: '2024-08-02T11:00:00' })
    add({ id: 'after', at: '2025-01-01T00:00:00' })
    const b = yearBook('2024')
    assert.deepEqual([b.photos, b.finals, b.days, b.firstDay, b.lastDay], [3, 1, 2, '2024-01-01', '2024-08-02'])
    assert.deepEqual(b.months.map((m) => m.photos), [1, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0])
    assert.deepEqual(b.gap, { from: '2024-01-01', to: '2024-08-02', days: 213 })
    assert.equal(b.cover, 'b') // 成片优先
    assert.deepEqual(b.all, ['a', 'b', 'c'])
    assert.throws(() => yearBook('2020'), { status: 404 })
    assert.throws(() => yearBook('abc'), { status: 400 })
  })

  it('连拍只算一张时最多的一天可能换掉；包围曝光不合并；并列的几天都给', () => {
    for (let i = 1; i <= 5; i++) add({ id: `s${i}`, at: `2024-05-01T10:00:0${i}`, burst: ['g', i], lens: 'A', camera: 'X' })
    for (let i = 1; i <= 3; i++) add({ id: `t${i}`, at: `2024-06-01T1${i}:00:00`, bracket: 'h', lens: 'B', camera: 'X' })
    for (let i = 1; i <= 3; i++) add({ id: `u${i}`, at: `2024-06-09T1${i}:00:00`, lens: 'B', camera: 'X' })
    const b = yearBook(2024)
    assert.deepEqual(b.peak, { days: ['2024-05-01'], photos: 5 })
    assert.deepEqual(b.peakOnce, { days: ['2024-06-01', '2024-06-09'], photos: 3 })
    assert.equal(b.once, 7)
    assert.deepEqual(b.bursts, { groups: 1, photos: 5, longest: { ids: ['s1', 's2', 's3', 's4', 's5'], seconds: 4 } })
    assert.deepEqual(b.lenses.map((l) => [l.name, l.photos, l.once]), [['B', 6, 6], ['A', 5, 1]])
  })

  it('再访要同名、不同天，并且相距不超过 200 米；文件时间的照片不算', () => {
    const spot = { place: '东门', city: '甲市', lat: 30, lng: 120 }
    add({ id: 'v1', at: '2024-03-01T10:00:00', ...spot })
    add({ id: 'v1b', at: '2024-03-01T18:00:00', ...spot })
    add({ id: 'v2', at: '2024-09-01T10:00:00', ...spot, lat: 30.001 }) // 约 111 米
    add({ id: 'far', at: '2024-10-01T10:00:00', ...spot, lat: 30.01 }) // 约 1.1 公里
    add({ id: 'file', at: '2024-12-01T10:00:00', ...spot, fileTime: true })
    add({ id: 'same', at: '2024-04-01T09:00:00', place: '西门', city: '甲市', lat: 31, lng: 121 })
    add({ id: 'same2', at: '2024-04-01T19:00:00', place: '西门', city: '甲市', lat: 31, lng: 121 })
    const b = yearBook(2024)
    assert.equal(b.revisits.length, 1)
    assert.deepEqual([b.revisits[0].name, b.revisits[0].days, b.revisits[0].span, b.revisits[0].shots.map((s) => s.day)], ['东门', 2, 184, ['2024-03-01', '2024-09-01']])
    assert.deepEqual([b.places.count, b.places.cities, b.places.top[0].name, b.places.top[0].days], [2, 1, '东门', 4])
    assert.deepEqual([b.hours.known, b.hours.fileTime], [6, 1])
  })

  it('日落：北京夏至约 19:46、悉尼冬至约 16:54；没有记录时区、时区推断的、时区对不上的都不算', () => {
    const near = (v: number | null, h: number, m: number) => assert.ok(v !== null && Math.abs(v - h * 60 - m) <= 2, String(v))
    near(sunsetMinute('2024-06-21', 480, 39.9, 116.4), 19, 46)
    near(sunsetMinute('2024-06-21', 600, -33.87, 151.21), 16, 54)
    assert.equal(sunsetMinute('2024-06-21', 0, 39.9, 116.4), null)
    assert.equal(sunsetMinute('2024-06-21', 120, 78, 15), null)
    const at = { lat: 39.9, lng: 116.4, camera: 'X' }
    add({ id: 'dusk', at: '2024-06-21T19:40:00', tz: '+08:00', ...at })
    add({ id: 'dark', at: '2024-06-21T21:00:00', tz: '+08:00', ...at })
    add({ id: 'guess', at: '2024-06-21T21:10:00', tz: '+08:00', inferred: true, ...at })
    add({ id: 'none', at: '2024-06-21T21:20:00', ...at })
    const b = yearBook(2024)
    assert.deepEqual([b.sunset.known, b.sunset.after, b.sunset.near?.id], [2, 1, 'dusk'])
    assert.ok(b.sunset.near!.minutes < 0)
    assert.deepEqual([b.hours.early, b.hours.late, b.hours.days[21]], ['dusk', 'none', 1])
  })

  it('垃圾桶里的照片照常计数，但不选来展示；大图优先选有高像素预览的', () => {
    add({ id: 'gone', at: '2024-02-01T10:00:00', final: true, big: true })
    add({ id: 'small', at: '2024-02-02T10:00:00' })
    add({ id: 'big', at: '2024-02-03T10:00:00', big: true })
    db.prepare("INSERT INTO trash (photoId, addedAt) VALUES ('gone', '2024-03-01T00:00:00.000Z')").run()
    const b = yearBook(2024)
    assert.deepEqual([b.photos, b.finals, b.cover], [3, 1, 'big'])
    assert.ok(!JSON.stringify(b).includes('gone'))
  })

  it('接口：按年份读取，没有照片的年份返回 404', async () => {
    add({ id: 'a', at: '2024-01-01T10:00:00' })
    const server = express().use('/api/photos', photosRouter).listen(0, '127.0.0.1')
    await new Promise<void>((r) => server.once('listening', r))
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/photos/year`
      assert.equal((await (await fetch(`${base}/2024`)).json()).photos, 1)
      assert.equal((await fetch(`${base}/2019`)).status, 404)
    } finally {
      server.close()
    }
  })
})
