import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库路径才会指向临时目录
const { getDB, getUsageDB, prepareDB } = await import('../src/db')
const { resolveApiLimits } = await import('../src/config')
const { setApiKey } = await import('../src/services/apiKeys')
const { reserveApiCall, getApiUsageWithReset, fingerprint, QuotaExceededError } = await import('../src/services/apiUsage')
const { geocodeGroup, fetchFarCandidates } = await import('../src/services/places')

prepareDB()
const db = getDB()
const KEY = 'test-amap-key'
const FP = fingerprint(KEY)

// 假的高德：不发真实请求
let calls = 0
let failCode = ''
const realFetch = globalThis.fetch
globalThis.fetch = (async () => {
  calls++
  const body = failCode
    ? { status: '0', infocode: failCode }
    : { status: '1', regeocode: { addressComponent: { city: '深圳市', district: '罗湖区' }, aois: [], pois: [] }, pois: [] }
  return new Response(JSON.stringify(body))
}) as typeof fetch

const at = (iso: string) => mock.timers.setTime(Date.parse(iso))
const item = (sku: string) => getApiUsageWithReset().find((r) => r.provider === 'amap' && r.sku === sku)!
const addUsage = (sku: string, period: string, count: number, fp = FP, account = 'default') =>
  getUsageDB().prepare('INSERT INTO api_usage (provider, account, keyFingerprint, sku, period, count) VALUES (?, ?, ?, ?, ?, ?)').run('amap', account, fp, sku, period, count)

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T04:00:00Z') })
  db.exec('DELETE FROM photos; DELETE FROM place_groups; DELETE FROM place_raw')
  getUsageDB().exec('DELETE FROM api_usage; DELETE FROM api_keys')
  setApiKey('amap', 'default', KEY)
  calls = 0
  failCode = ''
})
afterEach(() => mock.timers.reset())
after(async () => {
  globalThis.fetch = realFetch
  await home.cleanup()
})

describe('高德地点搜索按北京时间的自然月计', () => {
  it('同一个月里过了北京时间零点继续累计；逆地理编码每天重新计', () => {
    at('2026-12-23T15:59:59Z') // 北京 23 日 23:59:59
    reserveApiCall('amap', 'search')
    reserveApiCall('amap', 'regeo')
    at('2026-12-23T16:00:00Z') // 北京 24 日 00:00
    reserveApiCall('amap', 'search')
    assert.equal(item('search').count, 2)
    assert.equal(item('regeo').count, 0)
  })

  it('跨月以北京时间零点为界，不是 UTC', () => {
    at('2026-12-31T15:59:59Z') // 北京 12 月 31 日 23:59:59
    addUsage('search', '2026-12', 4500)
    assert.throws(() => reserveApiCall('amap', 'search'), (e) => e instanceof QuotaExceededError && e.period === 'month')
    at('2026-12-31T16:00:00Z') // 北京 1 月 1 日 00:00，UTC 还是 12 月
    reserveApiCall('amap', 'search')
    const r = item('search')
    assert.deepEqual([r.period, r.count, r.limit], ['2027-01', 1, 4500])
  })

  it('设置页拿到的周期和重置时间', () => {
    const s = item('search')
    assert.deepEqual([s.period, s.periodType, s.resetsAt], ['2026-12', 'month', '2026-12-31T16:00:00.000Z'])
    const r = item('regeo')
    assert.deepEqual([r.period, r.periodType, r.resetsAt, r.limit], ['2026-12-23', 'day', '2026-12-23T16:00:00.000Z', 4500])
  })
})

describe('升级前的每日计数', () => {
  it('当月的算进月用量，别的月和别的计费项不算', () => {
    addUsage('place_around', '2026-11-30', 1000)
    addUsage('place_around', '2026-12-01', 30)
    addUsage('place_around', '2026-12-23', 12)
    addUsage('regeo', '2026-12-22', 500)
    assert.equal(item('search').count, 42)
    reserveApiCall('amap', 'search')
    assert.equal(item('search').count, 43)
    at('2026-12-31T16:00:00Z')
    assert.equal(item('search').count, 0)
  })

  it('同账号换过密钥也合并；别的账号不算；到 4500 就停', () => {
    addUsage('place_around', '2026-12-01', 4000, 'old-key')
    addUsage('place_around', '2026-12-02', 9999, 'other', 'someone-else')
    addUsage('search', '2026-12', 499)
    reserveApiCall('amap', 'search')
    assert.throws(() => reserveApiCall('amap', 'search'), QuotaExceededError)
  })
})

describe('地点搜索额度用完', () => {
  async function addGroup() {
    const id = Number(db.prepare('INSERT INTO place_groups (lat, lng, anchorLat, anchorLng) VALUES (22.5345, 114.1121, 22.5345, 114.1121)').run().lastInsertRowid)
    db.prepare('INSERT INTO photos (id, latitude, longitude, placeGroupId) VALUES (?, 22.5345, 114.1121, ?)').run(`p${id}`, id)
    return id
  }

  it('按月提示，不发请求；查询地名照常', async () => {
    addUsage('search', '2026-12', 4500)
    const id = await addGroup()
    assert.equal((await geocodeGroup(id)).ok, true)
    assert.equal(calls, 1)
    assert.deepEqual(await fetchFarCandidates(id), { ok: false, quota: true, error: '高德地图本月的地点搜索额度已用完，请下个月重试' })
    assert.equal(calls, 1)
    at('2026-12-31T16:00:00Z')
    assert.equal((await fetchFarCandidates(id)).ok, true)
    assert.equal(item('search').count, 1)
  })

  it('逆地理编码用完仍按天提示', async () => {
    addUsage('regeo', '2026-12-23', 4500)
    assert.equal((await geocodeGroup(await addGroup())).error, '高德地图今天的额度已用完，请明天重试')
    assert.equal(calls, 0)
  })
})

describe('限额的环境变量', () => {
  const resolve = (env: NodeJS.ProcessEnv) => {
    const warnings: string[] = []
    return { limits: resolveApiLimits(env, (m) => warnings.push(m)), warnings }
  }

  it('旧的每日变量不沿用，只提示', () => {
    const { limits, warnings } = resolve({ AMAP_AROUND_DAILY_LIMIT: '9000' })
    assert.equal(limits.AMAP_SEARCH, 4500)
    assert.equal(limits.AMAP_REGEO, 4500)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /AMAP_SEARCH_MONTHLY_LIMIT/)
  })

  it('新的每月变量生效；没设旧变量不提示', () => {
    const { limits, warnings } = resolve({ AMAP_SEARCH_MONTHLY_LIMIT: '1000' })
    assert.equal(limits.AMAP_SEARCH, 1000)
    assert.deepEqual(warnings, [])
  })
})
