import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'
import { burstIndex, leader, loadYearBook, loadYearBookCovers } from '../../web/src/utils/yearBook'

const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { yearBook, yearBookCovers } = await import('../src/services/yearBook')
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
    assert.deepEqual(b.bursts, { groups: 1, photos: 5, longest: { photos: 5, ids: ['s1', 's2', 's3', 's4', 's5'], seconds: 4 } })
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

  // ---- 配图 ----
  const pad = (n: number) => String(n).padStart(2, '0')
  const dayOf = (id: string) => (db.prepare('SELECT substr(dateTaken, 1, 10) AS d FROM photos WHERE id = ?').get(id) as { d: string }).d

  it('短画册按全年张数判定，12 张全在垃圾桶和只剩一张时都不展开，13 张仍为完整版', () => {
    for (let i = 1; i <= 12; i++) add({ id: String(i), at: `2024-05-${pad(i)}T12:00:00` })
    assert.equal(yearBook(2024).all?.length, 12)
    db.exec("INSERT INTO trash (photoId, addedAt) SELECT id, '2024-06-01T00:00:00.000Z' FROM photos")
    const empty = yearBook(2024)
    assert.deepEqual([empty.photos, empty.days, empty.cover, empty.all], [12, 12, null, []])
    db.exec("DELETE FROM trash WHERE photoId = '1'")
    const one = yearBook(2024)
    assert.deepEqual([one.cover, one.all], ['1', ['1']])
    add({ id: '13', at: '2024-05-13T12:00:00' })
    assert.equal(yearBook(2024).all, null)
  })

  it('最长连拍按整组比较、计数和计时，首尾放进垃圾桶后仍选这组，只返回可看的帧', () => {
    for (let i = 1; i <= 7; i++) add({ id: `s${i}`, at: `2024-05-01T10:00:0${i}`, burst: ['g', i] })
    for (let i = 1; i <= 6; i++) add({ id: `t${i}`, at: `2024-05-02T10:00:0${i}`, burst: ['h', i] })
    const before = yearBook(2024)
    db.exec("INSERT INTO trash (photoId, addedAt) SELECT id, '2024-06-01T00:00:00.000Z' FROM photos WHERE id IN ('s1', 's7')")
    const b = yearBook(2024)
    assert.deepEqual([b.photos, b.once, b.bursts.groups, b.bursts.photos], [13, 2, 2, 13])
    assert.deepEqual(b.bursts.longest, { photos: 7, ids: ['s2', 's3', 's4', 's5', 's6'], seconds: 6 })
    db.exec('DELETE FROM trash')
    assert.deepEqual(yearBook(2024), before)
  })

  it('跨时区时标题用当地拍摄日范围，首尾按实际先后，照片保留各自日期', () => {
    add({ id: 'first', at: '2024-05-02T10:00:00', tz: '+14:00' })
    add({ id: 'last', at: '2024-05-01T10:00:01', tz: '-10:00' })
    const b = yearBook(2024)
    assert.deepEqual([b.firstDay, b.lastDay], ['2024-05-01', '2024-05-02'])
    assert.deepEqual(b.ends, ['first', 'last'])
    assert.deepEqual(b.ends.map(dayOf), [b.lastDay, b.firstDay])
  })

  it('月份配图：一天占了九成也按不同日期各取一张，兼顾全月，成片优先；结果和写入顺序无关', () => {
    const list: Input[] = []
    for (let d = 1; d <= 18; d++) list.push({ id: `d${pad(d)}`, at: `2024-05-${pad(d + 5)}T12:00:00`, camera: 'X', big: true })
    for (let i = 0; i < 220; i++) list.push({ id: `busy${i}`, at: `2024-05-14T${pad(8 + Math.floor(i / 60))}:${pad(i % 60)}:00`, camera: 'X', big: true })
    for (const d of ['16', '20']) list.push({ id: `final${d}`, at: `2024-05-${d}T11:50:00`, camera: 'X', big: true, final: true })
    for (let m = 1; m <= 12; m++) if (m !== 5) list.push({ id: `m${m}`, at: `2024-${pad(m)}-03T10:00:00`, camera: 'X' })
    list.forEach(add)
    const b = yearBook(2024)
    const { picks, photos, days } = b.months[4]
    assert.deepEqual([photos, days], [240, 18])
    assert.deepEqual([b.cover, picks[0]].sort(), ['final16', 'final20']) // 封面用掉一张成片，月份换另一张
    const dates = picks.map(dayOf).sort()
    assert.equal(new Set(dates).size, 4)
    assert.ok(dates[0] <= '2024-05-10' && dates[3] >= '2024-05-20', dates.join())
    db.exec('DELETE FROM photos')
    list.reverse().forEach(add)
    assert.deepEqual(yearBook(2024), b)
  })

  it('同一天的配图分散到不同场景，没有地名时看时间间隔；日期不够的月份先用不同日期', () => {
    for (let i = 0; i < 50; i++) add({ id: `a${i}`, at: `2024-05-01T09:00:${pad(i)}`, place: '湖边', city: '甲市', final: i < 9 })
    add({ id: 'b', at: '2024-05-01T09:05:00', place: '山顶', city: '甲市' })
    add({ id: 'c', at: '2024-05-01T18:00:00' })
    for (let i = 0; i < 30; i++) add({ id: `n${i}`, at: `2024-05-02T09:${pad(i % 15)}:${pad(i)}` })
    add({ id: 'noon', at: '2024-05-02T12:00:00' })
    add({ id: 'night', at: '2024-05-02T21:00:00' })
    const b = yearBook(2024)
    const [first, second] = b.calendar.map((d) => d.picks)
    assert.deepEqual([first.length, first.filter((id) => id.startsWith('a')).length, first.includes('b'), first.includes('c')], [3, 1, true, true])
    assert.deepEqual([second.length, second.includes('noon'), second.includes('night')], [3, true, true])
    const month = b.months[4].picks.map(dayOf)
    assert.deepEqual([month.length, month.filter((d) => d === '2024-05-01').length], [4, 2])
  })

  it('一面墙里同一组连拍只放一张，宁可少放；成片墙的成片不够时才补同组的；连拍页仍是整组', () => {
    for (let i = 1; i <= 20; i++) add({ id: `s${pad(i)}`, at: `2024-05-01T10:00:${pad(i)}`, burst: ['g', i], final: i <= 5 })
    const b = yearBook(2024)
    assert.deepEqual([b.calendar[0].picks.length, b.months[4].picks.length], [1, 1])
    assert.deepEqual([b.finalPicks.length, b.bursts.longest!.ids.length], [5, 20])
  })

  it('各页有合适的照片可换时不重复；主题条件不放宽，只剩一张时仍用它', () => {
    for (let i = 0; i < 60; i++) {
      add({
        id: `p${pad(i)}`, at: `2024-${pad(1 + (i % 12))}-${pad(1 + (i % 25))}T${pad(8 + (i % 9))}:00:00`, final: i % 2 === 0, big: true, camera: 'X',
        lens: i === 30 ? '定焦' : '变焦', mm: i === 30 ? 200 : i % 2 ? 24 : 50, place: `地点${i % 5}`, city: '甲市',
      })
    }
    const b = yearBook(2024)
    const themes = [b.cover, ...b.places.top.map((p) => p.pick), b.lenses[0].pick, b.focal.short, b.focal.most, ...b.finalPicks, ...b.months.flatMap((m) => m.picks[0])]
    assert.equal(new Set(themes).size, themes.length)
    assert.deepEqual([b.lenses[1].name, b.lenses[1].pick, b.focal.long], ['定焦', 'p30', 'p30'])
    for (const p of b.places.top) assert.equal(`地点${Number(p.pick!.slice(1)) % 5}`, p.name)
    assert.ok(b.finalPicks.every((id) => Number(id.slice(1)) % 2 === 0))
    assert.deepEqual(b.finalPicks.map(dayOf), b.finalPicks.map(dayOf).sort())
  })

  it('批量封面按完整画册选图，缺机身仍可凭预览胜出，同分按时刻再按编号取第一张', () => {
    add({ id: 'small', at: '2023-01-01T08:00:00', camera: 'X' })
    add({ id: 'large', at: '2023-01-01T09:00:00', big: true })
    add({ id: 'later', at: '2024-01-01T11:00:00', final: true, big: true })
    for (const id of ['b', 'a']) add({ id, at: '2024-01-01T10:00:00', final: true, big: true })
    db.exec("UPDATE photos SET exif = NULL WHERE id = 'a'")
    const covers = yearBookCovers('2024,2023,2022')
    assert.deepEqual(covers, { 2024: 'a', 2023: 'large', 2022: null })
    for (const y of [2023, 2024]) assert.equal(covers[y], yearBook(y).cover)
  })

  it('封面剪枝保留可能靠机身加分胜出的照片，排除已占用的首尾、钟点照和垃圾桶照片', () => {
    for (let i = 1; i <= 16; i++) {
      add({ id: pad(i), at: `2024-02-${pad(i)}T${pad(i + 4)}:00:00`, big: true, camera: i === 1 || i === 3 || i === 16 ? undefined : 'X' })
    }
    // 首尾为 01、16，最早和最晚有机身的是 02、15。03 缺机身，04 已放进垃圾桶。
    db.exec("INSERT INTO trash (photoId, addedAt) VALUES ('04', '2024-03-01T00:00:00.000Z')")
    assert.equal(yearBook(2024).cover, '05')
    assert.deepEqual(yearBookCovers('2024'), { 2024: '05' })
  })

  it('首张拿满加分后，不再为同分候选查询机身和预览，也不在候选查询里读取完整 EXIF', (t) => {
    for (const id of ['a', 'b', 'c']) {
      add({ id, at: '2024-01-01T10:00:00', final: true, big: true, camera: 'X', fileTime: true })
    }
    const prepare = db.prepare.bind(db)
    const reads: unknown[] = []
    t.mock.method(db, 'prepare', (sql: string) => {
      const statement = prepare(sql)
      if (sql.includes('FROM json_each')) assert.doesNotMatch(sql, /exif|previewUrl|mimeType/i)
      if (sql.includes('json_valid(exif)')) {
        const get = statement.get.bind(statement)
        t.mock.method(statement, 'get', (id: string) => {
          reads.push(id)
          return get(id)
        })
      }
      return statement
    })
    assert.deepEqual(yearBookCovers('2024'), { 2024: 'a' })
    assert.deepEqual(reads, ['a'])
  })

  it('封面与单本共用年份范围，保留四位年份的前导零', () => {
    add({ id: 'first', at: '0001-01-01T12:00:00' })
    assert.deepEqual(yearBookCovers('0001,9999'), { '0001': 'first', '9999': null })
    assert.equal(yearBook('0001').cover, 'first')
  })

  it('接口：按年份读取，没有照片的年份返回 404', async () => {
    add({ id: 'a', at: '2024-01-01T10:00:00' })
    const server = express().use('/api/photos', photosRouter).listen(0, '127.0.0.1')
    await new Promise<void>((r) => server.once('listening', r))
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/photos/year`
      for (const path of ['/0000', '/10000', '-covers?years=0000', '-covers?years=2024,0000', '-covers?years=10000']) {
        const response = await fetch(base + path)
        assert.equal(response.status, 400, path)
        assert.match(await response.text(), /年份无效/)
      }
      assert.deepEqual(await (await fetch(`${base}-covers?years=2024,2019`)).json(), { 2024: 'a', 2019: null })
      assert.equal((await (await fetch(`${base}/2024`)).json()).photos, 1)
      assert.equal((await fetch(`${base}/2019`)).status, 404)
    } finally {
      server.close()
    }
  })
})

describe('年度画册的界面', () => {
  it('列表只批量请求封面，返回复用，变更后刷新，打开单本才读该年详情', async (t) => {
    const urls: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      urls.push(url)
      return Response.json({ 2024: 'a', 2023: 'b' })
    })
    const list = '/api/photos/year-covers?years=2024,2023'
    await loadYearBookCovers('2024,2023', 7, 'empty')
    await loadYearBookCovers('2024,2023', 7, 'empty')
    assert.deepEqual(urls, [list])
    await loadYearBookCovers('2024,2023', 8, 'empty')
    await loadYearBookCovers('2024,2023', 8, 'added')
    assert.deepEqual(urls, [list, list, list])
    await loadYearBook('2023', 8, 'added')
    assert.deepEqual(urls, [list, list, list, '/api/photos/year/2023'])
  })

  it('临时失败后共用一次重试，成功后复用，离开页面不丢已完成的封面', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ 2024: 'ok' }))
    request.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
    const controller = new AbortController()
    const first = loadYearBookCovers('2024', 11, 'empty', controller.signal)
    assert.equal(loadYearBookCovers('2024', 11, 'empty'), first)
    assert.deepEqual(await first, { 2024: 'ok' })
    controller.abort()
    assert.equal(loadYearBookCovers('2024', 11, 'empty'), first)
    assert.equal(request.mock.callCount(), 2)
  })

  it('断网只重试一次，失败不占缓存，参数错误不重试', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
    await assert.rejects(loadYearBookCovers('2024', 12, 'empty'), /offline/)
    assert.equal(request.mock.callCount(), 2)
    request.mock.mockImplementation(async () => new Response(null, { status: 400 }))
    await assert.rejects(loadYearBookCovers('2024', 12, 'empty'), /400/)
    assert.equal(request.mock.callCount(), 3)
  })

  it('切换版本后旧请求不再重试，迟到的响应不能替换新封面', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ 2024: 'new' }))
    request.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
    const failed = assert.rejects(loadYearBookCovers('2024', 13, 'empty'), /503/)
    let finish!: (r: Response) => void
    request.mock.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }), 1)
    const controller = new AbortController()
    const old = loadYearBookCovers('2024', 14, 'empty', controller.signal)
    controller.abort()
    const current = loadYearBookCovers('2024', 15, 'empty')
    finish(Response.json({ 2024: 'old' }))
    await Promise.all([failed, old])
    assert.equal(loadYearBookCovers('2024', 15, 'empty'), current)
    assert.deepEqual(await current, { 2024: 'new' })
    assert.equal(request.mock.callCount(), 3)
  })

  it('同年同版本复用请求，垃圾桶变动和恢复后都重读，迟到的请求不替换新缓存', async (t) => {
    let finish!: (r: Response) => void
    const delayed = new Promise<Response>((resolve) => { finish = resolve })
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ cover: 'new' }))
    request.mock.mockImplementationOnce(() => delayed)
    const old = loadYearBook('2024', 1, 'empty')
    assert.equal(loadYearBook('2024', 1, 'empty'), old)
    const added = loadYearBook('2024', 1, 'added')
    assert.equal((await added).cover, 'new')
    const restored = loadYearBook('2024', 1, 'empty')
    finish(Response.json({ cover: 'old' }))
    await old
    assert.equal(loadYearBook('2024', 1, 'empty'), restored)
    assert.equal((await restored).cover, 'new')
    assert.equal(request.mock.callCount(), 3)
  })

  it('连拍按照片编号返回，移走当前帧后优先下一张，末帧往前找，换组回到第一张', () => {
    const ids = ['a', 'b', 'c', 'd']
    assert.equal(burstIndex(['b', 'c', 'd'], ids, 2), 1)
    assert.equal(burstIndex(ids, ['b', 'c', 'd'], 1), 2)
    assert.equal(burstIndex(['a', 'b', 'd'], ids, 2), 2)
    assert.equal(burstIndex(['a', 'b', 'c'], ids, 3), 2)
    assert.equal(burstIndex(['e', 'f', 'g'], ids, 3), 0)
  })

  it('只有一台机身且没有成片时不标成片最多，有成片且独占第一时才标', () => {
    const camera = { finals: 0 }
    assert.equal(leader([camera], (g) => g.finals), null)
    camera.finals = 1
    assert.equal(leader([camera], (g) => g.finals), camera)
    assert.equal(leader([camera, { finals: 1 }], (g) => g.finals), null)
  })
})
