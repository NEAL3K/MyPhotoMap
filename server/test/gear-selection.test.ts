import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildGearTree, gearStates, normalizeLegacyGear, toggleGearNode } from '../../web/src/utils/gearSelection'
import type { GearBrandFacet, PhotoFilter } from '../../web/src/utils/suggestionsApi'

// Sony：A7R（70-200 ×5、24-70 ×3、没记录镜头 ×1）、A7C（70-200 ×2、50 ×0）；Apple：iPhone（一支镜头）
const gear: GearBrandFacet[] = [
  {
    brand: 'Sony',
    count: 11,
    cameras: [
      {
        value: 'ILCE-7RM6', label: 'ILCE-7RM6', name: 'Sony ILCE-7RM6', count: 9,
        lenses: [
          { value: 'FE 70-200', label: 'FE 70-200', count: 5 },
          { value: 'FE 24-70', label: 'FE 24-70', count: 3 },
          { value: '', label: '未记录镜头', count: 1, none: true },
        ],
      },
      {
        value: 'ILCE-7CM2', label: 'ILCE-7CM2', name: 'Sony ILCE-7CM2', count: 2,
        lenses: [
          { value: 'FE 70-200', label: 'FE 70-200', count: 2 },
          { value: 'FE 50', label: 'FE 50', count: 0 },
        ],
      },
    ],
  },
  { brand: 'Apple', count: 4, cameras: [{ value: 'iPhone 16 Pro', label: 'iPhone 16 Pro', name: 'Apple iPhone 16 Pro', count: 4, lenses: [{ value: 'iPhone back', label: 'iPhone back', count: 4 }] }] },
]
const tree = buildGearTree(gear)
const key = (...labels: string[]) => {
  for (const n of tree.byKey.values()) {
    const chain: string[] = []
    for (let p: typeof n | null = n; p; p = p.parent) chain.unshift(p.label)
    if (chain.join('/') === labels.join('/')) return n.key
  }
  throw new Error(`no node ${labels.join('/')}`)
}
const st = (f: PhotoFilter, ...labels: string[]) => gearStates(tree, f, gear).get(key(...labels))
const toggle = (f: PhotoFilter, ...labels: string[]) => toggleGearNode(tree, f, gear, key(...labels))

describe('器材三态：品牌 → 相机 → 镜头', () => {
  it('勾品牌：只存品牌，下面的相机和镜头全显示已勾', () => {
    const f = toggle({}, 'Sony')
    assert.deepEqual(f, { cameraBrands: ['Sony'] })
    assert.equal(st(f, 'Sony', 'ILCE-7RM6'), 'checked')
    assert.equal(st(f, 'Sony', 'ILCE-7RM6', 'FE 24-70'), 'checked')
    assert.equal(st(f, 'Apple'), 'none')
  })

  it('勾一台相机：存整台相机，品牌半选，镜头全勾', () => {
    const f = toggle({}, 'Sony', 'ILCE-7RM6')
    assert.deepEqual(f, { cameras: ['ILCE-7RM6'] })
    assert.equal(st(f, 'Sony'), 'mixed')
    assert.equal(st(f, 'Sony', 'ILCE-7RM6', '未记录镜头'), 'checked')
    assert.equal(st(f, 'Sony', 'ILCE-7CM2'), 'none')
  })

  it('在相机下勾一个镜头：存相机 + 镜头组合，相机半选；同一支镜头在别的相机下不受影响', () => {
    const f = toggle({}, 'Sony', 'ILCE-7RM6', 'FE 70-200')
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }] })
    assert.equal(st(f, 'Sony', 'ILCE-7RM6'), 'mixed')
    assert.equal(st(f, 'Sony'), 'mixed')
    assert.equal(st(f, 'Sony', 'ILCE-7RM6', 'FE 70-200'), 'checked')
    assert.equal(st(f, 'Sony', 'ILCE-7CM2', 'FE 70-200'), 'none')
  })

  it('没记录镜头也是一项；相机下的镜头逐个勾满（0 张的不挡路）自动收拢成相机', () => {
    let f = toggle({}, 'Sony', 'ILCE-7RM6', '未记录镜头')
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', noLens: true }] })
    f = toggle(f, 'Sony', 'ILCE-7RM6', 'FE 70-200')
    f = toggle(f, 'Sony', 'ILCE-7RM6', 'FE 24-70')
    assert.deepEqual(f, { cameras: ['ILCE-7RM6'] })
    // A7C：70-200 勾上后只剩 0 张的 FE 50，也算勾满
    f = toggle(f, 'Sony', 'ILCE-7CM2', 'FE 70-200')
    assert.deepEqual(f, { cameraBrands: ['Sony'] })
  })

  it('在已勾的相机下取消一个镜头：相机半选，改存其余镜头组合', () => {
    const f = toggle({ cameras: ['ILCE-7RM6'] }, 'Sony', 'ILCE-7RM6', 'FE 24-70')
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'], noLens: true }] })
    assert.equal(st(f, 'Sony', 'ILCE-7RM6'), 'mixed')
  })

  it('在已勾的品牌下取消一台相机：品牌半选，改存其余相机', () => {
    const f = toggle({ cameraBrands: ['Sony'] }, 'Sony', 'ILCE-7CM2')
    assert.deepEqual(f, { cameras: ['ILCE-7RM6'] })
    assert.equal(st(f, 'Sony'), 'mixed')
  })

  it('取消品牌：下面全部取消；各品牌互不影响', () => {
    // 品牌下只有一台相机、只有一支镜头：勾那一台相机，等于勾满品牌，收拢成品牌
    const f = toggle(toggle({}, 'Sony'), 'Apple', 'iPhone 16 Pro')
    assert.deepEqual(f, { cameraBrands: ['Sony', 'Apple'] })
    assert.deepEqual(toggle(f, 'Sony'), { cameraBrands: ['Apple'] })
    assert.deepEqual(toggle(toggle(f, 'Sony'), 'Apple'), {})
  })
})

