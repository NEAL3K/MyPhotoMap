import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'
import { applyFilter, computeFacets, emptyFilter } from '../../web/src/utils/albumFilter'
import type { PhotoFilter } from '../src/services/photoFilter'

const home = useTempHome()

let query: (f: PhotoFilter) => { total: number; ids: string[] }
let facets: typeof import('../src/services/albumFacets').computeAlbumFacets

type Sample = {
  id: string
  date: string | null
  country?: string
  city?: string
  place?: string
  group?: number
  edited?: boolean
  rating?: number
  tags?: string[]
  size?: [number, number]
  file?: string
  exif?: Record<string, unknown>
}

const sony = (extra: Record<string, unknown> = {}) => ({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 24mm F1.4 GM', FocalLength: 24, ...extra })

const SAMPLES: Sample[] = [
  { id: 'a1', date: '2026-07-04T06:00:00.000', country: '日本', city: '东京', place: '涩谷', group: 1, edited: true, rating: 5, tags: ['海边', '日落'], size: [4000, 3000], exif: sony() },
  { id: 'a2', date: '2026-07-04T23:00:00.000', country: '日本', city: '东京', place: '新宿', group: 1, rating: 4, tags: ['海边'], size: [3000, 4000], exif: sony({ FocalLength: '85.0 mm', LensModel: 'FE 85mm F1.8' }) },
  { id: 'a3', date: '2026-07-05T11:00:00.000', country: '日本', city: '京都', place: '稻荷山', group: 2, rating: 1, tags: ['100%_"猫"'], size: [2000, 2000], file: 'IMG_0003.HEIC', exif: { Make: 'Apple', Model: 'iPhone 16 Pro', LensMake: 'Apple', LensModel: 'back camera', FocalLength: 14 } },
  // 没有对应信息：没日期、没定位、没尺寸、没 EXIF
  { id: 'b1', date: null },
  { id: 'b2', date: '2026-07-06T14:00:00.000', exif: { Model: 'X100' } },
  // 边角一：只有厂商、没有型号
  { id: 'c1', date: '2026-07-06T18:00:00.000', country: '日本', city: '东京', place: '涩谷', group: 1, exif: { Make: 'SONY', FocalLength: 50 } },
  { id: 'c2', date: '2026-07-06T18:30:00.000', exif: { Make: 'Ricoh' } },
  // 边角二：镜头型号是空字符串、纯空格（都算未记录）、数字
  { id: 'd1', date: '2026-07-07T09:00:00.000', exif: sony({ LensModel: '' }) },
  { id: 'd2', date: '2026-07-07T09:10:00.000', exif: sony({ LensModel: '   ' }) },
  { id: 'd3', date: '2026-07-07T09:20:00.000', exif: sony({ LensModel: 50 }) },
  // 边角三：国家、城市、地名首尾带空格
  { id: 'e1', date: '2026-07-08T10:00:00.000', country: ' 日本', city: '东京', place: '涩谷', group: 1 },
  { id: 'e2', date: '2026-07-08T10:10:00.000', country: '日本', city: '东京 ', place: '涩谷', group: 1 },
  { id: 'r1', date: '2026-07-04T09:00:00.000', country: '日本', city: '东京', edited: true, size: [4000, 3000], file: 'DSC_1.ARW', exif: sony() },
  { id: 'e3', date: '2026-07-08T10:20:00.000', country: '日本', city: '东京', place: ' 涩谷', group: 1 },
]

before(async () => {
  const { prepareDB, getDB } = await import('../src/db')
  prepareDB()
  const db = getDB()
  db.prepare("INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng) VALUES (1, 35.6, 139.7, 35.6, 139.7), (2, 35.0, 135.7, 35.0, 135.7)").run()
  const ins = db.prepare(`INSERT INTO photos (id, title, storageKey, scanRoot, dateTaken, country, city, locationName, placeGroupId, isEdited, rating, userTags, width, height, aspectRatio, exif)
    VALUES (@id, @id, @key, '/lib', @date, @country, @city, @place, @group, @edited, @rating, @tags, @w, @h, @ratio, @exif)`)
  for (const s of SAMPLES) {
    ins.run({
      id: s.id, key: `/lib/${s.id}/${s.file ?? `DSC_${s.id}.jpg`}`, date: s.date,
      country: s.country ?? null, city: s.city ?? null, place: s.place ?? null, group: s.group ?? null,
      edited: s.edited ? 1 : 0, rating: s.rating ?? null, tags: s.tags ? JSON.stringify(s.tags) : null, w: s.size?.[0] ?? null, h: s.size?.[1] ?? null, ratio: s.size ? s.size[0] / s.size[1] : null,
      exif: s.exif ? JSON.stringify(s.exif) : null,
    })
  }
  const q = await import('../src/services/photoQuery')
  const { validateFilter } = await import('../src/services/photoFilter')
  query = (f) => q.queryPhotoIds(validateFilter(f)) // 和接口一样先校验（起止填反会互换、去首尾空格）
  facets = (await import('../src/services/albumFacets')).computeAlbumFacets
})

after(() => home.cleanup())

const BASES: PhotoFilter[] = [
  {},
  { dateFrom: '2026-07-05' },
  { cities: ['东京'] },
  { cameraBrands: ['Sony'] },
  { focalBands: ['wide'] },
  { timeSlots: ['morning', 'dusk'] },
  { orientations: ['landscape'] },
  { edited: false },
  { folders: ['/lib/a1', '/lib/c1', '/lib/e1'] },
  { fileNames: ['dsc', '1'] },
  { pathNames: ['dsc', '1'] },
  { hasRaw: true },
  { rating: 4 },
  { rating: 0 },
  { tags: ['海边', '日落'] },
]

describe('分面的张数就是勾上之后筛出的张数', () => {
  it('条件组合下，分面总数等于实际筛出的张数', () => {
    for (const x of BASES) {
      for (const y of BASES) {
        const f = { ...x, ...y }
        assert.equal(facets(f).total, query(f).total, JSON.stringify(f))
      }
    }
  })

  // 每个选项：保留其他维度，本维度只勾这一个
  it('每个维度的每个选项', () => {
    for (const base of BASES) {
      const r = facets(base)
      const check = (drop: (keyof PhotoFilter)[], one: PhotoFilter, count: number) => {
        const f: PhotoFilter = { ...base }
        for (const k of drop) delete f[k]
        assert.equal(query({ ...f, ...one }).total, count, `${JSON.stringify(base)} + ${JSON.stringify(one)}`)
      }
      const place: (keyof PhotoFilter)[] = ['countries', 'cities', 'placeNames', 'placeGroupIds']
      const gear: (keyof PhotoFilter)[] = ['cameraBrands', 'cameras', 'cameraLenses', 'lenses']
      for (const d of r.dates) check(['dateFrom', 'dateTo', 'dateRanges'], { dateRanges: [{ from: d.day, to: d.day }] }, d.count)
      for (const c of r.countries) {
        check(place, { countries: [c.name] }, c.count)
        for (const city of c.cities ?? []) {
          check(place, { cities: [city.name] }, city.count)
          for (const p of city.places) check(place, { placeNames: [p.name] }, p.count)
        }
      }
      for (const g of r.placeGroups) check(place, { placeGroupIds: [g.id] }, g.count)
      for (const b of r.gear) {
        check(gear, { cameraBrands: [b.brand] }, b.count)
        for (const c of b.cameras) {
          check(gear, { cameras: [c.value] }, c.count)
          for (const l of c.lenses) check(gear, { cameraLenses: [l.none ? { camera: c.value, noLens: true } : { camera: c.value, lenses: [l.value] }] }, l.count)
        }
      }
      for (const b of r.focalBands) check(['focalBands', 'focalMin', 'focalMax'], { focalBands: [b.key] }, b.count)
      for (const s of r.timeSlots) check(['timeSlots'], { timeSlots: [s.key] }, s.count)
      for (const o of r.orientations) check(['orientations'], { orientations: [o.key] }, o.count)
      check([], { hasRaw: true }, r.raw)
      check(['edited'], { edited: true }, r.edited.yes)
      check(['edited'], { edited: false }, r.edited.no)
    }
  })

  it('三种边角数据', () => {
    const r = facets({})
    const sonyBrand = r.gear.find((b) => b.brand === 'Sony')!
    assert.ok(query({ cameraBrands: ['Sony'] }).ids.includes('c1'))
    assert.equal(sonyBrand.count, query({ cameraBrands: ['Sony'] }).total)
    // 只有厂商的品牌没有相机可挂，但仍列得出、勾得上
    assert.deepEqual(r.gear.find((b) => b.brand === 'Ricoh'), { brand: 'Ricoh', count: 1, cameras: [] })
    const lenses = sonyBrand.cameras.find((c) => c.value === 'ILCE-7CM2')!.lenses
    assert.deepEqual(query({ cameraLenses: [{ camera: 'ILCE-7CM2', noLens: true }] }).ids.sort(), ['d1', 'd2'])
    assert.equal(lenses.find((l) => l.none)!.count, 2)
    const japan = r.countries.find((c) => c.name === '日本')!
    assert.equal(japan.count, query({ countries: ['日本'] }).total)
    assert.ok(!query({ countries: ['日本'] }).ids.includes('e1'))
    assert.ok(!query({ cities: ['东京'] }).ids.includes('e2'))
    assert.ok(!query({ placeNames: ['涩谷'] }).ids.includes('e3'))
  })

  it('全库已经没有照片的值照样列出来', () => {
    const stale = facets({
      cities: ['东京', '大阪'], cameraBrands: ['Sony', 'Leica'], focalBands: ['tele'], folders: ['/nope'], fileNames: ['zzz'],
      dateRanges: [{ from: '2020-01-01', to: '2020-01-02' }],
    }).staleValues.map((s) => `${s.field}:${s.value}`)
    assert.deepEqual(stale, ['folders:/nope', 'cities:大阪', 'cameraBrands:Leica', 'dateRanges:2020-01-01..2020-01-02', 'focalBands:tele', 'fileNames:zzz'])
  })
})

describe('相机型号、镜头型号首尾的空格不算数', () => {
  const add = async (id: string, exif: Record<string, unknown>) => {
    const { getDB } = await import('../src/db')
    getDB().prepare("INSERT INTO photos (id, title, storageKey, scanRoot, dateTaken, exif) VALUES (?, ?, ?, '/lib', '2026-07-09T10:00:00.000', ?)")
      .run(id, id, `/lib/${id}/x.jpg`, JSON.stringify(exif))
  }
  const LENS = 'LUMIX S 70-300/F4.5-5.6'

  it('分面、筛选、已存条件、统计、查询结果一致，数据库里的原值不动', async () => {
    const { getDB } = await import('../src/db')
    const { photoStats, queryPhotos } = await import('../src/services/photoQuery')
    const { photoLabels } = await import('../src/services/filterDefs')
    const { parseStoredFilter } = await import('../src/services/albums')
    const raw = { Make: 'Panasonic', Model: ' DC-S5M2 ', LensModel: `${LENS}          ` }
    await add('s1', raw)
    await add('s2', { Make: 'Panasonic', Model: 'DC-S5M2', LensModel: `  ${LENS}` })
    await add('s3', { Make: 'Panasonic', Model: 'DC-S5M2', LensModel: '     ', LensMake: '  Panasonic ' })
    try {
      const camera = facets({}).gear.find((b) => b.brand === 'Panasonic')!.cameras
      assert.deepEqual(camera.map((c) => [c.value, c.count]), [['DC-S5M2', 3]])
      assert.deepEqual(camera[0].lenses.map((l) => [l.value, l.label, l.count]), [[LENS, LENS, 2], ['', '未记录镜头', 1]])
      const ids = (f: PhotoFilter) => query(f).ids.sort()
      // 条件值带不带空格、新旧几种写法，结果一样
      for (const [c, l] of [['DC-S5M2', LENS], [' DC-S5M2  ', `${LENS}     `]]) {
        assert.deepEqual(ids({ cameras: [c] }), ['s1', 's2', 's3'])
        assert.deepEqual(ids({ lenses: [l] }), ['s1', 's2'])
        assert.deepEqual(ids({ cameraLenses: [{ camera: c, lenses: [l] }] }), ['s1', 's2'])
        assert.deepEqual(ids({ cameraLenses: [{ camera: c, noLens: true }] }), ['s3'])
        const stored = parseStoredFilter(JSON.stringify({ cameraLenses: [{ camera: c, lenses: [l] }] }))!
        assert.deepEqual(ids(stored), ['s1', 's2'])
      }
      assert.equal(photoStats('camera', {}).find((x) => x.key === 'DC-S5M2')!.count, 3)
      assert.equal(photoStats('lens', {}).find((x) => x.key === LENS)!.count, 2)
      const brief = queryPhotos({ cameras: ['DC-S5M2'] }).photos.find((p) => p.id === 's1') as any
      assert.deepEqual([brief.camera, brief.lens], ['DC-S5M2', LENS])
      const labels = photoLabels({ exif: JSON.stringify(raw) })
      assert.deepEqual([labels.cameraName, labels.lensName], ['Panasonic DC-S5M2', LENS])
      const stored = (getDB().prepare("SELECT exif FROM photos WHERE id = 's1'").get() as { exif: string }).exif
      assert.equal(stored, JSON.stringify(raw))
    } finally {
      getDB().prepare("DELETE FROM photos WHERE id IN ('s1', 's2', 's3')").run()
    }
  })
})

describe('相册内页的临时筛选和画廊判得一样', () => {
  it('焦段、地点、日期、时段、构图、星级、标签、有没有 RAW 逐项比对', async () => {
    const { getDB } = await import('../src/db')
    const { photoLabels } = await import('../src/services/filterDefs')
    const { rawLabels } = await import('../src/services/raw')
    const { parseTags } = await import('../src/services/tags')
    // 同时有 JPG 和 RAW 的
    getDB().prepare("UPDATE photos SET rawKey = '/lib/a2/DSC_a2.ARW' WHERE id = 'a2'").run()
    const photos = (getDB().prepare('SELECT * FROM photos ORDER BY id').all() as any[]).map((r) => ({ ...r, ...photoLabels(r), ...rawLabels(r), userTags: parseTags(r.userTags) }))
    const same = (web: Partial<ReturnType<typeof emptyFilter>>, server: PhotoFilter) =>
      assert.deepEqual(
        applyFilter(photos, { ...emptyFilter(), ...web }).map((p) => p.id).sort(),
        query(server).ids.sort(),
        JSON.stringify(server),
      )
    const f = computeFacets(photos)
    for (const b of f.focalBands) same({ focalBands: [b.key] }, { focalBands: [b.key as 'wide'] })
    for (const [a, b] of [[24, 50], [50, 24], [15, null], [null, 23]] as const) {
      same({ focalMin: a, focalMax: b }, { focalMin: a ?? undefined, focalMax: b ?? undefined })
    }
    // 名字带首尾空格的地点，画廊按名字勾不出来（validateFilter 会去空格），只比对其余的
    for (const p of f.places.filter((x) => x.key === x.key.trim())) same({ places: [p.key] }, { placeNames: [p.key] })
    for (const d of f.days.filter((x) => /^\d/.test(x.key))) same({ days: [d.key] }, { dateRanges: [{ from: d.key, to: d.key }] })
    for (const s of f.slots) same({ slots: [s.key] }, { timeSlots: [s.key as 'dawn'] })
    assert.deepEqual(f.orientations.map((o) => [o.key, o.count]), [['landscape', 2], ['portrait', 1], ['square', 1]])
    for (const o of f.orientations) same({ orientations: [o.key as 'square'] }, { orientations: [o.key as 'square'] })
    same({ orientations: ['portrait', 'square'] }, { orientations: ['portrait', 'square'] })
    for (const rating of [0, 1, 2, 3, 4, 5]) same({ rating }, { rating })
    same({ rating: 4, orientations: ['landscape'] }, { rating: 4, orientations: ['landscape'] })
    assert.deepEqual(f.tags.map((t) => t.count), [2, 1, 1])
    for (const t of f.tags) same({ tags: [t.key] }, { tags: [t.key] })
    same({ tags: ['日落', '100%_"猫"'] }, { tags: ['日落', '100%_"猫"'] })
    same({ tags: ['海边'], rating: 5 }, { tags: ['海边'], rating: 5 })
    same({ tags: ['海 边', '海边'] }, { tags: ['海 边', '海边'] })
    assert.equal(f.raw, 2)
    same({ hasRaw: true }, { hasRaw: true })
    same({ orientations: ['landscape'], hasRaw: true }, { orientations: ['landscape'], hasRaw: true })
    same({ focalBands: ['wide'], places: ['涩谷'], slots: ['dawn'] }, { focalBands: ['wide'], placeNames: ['涩谷'], timeSlots: ['dawn'] })
  })
})

describe('自动建议按同一套判断', () => {
  it('草稿收进的张数等于按它的条件筛出的有日期照片数', async () => {
    const { querySuggestions } = await import('../src/services/suggestions')
    let n = 0
    for (const presetId of ['trip', 'event']) {
      const r = querySuggestions({ presetId, overrides: { awayOnly: false, minPhotos: 1, minDays: 1, denseWindowHours: null, denseMinPhotos: null } }) as any
      for (const d of r.groups[0].drafts) {
        assert.equal(d.photoCount, query(d.suggestedFilter).total, d.title)
        n++
      }
    }
    assert.ok(n > 0)
  })
})

describe('待取地名只有一处判断', () => {
  it('没查过、出过错、查好了：地点对话框、图库合计、查询目标一致', async () => {
    const { getDB } = await import('../src/db')
    const { listPlaceGroups, getPlaceGroup } = await import('../src/services/places')
    const { listLibraries, estimateLibraryGeocode } = await import('../src/services/libraries')
    const db = getDB()
    const states: [string | null, string | null, boolean][] = [[null, null, true], ['2026-12-01', '失败', true], [null, '失败', true], ['2026-12-01', null, false]]
    for (const [at, error, pending] of states) {
      db.prepare('UPDATE place_groups SET geocodedAt = ?, geocodeError = ? WHERE id = 1').run(at, error)
      db.prepare("UPDATE place_groups SET geocodedAt = '2026-12-01', geocodeError = NULL WHERE id = 2").run()
      const label = `${at} ${error}`
      assert.equal(listPlaceGroups().find((g) => g.id === 1)!.incomplete, pending, label)
      assert.equal(getPlaceGroup(1)!.incomplete, pending, label)
      assert.equal((await listLibraries())[0].pendingGroups, pending ? 1 : 0, label)
      assert.equal(estimateLibraryGeocode('/lib', 'fill')!.targetGroups, pending ? 1 : 0, label)
    }
  })

  it('别处不再自己判断', () => {
    const root = path.resolve(import.meta.dirname, '../..')
    const hits = (dir: string, re: RegExp) =>
      (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[])
        .filter((f) => /\.(ts|vue)$/.test(f) && re.test(fs.readFileSync(path.join(root, dir, f), 'utf8')))
        .map((f) => f.replace(/\\/g, '/'))
    assert.deepEqual(hits('web/src', /![\w.]*geocode(dAt|Error)|geocode(dAt|Error)\s*(===?|!==?|\|\||\?)/), [])
    assert.deepEqual(hits('server/src', /geocodedAt IS NULL|geocodedAt\s*===?\s*null|!\s*[\w.]*geocodedAt\b/), ['services/places.ts'])
  })
})

describe('某个城市算不算外地', () => {
  it('没有城市、没有常驻地时无法判断', async () => {
    const { isAwayCity } = await import('../src/services/residence')
    assert.equal(isAwayCity('京都', ['东京']), true)
    assert.equal(isAwayCity('东京', ['东京']), false)
    assert.equal(isAwayCity(null, ['东京']), null)
    assert.equal(isAwayCity('京都', []), null)
  })
})
