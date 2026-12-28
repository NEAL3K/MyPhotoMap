import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

/** 按名字搜地点：两家各管哪里、坐标换算、计数与出错。不发真实请求 */
process.env.AMAP_KEY = 'test-amap-key'
process.env.GOOGLE_MAPS_KEYS = 'main:test-google-key'
const home = useTempHome()
const { prepareDB, getUsageDB } = await import('../src/db')
const { searchPlaces, searchOptions } = await import('../src/services/placeSearch')
const { RETRY, googleNearby, restoreCandidatePoints } = await import('../src/services/geo')
const { AMAP, GOOGLE } = await import('../src/config')
const { getApiUsage, reserveApiCall } = await import('../src/services/apiUsage')
const { wgs2gcj, gcj2wgs, distanceMeters } = await import('../src/utils/gcj02')

const GATE = { lat: 39.9087, lng: 116.3975 } // 天安门一带，公开景点
const TOWER = { lat: 35.6586, lng: 139.7454 }
const TAIPEI = { lat: 25.0336, lng: 121.5648 }
const gcj = (p: { lat: number; lng: number }) => wgs2gcj(p.lng, p.lat)

const realFetch = globalThis.fetch
let calls: { url: string; init: any }[] = []
let reply: { amap: unknown; google: unknown; status?: number }
globalThis.fetch = (async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  const google = String(url).includes('googleapis')
  return new Response(JSON.stringify(google ? reply.google : reply.amap), { status: google ? (reply.status ?? 200) : 200 })
}) as typeof fetch

const amapPoi = (name: string, p: { lat: number; lng: number }, cityname: unknown = '北京市') => ({ name, location: gcj(p).map((n) => n.toFixed(6)).join(','), cityname, pname: '北京市' })
const googlePlace = (name: string, latitude: number, longitude: number, parts: Record<string, string> = {}) => ({
  displayName: { text: name }, location: { latitude, longitude }, addressComponents: Object.entries(parts).map(([type, longText]) => ({ longText, types: [type, 'political'] })),
})
const used = (sku: string) => getApiUsage().filter((u) => u.sku === sku).reduce((n, u) => n + u.count, 0)
const near = (hit: { lat: number; lng: number }, p: { lat: number; lng: number }) => distanceMeters(hit.lat, hit.lng, p.lat, p.lng)

before(() => { prepareDB(); RETRY.delayMs = 0 })
beforeEach(() => {
  calls = []
  getUsageDB().exec('DELETE FROM api_usage')
  reply = { amap: { status: '1', pois: [] }, google: {} }
})
after(async () => { globalThis.fetch = realFetch; await home.cleanup() })

describe('坐标换算', () => {
  it('GCJ-02 换回 WGS-84 与正算互逆', () => {
    for (const p of [GATE, { lat: 22.54, lng: 114.05 }, { lat: 43.8, lng: 87.6 }]) {
      const [lng, lat] = gcj2wgs(...gcj(p))
      assert.ok(near({ lat, lng }, p) < 0.01)
    }
  })
})

it('附近与远处逐个判断地区；深港两侧同时出现时只换算内地坐标，历史原文重复读取不二次偏移', async () => {
  const hk = { lat: 22.51, lng: 114.07 }
  const mainland = { lat: 22.53, lng: 114.07 }
  const [lng, lat] = gcj(mainland)
  const others = [hk, { lat: 22.19, lng: 113.54 }, TAIPEI, TOWER]
  reply.google = { places: [
    googlePlace('甲', lat, lng), ...others.map((p, i) => googlePlace(String(i), p.lat, p.lng)),
    googlePlace('无坐标', 95, 200),
  ] }
  for (const kind of ['near', 'far'] as const) {
    const { candidates, raw } = await googleNearby(hk.lat, hk.lng, kind === 'near' ? 300 : 3000, kind)
    const expected = [mainland, ...others]
    for (const [i, p] of expected.entries()) {
      const c = candidates[i]
      assert.ok(near(c as typeof p, p) < 0.01)
      assert.equal(c.distance, Math.round(near(p, hk)))
      assert.equal(c.rank, i)
    }
    assert.equal(candidates.at(-1)?.lat, undefined)
    assert.equal(candidates.at(-1)?.distance, undefined)
    const stored = candidates.map(c => ({ ...c }))
    Object.assign(stored[0], { lat, lng, distance: 0 })
    for (let n = 0; n < 2; n++) {
      restoreCandidatePoints(stored, raw, hk.lat, hk.lng)
      assert.deepEqual(stored, candidates)
    }
  }
})

