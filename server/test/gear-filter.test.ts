import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

describe('相机品牌归一化', () => {
  it('Make 的各种写法统一成同一个显示名，规则只有一处', async () => {
    const { normalizeCameraBrand, cameraBrandOfExif, cameraModelLabel, OTHER_BRAND } = await import('../src/services/filterDefs')
    const cases: [string | null, string][] = [
      ['SONY', 'Sony'],
      ['Sony', 'Sony'],
      ['Apple', 'Apple'],
      ['NIKON CORPORATION', 'Nikon'],
      ['Canon', 'Canon'],
      ['FUJIFILM', 'Fujifilm'],
      ['HUAWEI', 'Huawei'],
      ['OPPO', 'OPPO'],
      ['OLYMPUS IMAGING CORP.', 'Olympus'],
      ['OM Digital Solutions', 'OM System'],
      ['LEICA CAMERA AG', 'Leica'],
      ['SAMSUNG ELECTRONICS', 'Samsung'],
      ['Panasonic', 'Panasonic'],
      ['Foo Bar Co., Ltd.', 'Foo Bar'],
      ['ACMECAM', 'Acmecam'],
      ['', OTHER_BRAND],
      [null, OTHER_BRAND],
    ]
    for (const [make, want] of cases) assert.equal(normalizeCameraBrand(make), want, `Make ${JSON.stringify(make)}`)
    // SQL 函数用的版本：没有 Make 也没有 Model 的照片不属于任何相机
    assert.equal(cameraBrandOfExif(JSON.stringify({ Make: 'NIKON CORPORATION', Model: 'NIKON Z f' })), 'Nikon')
    assert.equal(cameraBrandOfExif(JSON.stringify({ Model: 'X1' })), OTHER_BRAND)
    assert.equal(cameraBrandOfExif(JSON.stringify({ FocalLength: 24 })), null)
    assert.equal(cameraBrandOfExif('not json'), null)
    // 型号开头重复品牌词时去掉
    assert.equal(cameraModelLabel('Canon', 'Canon', 'Canon EOS R'), 'EOS R')
    assert.equal(cameraModelLabel('NIKON CORPORATION', 'Nikon', 'NIKON Z f'), 'Z f')
    assert.equal(cameraModelLabel('SONY', 'Sony', 'ILCE-7RM6'), 'ILCE-7RM6')
    assert.equal(cameraModelLabel('Apple', 'Apple', 'iPhone 16 Pro'), 'iPhone 16 Pro')
  })
})