describe('旧的 cameras / lenses 条件：读出时换算成新界面的写法', () => {
  it('cameras + lenses（并且）换算成每台相机配这些镜头', () => {
    const legacy: PhotoFilter = { cameras: ['ILCE-7RM6', 'ILCE-7CM2'], lenses: ['FE 70-200'] }
    const f = normalizeLegacyGear(legacy, null)
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }, { camera: 'ILCE-7CM2', lenses: ['FE 70-200'] }] })
    assert.equal(st(legacy, 'Sony', 'ILCE-7RM6', 'FE 70-200'), 'checked')
    assert.equal(st(legacy, 'Sony', 'ILCE-7RM6', 'FE 24-70'), 'none')
    assert.equal(st(legacy, 'Sony', 'ILCE-7CM2', 'FE 70-200'), 'checked')
    assert.equal(st(legacy, 'Sony', 'ILCE-7RM6'), 'mixed')
  })

  it('只有 lenses（不限相机）换算成每台用过这支镜头的相机各一项', () => {
    const f = normalizeLegacyGear({ lenses: ['FE 70-200'] }, gear)
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }, { camera: 'ILCE-7CM2', lenses: ['FE 70-200'] }] })
    // 没有分面（还没加载）或镜头已不存在时保持原样，不丢条件
    assert.deepEqual(normalizeLegacyGear({ lenses: ['FE 70-200'] }, null), { lenses: ['FE 70-200'] })
    assert.deepEqual(normalizeLegacyGear({ lenses: ['不存在的镜头'] }, gear), { lenses: ['不存在的镜头'] })
  })

  it('只有旧的 cameras 本来就是「整台相机」，原样可用', () => {
    const f: PhotoFilter = { cameras: ['ILCE-7RM6'] }
    assert.deepEqual(normalizeLegacyGear(f, gear), f)
    assert.equal(st(f, 'Sony', 'ILCE-7RM6', 'FE 24-70'), 'checked')
  })

  it('改旧条件时一并换算：点一下后写出的是新字段，旧 lenses 不再保留', () => {
    const f = toggle({ cameras: ['ILCE-7RM6'], lenses: ['FE 70-200'] }, 'Apple')
    assert.deepEqual(f, { cameraLenses: [{ camera: 'ILCE-7RM6', lenses: ['FE 70-200'] }], cameraBrands: ['Apple'] })
    assert.equal(f.lenses, undefined)
  })
})