describe('按名字搜', () => {
  it('中国大陆用高德、其他地区用 Google，都换成 WGS-84，带城市', async () => {
    const [mLng, mLat] = gcj(GATE)
    reply = {
      amap: { status: '1', pois: [amapPoi('天安门', GATE), amapPoi('直辖市', GATE, []), { name: '没有坐标', location: [] }, { ...amapPoi('台北', GATE), location: `${TAIPEI.lng},${TAIPEI.lat}` }] },
      google: { places: [googlePlace('东京塔', TOWER.lat, TOWER.lng, { locality: '东京', country: '日本' }), googlePlace('天安门', mLat, mLng), googlePlace('台北 101', TAIPEI.lat, TAIPEI.lng, { administrative_area_level_1: '台北市', country: '台湾' }), googlePlace('钟楼', 22.2937, 114.1695, { administrative_area_level_1: '九龍', country: '香港' }), {}] },
    }
    const first = await searchPlaces(' 天安门 ', 'amap')
    assert.equal(calls.length, 1)
    assert.ok(!calls[0].url.includes('googleapis'))
    assert.deepEqual(first.results.map(r => r.provider), ['amap', 'amap'])
    const { results: hits, warnings } = await searchPlaces(' 天安门 ', 'google')
    assert.ok(near(hits[1], GATE) < 1)
    const results = [...first.results, ...hits]
    assert.deepEqual(warnings, [])
    assert.deepEqual(results.map((r) => [r.name, r.city, r.country, r.provider]), [
      ['天安门', '北京市', '中国', 'amap'], ['直辖市', '北京市', '中国', 'amap'], ['东京塔', '东京', '日本', 'google'], ['天安门', null, null, 'google'], ['台北 101', '台北市', '台湾', 'google'], ['钟楼', '香港', '香港', 'google'],
    ])
    assert.ok(near(results[0], GATE) < 1)
    assert.deepEqual([results[4].lat, results[4].lng], [TAIPEI.lat, TAIPEI.lng], '港澳台本来就是 WGS-84，不换算')
    assert.equal(calls.length, 2)
    const g = calls.find((c) => c.url.includes('googleapis'))!
    assert.match(g.url, /places:searchText$/)
    assert.equal(g.init.headers['X-Goog-FieldMask'], 'places.displayName,places.location,places.addressComponents')
    assert.equal(JSON.parse(g.init.body).textQuery, '天安门')
    assert.deepEqual([used('search'), used('text_search_pro'), used('nearby_pro')], [1, 1, 0])
  })

  it('没配密钥的那家跳过；只有 Google 时中国大陆的结果也留着并换算', async () => {
    const amapCfg = AMAP as any
    const key = amapCfg.KEY
    amapCfg.KEY = ''
    try {
      const [mLng, mLat] = gcj(GATE)
      reply.google = { places: [googlePlace('天安门', mLat, mLng, { locality: '北京市', country: '中国' })] }
      const { results } = await searchPlaces('天安门')
      assert.equal(calls.length, 1)
      assert.ok(near(results[0], GATE) < 1)
    } finally {
      amapCfg.KEY = key
    }
  })

  it('只配置高德时直接用高德，两家都没有时保留配置提示，不发请求', async () => {
    const google = GOOGLE as any
    const amap = AMAP as any
    const old = [google.KEYS, amap.KEY]
    try {
      google.KEYS = []
      assert.deepEqual(searchOptions(TOWER.lat, TOWER.lng), { amap: true, google: false, provider: 'amap' })
      await searchPlaces('湖心')
      assert.equal(calls.length, 1)
      assert.ok(!calls[0].url.includes('googleapis'))
      amap.KEY = ''
      await assert.rejects(searchPlaces('湖心'), /尚未配置高德地图或 Google Places/)
      assert.equal(calls.length, 1)
    } finally {
      google.KEYS = old[0]
      amap.KEY = old[1]
    }
  })

  it('服务商出错不转用另一家，也不泄露密钥', async () => {
    reply = { amap: { status: '1', pois: [amapPoi('天安门', GATE)] }, google: { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, status: 400 }
    await assert.rejects(searchPlaces('天安门', 'google'), (e: any) => e.status === 502 && !/test-/.test(e.message))
    assert.ok(calls.every(c => c.url.includes('googleapis')))
    reply.amap = { status: '0', infocode: '10001' }
    await assert.rejects(searchPlaces('天安门', 'amap'), (e: any) => e.status === 502 && !/test-/.test(e.message))
  })

  it('本月额度用完就不再请求；Google 的上限是 4800', async () => {
    reserveApiCall('google', 'text_search_pro')
    getUsageDB().exec('UPDATE api_usage SET count = 4800')
    reply.amap = { status: '1', pois: [amapPoi('天安门', GATE)] }
    await assert.rejects(searchPlaces('天安门', 'google'), /Google Places 本月的额度已用完/)
    assert.equal(calls.length, 0)
  })

  it('默认按地图位置选一家，港澳台和无坐标用 Google', async () => {
    assert.equal(searchOptions(GATE.lat, GATE.lng).provider, 'amap')
    for (const p of [TAIPEI, TOWER, { lat: 22.2937, lng: 114.1695 }, { lat: 22.19, lng: 113.54 }]) {
      assert.equal(searchOptions(p.lat, p.lng).provider, 'google')
    }
    assert.equal(searchOptions().provider, 'google')
    await assert.rejects(searchPlaces('湖心', 'unknown'), (e: any) => e.status === 400)
    assert.equal(calls.length, 0)
  })

  it('空的、太长的不请求', async () => {
    for (const q of ['', '  ', 'x'.repeat(61), null]) await assert.rejects(searchPlaces(q), (e: any) => e.status === 400)
    assert.equal(calls.length, 0)
  })
})
