import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildPlaceTree,
  computeStates,
  markedFromFilter,
  toggleNode,
  type PlaceSelection,
} from '../../web/src/utils/placeSelection'

// 中国 → 广州市(天河区, 越秀区) / 深圳市(福田区) / 珠海市(无地名，0 张)；日本 → 东京；未知国家 → 巴黎
const countries = [
  {
    name: '中国',
    count: 10,
    cities: [
      { name: '广州市', count: 5, places: [{ name: '天河区', count: 3 }, { name: '越秀区', count: 2 }] },
      { name: '深圳市', count: 4, places: [{ name: '福田区', count: 4 }] },
      { name: '珠海市', count: 0, places: [] },
    ],
  },
  { name: '日本', count: 2, cities: [{ name: '东京', count: 2, places: [] }] },
  { name: '未知国家', count: 1, cities: [{ name: '巴黎', count: 1, places: [] }] },
]
const tree = buildPlaceTree(countries)
const keyOf = (...path: string[]) => {
  for (const n of tree.byKey.values()) {
    const chain: string[] = []
    for (let p: typeof n | null = n; p; p = p.parent) chain.unshift(p.value)
    if (chain.join('/') === path.join('/')) return n.key
  }
  throw new Error(`no node ${path.join('/')}`)
}
const sel = (s: Partial<PlaceSelection> = {}): PlaceSelection => s
const stateOf = (s: PlaceSelection, ...path: string[]) => computeStates(tree, markedFromFilter(tree, s)).get(keyOf(...path))

describe('地点树三态联动', () => {
  it('勾国家：只存国家，后代全部显示已勾', () => {
    const next = toggleNode(tree, sel(), keyOf('中国'))
    assert.deepEqual(next, { countries: ['中国'], cities: [], placeNames: [] })
    assert.equal(stateOf(next, '中国', '广州市'), 'checked')
    assert.equal(stateOf(next, '中国', '广州市', '天河区'), 'checked')
    assert.equal(stateOf(next, '中国', '珠海市'), 'checked')
    assert.equal(stateOf(next, '日本'), 'none')
  })

  it('取消国家：后代全部取消', () => {
    const next = toggleNode(tree, sel({ countries: ['中国'] }), keyOf('中国'))
    assert.deepEqual(next, { countries: [], cities: [], placeNames: [] })
  })

  it('只勾一个城市：国家半选', () => {
    const next = toggleNode(tree, sel(), keyOf('中国', '深圳市'))
    assert.deepEqual(next, { countries: [], cities: ['深圳市'], placeNames: [] })
    assert.equal(stateOf(next, '中国'), 'mixed')
  })

  it('在已勾国家下取消一个城市：国家半选，改存其余兄弟项', () => {
    const next = toggleNode(tree, sel({ countries: ['中国'] }), keyOf('中国', '深圳市'))
    assert.deepEqual(next.countries, [])
    assert.deepEqual(next.cities, ['广州市', '珠海市'])
    assert.equal(stateOf(next, '中国'), 'mixed')
    assert.equal(stateOf(next, '中国', '深圳市'), 'none')
    assert.equal(stateOf(next, '中国', '深圳市', '福田区'), 'none')
  })

  it('在已勾国家下取消第三层地名：逐层展开，其余兄弟项保留', () => {
    const next = toggleNode(tree, sel({ countries: ['中国'] }), keyOf('中国', '广州市', '天河区'))
    assert.deepEqual(next.countries, [])
    assert.deepEqual(next.cities, ['深圳市', '珠海市'])
    assert.deepEqual(next.placeNames, ['越秀区'])
    assert.equal(stateOf(next, '中国', '广州市'), 'mixed')
    assert.equal(stateOf(next, '中国'), 'mixed')
  })

  it('子项逐个勾满：自动收拢成上级（0 张的子项不挡路）', () => {
    let s = toggleNode(tree, sel(), keyOf('中国', '广州市'))
    assert.deepEqual(s.cities, ['广州市'])
    s = toggleNode(tree, s, keyOf('中国', '深圳市'))
    // 珠海市 0 张，不可选，勾满其余两个即收拢
    assert.deepEqual(s, { countries: ['中国'], cities: [], placeNames: [] })
  })

  it('地名逐个勾满收拢成城市，再勾满收拢成国家', () => {
    let s = toggleNode(tree, sel(), keyOf('中国', '广州市', '天河区'))
    assert.deepEqual(s.placeNames, ['天河区'])
    s = toggleNode(tree, s, keyOf('中国', '广州市', '越秀区'))
    assert.deepEqual(s, { countries: [], cities: ['广州市'], placeNames: [] })
    s = toggleNode(tree, s, keyOf('中国', '深圳市', '福田区'))
    assert.deepEqual(s, { countries: ['中国'], cities: [], placeNames: [] })
  })

  it('半选的上级再点一次：全部勾上', () => {
    const next = toggleNode(tree, sel({ cities: ['深圳市'] }), keyOf('中国'))
    assert.deepEqual(next, { countries: ['中国'], cities: [], placeNames: [] })
  })

  it('旧条件里上下级重复存放：任意一次点击后收拢成最简', () => {
    const next = toggleNode(tree, sel({ countries: ['中国'], cities: ['广州市'] }), keyOf('日本'))
    assert.deepEqual(next, { countries: ['中国', '日本'], cities: [], placeNames: [] })
  })

  it('「未知国家」归类节点不会被存进条件，勾它等于勾其下全部城市', () => {
    const next = toggleNode(tree, sel(), keyOf('未知国家'))
    assert.deepEqual(next, { countries: [], cities: ['巴黎'], placeNames: [] })
    assert.equal(stateOf(next, '未知国家'), 'checked')
    const back = toggleNode(tree, next, keyOf('未知国家'))
    assert.deepEqual(back, { countries: [], cities: [], placeNames: [] })
  })

  it('候选里找不到的已存值原样保留', () => {
    const next = toggleNode(tree, sel({ cities: ['已经没有的城市'] }), keyOf('日本'))
    assert.deepEqual(next, { countries: ['日本'], cities: ['已经没有的城市'], placeNames: [] })
  })

  it('不同城市下的同名地名同进退（条件按名称匹配）', () => {
    const t2 = buildPlaceTree([
      { name: 'A国', count: 2, cities: [{ name: 'X', count: 1, places: [{ name: '市中心', count: 1 }] }, { name: 'Y', count: 1, places: [{ name: '市中心', count: 1 }, { name: '港口', count: 0 }] }] },
    ])
    const first = [...t2.byKey.values()].find((n) => n.value === '市中心')!
    const s1 = toggleNode(t2, {}, first.key)
    // 两处「市中心」同时勾上，其所在城市、国家的可选子项全勾满，一路收拢到国家
    assert.deepEqual(s1, { countries: ['A国'], cities: [], placeNames: [] })
    const s2 = toggleNode(t2, s1, first.key)
    // 取消任一处，两处同时取消；0 张的「港口」仍属已覆盖项，保留
    assert.deepEqual(s2, { countries: [], cities: [], placeNames: ['港口'] })
    const states = computeStates(t2, markedFromFilter(t2, s2))
    for (const n of t2.byKey.values()) if (n.value === '市中心') assert.equal(states.get(n.key), 'none')
  })
})
