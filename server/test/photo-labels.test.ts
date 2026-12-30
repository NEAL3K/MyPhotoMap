import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const defs = await import('../src/services/filterDefs')
const { resolvePhotos, listPlaceGroups, getPlaceGroup } = await import('../src/services/places')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { queryPhotos } = await import('../src/services/photoQuery')
const { photosRouter } = await import('../src/routes/photos')
const web = await import('../../web/src/utils/albumFilter')
const cli = await import('../cli/lib/format.mjs')

describe('焦段、时段、相机和镜头名称由服务端给出', () => {
  it('焦段按四舍五入后的整数毫米分档，没有或异常的焦距不分档', () => {
    const of = (FocalLength: unknown) => defs.photoLabels({ exif: JSON.stringify({ FocalLength }) }).focalBand
    const cases: [unknown, string | null][] = [
      [undefined, null], ['0.0 mm', null], [0.4, null], [0.5, 'ultra'], ['23.4 mm', 'ultra'], ['23.5 mm', 'wide'], [35.4, 'wide'],
      ['35.5 mm', 'standard'], ['50,5 mm', 'standard'], [70.4, 'standard'], [70.5, 'mid-tele'], [135.4, 'mid-tele'], [135.5, 'tele'],
    ]
    for (const [input, band] of cases) assert.equal(of(input), band, String(input))
  })

  it('时段按拍摄钟点的小时分档', () => {
    const slots = Array.from({ length: 24 }, (_, h) => defs.photoLabels({ dateTaken: `2026-01-01T${String(h).padStart(2, '0')}:59:59.000` }).lightSlot)
    const expected = [...Array(5).fill('night'), ...Array(3).fill('dawn'), ...Array(4).fill('morning'), ...Array(5).fill('afternoon'), ...Array(3).fill('dusk'), ...Array(4).fill('night')]
    assert.deepEqual(slots, expected)
    assert.equal(defs.photoLabels({ dateTaken: null }).lightSlot, null)
  })

  it('相机名不重复品牌、缺一项用另一项；镜头名缺型号用厂商', () => {
    const names = (exif: object) => {
      const l = defs.photoLabels({ exif: JSON.stringify(exif) })
      return [l.cameraName, l.lensName]
    }
    assert.deepEqual(names({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 50mm' }), ['SONY ILCE-7CM2', 'FE 50mm'])
    assert.deepEqual(names({ Make: 'Canon', Model: 'canon EOS R', LensMake: 'Canon' }), ['canon EOS R', 'Canon'])
    assert.deepEqual(names({ Model: 'X100' }), ['X100', null])
    assert.deepEqual(names({ Make: 'SONY', LensModel: 'LUMIX   ' }), ['SONY', 'LUMIX'])
    assert.deepEqual(names({}), [null, null])
    assert.deepEqual(defs.photoLabels({ exif: 'not json' }), { focalMm: null, focalBand: null, lightSlot: null, orientation: null, cameraName: null, lensName: null })
  })

  it('区间的中文名称：界面、命令行与服务端一致', () => {
    assert.deepEqual(web.FOCAL_BANDS, defs.FOCAL_BANDS)
    assert.deepEqual(web.LIGHT_SLOTS, defs.LIGHT_SLOTS)
    assert.deepEqual(cli.FOCAL_LABEL, Object.fromEntries(defs.FOCAL_BANDS.map((b) => [b.key, b.label])))
    assert.deepEqual(cli.SLOT_LABEL, Object.fromEntries(defs.LIGHT_SLOTS.map((s) => [s.key, s.label])))
  })
})

describe('接口里的分类和地点名', () => {
  let base = ''
  let close: () => void

  before(async () => {
    prepareDB()
    const db = getDB()
    db.exec(`INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, country, city, autoName, overrideName) VALUES
      (1, 0, 0, 0, 0, '日本', '京都', '伏见稻荷', '稻荷山'),
      (2, 0, 0, 0, 0, '日本', '东京', '涩谷', NULL),
      (3, 0, 0, 0, 0, '中国', '北京', NULL, NULL),
      (4, 0, 0, 0, 0, NULL, NULL, NULL, NULL)`)
    const ins = db.prepare('INSERT INTO photos (id, storageKey, dateTaken, placeGroupId, placeOverride, latitude, longitude, exif) VALUES (?, ?, ?, ?, ?, 0, 0, ?)')
    const exif = JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', LensModel: 'FE 85mm F1.8', FocalLength: '85.0 mm' })
    ins.run('single', 'a/1.jpg', '2026-07-04T06:00:00.000', 1, '鸟居', exif)
    ins.run('group', 'a/2.jpg', '2026-07-04T06:00:00.000', 1, null, exif)
    ins.run('auto', 'a/3.jpg', '2026-07-04T06:00:00.000', 2, null, null)
    ins.run('city', 'a/4.jpg', '2026-07-04T06:00:00.000', 3, null, null)
    ins.run('none', 'a/5.jpg', null, 4, null, null)
    resolvePhotos()

    const app = express()
    app.use('/api/photos', photosRouter)
    const server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    close = () => server.close()
  })
  after(async () => {
    close()
    await home.cleanup()
  })

  it('位置接口有城市时一定有最终地名，其他名称都缺失时使用城市', async () => {
    const rows = await (await fetch(base + '/api/photos/locations')).json() as { id: string; city: string | null; locationName: string | null }[]
    const named = rows.filter(p => p.city)
    assert.equal(named.length, 4)
    assert.ok(named.every(p => p.locationName?.trim()))
    assert.equal(named.find(p => p.id === 'city')?.locationName, '北京')
  })

  it('照片列表、按 id 取、单张接口都带分类和名称', async () => {
    const get = async (url: string) => (await (await fetch(base + url)).json()) as any
    const rows = [(await get('/api/photos')).find((p: any) => p.id === 'single'), (await get('/api/photos?ids=single'))[0], await get('/api/photos/single')]
    for (const p of rows) {
      assert.deepEqual(
        [p.focalMm, p.focalBand, p.lightSlot, p.cameraName, p.lensName, p.locationName],
        [85, 'mid-tele', 'dawn', 'SONY ILCE-7CM2', 'FE 85mm F1.8', '鸟居'],
      )
    }
    const bare = await get('/api/photos/none')
    // 没有信息时也带上字段（null），界面合并新结果时旧值才会被清掉
    for (const k of ['focalMm', 'focalBand', 'lightSlot', 'cameraName', 'lensName']) assert.equal(bare[k], null, k)
  })

  it('照片地名、地名来源、地点组名字按同一个优先级', () => {
    const q = Object.fromEntries(queryPhotos({}, {}).photos.map((p) => [p.id, [p.locationName, p.placeSource]]))
    assert.deepEqual(q, { single: ['鸟居', 'photo'], group: ['稻荷山', 'group'], auto: ['涩谷', 'auto'], city: ['北京', 'city'], none: [null, null] })
    const names = { 1: '稻荷山', 2: '涩谷', 3: '北京', 4: null }
    for (const g of listPlaceGroups()) assert.equal(g.name, names[g.id as keyof typeof names])
    for (const id of [1, 2, 3, 4]) assert.equal(getPlaceGroup(id)?.name, names[id as keyof typeof names])
    const labels = Object.fromEntries(computeAlbumFacets({}).placeGroups.map((g) => [g.id, g.label]))
    assert.deepEqual(labels, { ...names, 4: '地点组 #4' })
  })

  it('焦段浮层的每根柱子带着所在区间', () => {
    const bins = computeAlbumFacets({}).focalHistogram
    assert.deepEqual(bins.map((b) => b.band), ['ultra', 'ultra', 'ultra', 'wide', 'wide', 'wide', 'standard', 'standard', 'standard', 'mid-tele', 'mid-tele', 'mid-tele', 'tele', 'tele'])
  })
})

it('界面不再自己从 EXIF 推分类和名称', () => {
  // 这一处显示的是原样字段（不是上面的名称规则）：查看器的焦距读数
  const allowed: Record<string, number> = { 'components/gallery/PhotoViewer.vue': 1 }
  const src = path.join(root, 'web/src')
  const found: Record<string, number> = {}
  for (const name of fs.readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(ts|vue)$/.test(name)) continue
    const n = fs.readFileSync(path.join(src, name), 'utf8').split('\n')
      .filter((line) => !/^\s*(\/\/|\*)/.test(line) && /exif[?.]*\.(Make|Model|LensMake|LensModel|FocalLength)\b/.test(line)).length
    if (n) found[name.replace(/\\/g, '/')] = n
  }
  assert.deepEqual(found, allowed, '分类和名称读接口给出的 focalBand、lightSlot、cameraName、lensName、locationName')
})