describe('器材条件：品牌、整台相机、相机 + 镜头组合，旧条件兼容', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const ins = getDB().prepare(`INSERT INTO photos (id, storageKey, dateTaken, isEdited, thumbnailUrl, exif) VALUES (?, ?, ?, ?, ?, ?)`)
    const add = (id: string, exif: Record<string, unknown>) =>
      ins.run(id, `a/${id}.jpg`, '2026-07-04T09:00:00.000Z', 0, `/thumb/${id}.webp`, JSON.stringify(exif))
    // A7R：两支镜头 + 一张没记录镜头；A7C：一支与 A7R 相同的镜头 + 另一支
    add('r1', { Make: 'SONY', Model: 'ILCE-7RM6', LensModel: 'FE 70-200' })
    add('r2', { Make: 'SONY', Model: 'ILCE-7RM6', LensModel: 'FE 70-200' })
    add('r3', { Make: 'SONY', Model: 'ILCE-7RM6', LensModel: 'FE 24-70' })
    add('r4', { Make: 'SONY', Model: 'ILCE-7RM6' })
    add('c1', { Make: 'Sony', Model: 'ILCE-7CM2', LensModel: 'FE 70-200' })
    add('c2', { Make: 'Sony', Model: 'ILCE-7CM2', LensModel: 'FE 50' })
    add('n1', { Make: 'NIKON CORPORATION', Model: 'NIKON Z f', LensModel: 'Z 50' })
    add('i1', { Make: 'Apple', Model: 'iPhone 16 Pro', LensModel: 'iPhone 16 Pro back camera' })
    add('x1', { Model: 'Mystery 1', LensModel: '' })
    add('e1', { FocalLength: 24 }) // 没有任何相机信息
  })
  after(() => home.cleanup())

  const ids = async (raw: unknown) => {
    const { queryPhotos } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')
    return queryPhotos(validateFilter(raw)).photos.map((p) => p.id).sort()
  }

  it('勾品牌 = 该品牌所有相机（Make 大小写、公司后缀不影响）', async () => {
    assert.deepEqual(await ids({ cameraBrands: ['Sony'] }), ['c1', 'c2', 'r1', 'r2', 'r3', 'r4'])
    assert.deepEqual(await ids({ cameraBrands: ['Nikon'] }), ['n1'])
    assert.deepEqual(await ids({ cameraBrands: ['其他品牌'] }), ['x1'])
    assert.deepEqual(await ids({ cameraBrands: ['Nikon', 'Apple'] }), ['i1', 'n1'])
  })

  it('勾一台相机 = 它的全部照片；相机 + 镜头组合只取这台相机配这支镜头的照片', async () => {
    assert.deepEqual(await ids({ cameras: ['ILCE-7RM6'] }), ['r1', 'r2', 'r3', 'r4'])
    // 同一支镜头在两台相机上都有，组合只取指定的那台
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }] }), ['r1', 'r2'])
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'ILCE-7CM2', lenses: ['FE 70-200'] }] }), ['c1'])
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200', 'FE 24-70'] }] }), ['r1', 'r2', 'r3'])
    // 没有镜头信息（含空字符串）
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'ILCE-7RM6', noLens: true }] }), ['r4'])
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'Mystery 1', noLens: true }] }), ['x1'])
    assert.deepEqual(await ids({ cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 24-70'], noLens: true }] }), ['r3', 'r4'])
  })

  it('品牌 / 整台相机 / 组合之间是“或者”', async () => {
    assert.deepEqual(
      await ids({ cameraBrands: ['Nikon'], cameras: ['iPhone 16 Pro'], cameraLenses: [{ camera: 'ILCE-7CM2', lenses: ['FE 50'] }] }),
      ['c2', 'i1', 'n1'],
    )
    // 整台相机与组合并存：整台相机已包含，不会因组合变窄
    assert.deepEqual(await ids({ cameras: ['ILCE-7RM6'], cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 24-70'] }] }), ['r1', 'r2', 'r3', 'r4'])
  })

  it('旧条件照旧生效：cameras + lenses 是“并且”，只有 lenses 不限相机', async () => {
    assert.deepEqual(await ids({ cameras: ['ILCE-7RM6', 'ILCE-7CM2'], lenses: ['FE 70-200'] }), ['c1', 'r1', 'r2'])
    assert.deepEqual(await ids({ cameras: ['ILCE-7CM2'], lenses: ['FE 70-200'] }), ['c1'])
    assert.deepEqual(await ids({ lenses: ['FE 70-200'] }), ['c1', 'r1', 'r2'])
    assert.deepEqual(await ids({ cameras: ['ILCE-7RM6'] }), ['r1', 'r2', 'r3', 'r4'])
    // 旧的 cameras + lenses 与新的组合写法结果一致（前端读出旧条件时就是这样换算的）
    assert.deepEqual(
      await ids({ cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }, { camera: 'ILCE-7CM2', lenses: ['FE 70-200'] }] }),
      await ids({ cameras: ['ILCE-7RM6', 'ILCE-7CM2'], lenses: ['FE 70-200'] }),
    )
  })

  it('校验：组合必须有镜头或 noLens，同一台相机的多条合并，未知字段拦截', async () => {
    const { validateFilter } = await import('../src/services/photoFilter')
    assert.throws(() => validateFilter({ cameraLenses: [{ camera: 'A' }] }), /lenses 或 noLens/)
    assert.throws(() => validateFilter({ cameraLenses: [{ camera: '', lenses: ['x'] }] }), /camera/)
    assert.throws(() => validateFilter({ cameraLenses: [{ camera: 'A', lenses: ['x'], foo: 1 }] }), /不认识/)
    assert.throws(() => validateFilter({ cameraLenses: 'A' }), /对象/)
    const f = validateFilter({ cameraLenses: [{ camera: 'A', lenses: ['x'] }, { camera: 'A', lenses: ['y', 'x'] }, { camera: 'A', noLens: true }], cameraBrands: 'Sony' })
    assert.deepEqual(f.cameraLenses, [{ camera: 'A', lenses: ['x', 'y'], noLens: true }])
    assert.deepEqual(f.cameraBrands, ['Sony'])
  })

  it('器材分面：品牌 → 相机 → 镜头，数量与实际筛选结果一致，没记录镜头单列一项', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const g = computeAlbumFacets({}).gear
    assert.deepEqual(g.map((b) => b.brand), ['Sony', 'Apple', 'Nikon', '其他品牌'])
    const sony = g[0]
    assert.equal(sony.count, 6)
    assert.deepEqual(sony.cameras.map((c) => c.value), ['ILCE-7RM6', 'ILCE-7CM2'])
    const r = sony.cameras[0]
    assert.equal(r.name, 'Sony ILCE-7RM6')
    assert.deepEqual(r.lenses.map((l) => [l.value, l.count, !!l.none]), [['FE 70-200', 2, false], ['FE 24-70', 1, false], ['', 1, true]])
    assert.equal(r.lenses[2].label, '未记录镜头')
    // 空字符串镜头也算没记录
    const other = g[3].cameras[0]
    assert.deepEqual(other.lenses.map((l) => l.none), [true])

    // 每个节点的张数 === 用对应条件实际筛出来的张数
    for (const b of g) {
      assert.equal(b.count, (await ids({ cameraBrands: [b.brand] })).length, b.brand)
      for (const c of b.cameras) {
        assert.equal(c.count, (await ids({ cameras: [c.value] })).length, c.value)
        for (const l of c.lenses) {
          const cond = l.none ? { camera: c.value, noLens: true } : { camera: c.value, lenses: [l.value] }
          assert.equal(l.count, (await ids({ cameraLenses: [cond] })).length, `${c.value} / ${l.label}`)
        }
      }
    }
  })

  it('器材分面排除器材自身条件，其他维度照常生效；零匹配诊断指向「器材」', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    // 选了品牌 Nikon，Sony 的数量不受影响（排除自身维度）
    const g = computeAlbumFacets({ cameraBrands: ['Nikon'] }).gear
    assert.equal(g.find((b) => b.brand === 'Sony')!.count, 6)
    // 其他维度生效：只看 07-05 之后（无照片）时全部为 0
    const none = computeAlbumFacets({ dateFrom: '2027-01-01' }).gear
    assert.ok(none.every((b) => b.count === 0))
    const z = computeAlbumFacets({ cameraBrands: ['Nikon'], dateFrom: '2027-01-01' })
    assert.equal(z.total, 0)
    assert.equal(z.zeroHint?.dim, 'date')
    const z2 = computeAlbumFacets({ cameraLenses: [{ camera: 'ILCE-7CM2', lenses: ['FE 24-70'] }] })
    assert.equal(z2.total, 0)
    assert.equal(z2.zeroHint?.dim, 'gear')
  })

  it('命令行参数：--camera-brand / --camera-lens 转成条件', async () => {
    // @ts-expect-error 命令行模块是 .mjs
    const { buildFilter } = await import('../cli/lib/filters.mjs')
    const f = buildFilter({ 'camera-brand': ['Sony'], 'camera-lens': ['ILCE-7RM6::FE 70-200', 'ILCE-7CM2::'] })
    assert.deepEqual(f, { cameraBrands: ['Sony'], cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }, { camera: 'ILCE-7CM2', noLens: true }] })
    assert.throws(() => buildFilter({ 'camera-lens': ['缺少分隔符'] }), /相机型号::镜头型号/)
  })
})
