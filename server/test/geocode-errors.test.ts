import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import type { AddressInfo } from 'node:net'
import { createPinia } from 'pinia'
import { usePhotosStore } from '../../web/src/stores/photos'
import { lastLookupError } from '../../web/src/components/gallery/place/placeText'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库路径才会指向临时目录
const { getDB, getUsageDB, prepareDB } = await import('../src/db')
const { RETRY } = await import('../src/services/geo')
const { amapError, googleError, mapboxError, httpError, noKeyError, groupGeocodeError } = await import('../src/services/geoErrors')
const { geocodeGroup, geocodePendingGroups, fetchFarCandidates, getPlaceGroup } = await import('../src/services/places')
const { placesRouter } = await import('../src/routes/places')
const { startLibraryGeocode } = await import('../src/services/libraries')
const { getTask } = await import('../src/services/tasks')
const { setApiKey } = await import('../src/services/apiKeys')
const { getApiUsage, reserveForKey } = await import('../src/services/apiUsage')
const { configRouter } = await import('../src/routes/config')
const { default: express } = await import('express')

prepareDB()
const db = getDB()
RETRY.delayMs = 0

// 假密钥：任何报错、数据库、接口返回、日志里都不该出现
const KEYS = { amap: 'SECRET-amap-key', secret: 'SECRET-amap-sig', mapbox: 'SECRET-mapbox-token', google: 'SECRET-google-a', google2: 'SECRET-google-b' }

// ---- 假的地图服务 ----
type Service = 'amap' | 'mapbox' | 'google'
type Reply = 'ok' | 'network' | 'timeout' | { status?: number; body: unknown }
type Call = { service: Service; key: string }
const calls: Call[] = []
let reply: (c: Call) => Reply = () => 'ok'

const OK_BODY: Record<Service, unknown> = {
  amap: { status: '1', regeocode: { addressComponent: { city: '深圳市', district: '罗湖区' }, aois: [], pois: [] }, pois: [] },
  mapbox: { features: [{ properties: { feature_type: 'locality', name: '中西区', context: { place: { name: '香港' } } } }] },
  google: { places: [{ id: 'g1', displayName: { text: '测试景点' } }] },
}

const realFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input)
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init)
  const service: Service = url.includes('amap.com') ? 'amap' : url.includes('mapbox.com') ? 'mapbox' : 'google'
  const key = service === 'google' ? init.headers['X-Goog-Api-Key'] : new URL(url).searchParams.get(service === 'amap' ? 'key' : 'access_token')!
  calls.push({ service, key })
  const r = reply({ service, key })
  // 真实的 fetch 报错可能带网址（含密钥）
  if (r === 'network') throw new TypeError(`fetch failed: ${url} ${key}`)
  if (r === 'timeout') throw new DOMException(`timed out: ${url}`, 'TimeoutError')
  if (r === 'ok') return new Response(JSON.stringify(OK_BODY[service]), { status: 200 })
  return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 })
}) as typeof fetch

const logs: string[] = []
const realWarn = console.warn
console.warn = (...a: unknown[]) => void logs.push(a.join(' '))

const amapFail = (infocode: string): Reply => ({ body: { status: '0', info: 'X', infocode } })
const googleFail = (status: number, reason?: string, metadata?: Record<string, string>): Reply => ({
  status,
  body: { error: { code: status, message: `bad key ${KEYS.google}`, status: status === 400 ? 'INVALID_ARGUMENT' : 'X', details: reason ? [{ reason, metadata }] : [] } },
})
const mapboxFail = (status: number): Reply => ({ status, body: { message: `nope ${KEYS.mapbox}` } })

const CN: [number, number] = [22.5345, 114.1121]
const HK: [number, number] = [22.2819, 114.1582]
let photoSeq = 0
function addGroups([lat, lng]: [number, number], n: number): number[] {
  return Array.from({ length: n }, () => {
    const id = Number(db.prepare('INSERT INTO place_groups (lat, lng, anchorLat, anchorLng) VALUES (?, ?, ?, ?)').run(lat, lng, lat, lng).lastInsertRowid)
    db.prepare('INSERT INTO photos (id, latitude, longitude, placeGroupId) VALUES (?, ?, ?, ?)').run(`p${++photoSeq}`, lat, lng, id)
    return id
  })
}
const group = (id: number) => db.prepare('SELECT * FROM place_groups WHERE id = ?').get(id) as any
const count = (s: Service) => calls.filter((c) => c.service === s).length
const usage = (provider: string, account = 'default') => getApiUsage().filter((r) => r.provider === provider && r.account === account).reduce((s, r) => s + r.count, 0)

async function runTask() {
  const id = startLibraryGeocode(null, 'fill')!.task!.id
  while (!['done', 'failed', 'cancelled'].includes(getTask(id)!.status)) await new Promise((r) => setTimeout(r, 5))
  return getTask(id)!
}

const noLeak = (value: unknown) => assert.doesNotMatch(JSON.stringify(value) ?? '', /SECRET/)

beforeEach(() => {
  db.exec('DELETE FROM photos; DELETE FROM place_groups; DELETE FROM place_raw')
  getUsageDB().exec('DELETE FROM api_usage; DELETE FROM api_keys')
  setApiKey('amap', 'default', KEYS.amap, KEYS.secret)
  setApiKey('mapbox', 'default', KEYS.mapbox)
  setApiKey('google', 'main', KEYS.google)
  calls.length = 0
  logs.length = 0
  reply = () => 'ok'
})

after(async () => {
  globalThis.fetch = realFetch
  console.warn = realWarn
  await home.cleanup()
})

describe('错误分类', () => {
  const kinds = (list: string[]) => list.map((c) => amapError({ status: '0', infocode: c }).kind)

  it('高德', () => {
    const key = ['10001', '10002', '10005', '10006', '10007', '10008', '10009', '10010', '10012', '10013', '10026', '10041', '40002']
    assert.deepEqual(new Set(kinds(key)), new Set(['key']))
    assert.deepEqual(new Set(kinds(['10003', '10044', '40000'])), new Set(['quota']))
    assert.deepEqual(new Set(kinds(['10004', '10014', '10015', '10016', '10017', '10019', '10020', '10021', '10029', '30001', '20003', '99999'])), new Set(['temporary']))
    assert.deepEqual(new Set(kinds(['10045', '40003', '20000', '20001', '20011', '20012', '20800'])), new Set(['item']))
    assert.match(amapError({ infocode: '10003' }).message, /今天.*明天重试/)
    assert.match(amapError({ infocode: '10009' }).message, /类型不符.*Web服务/)
    assert.match(amapError({ infocode: '10007' }).message, /签名/)
    for (const code of ['10045', '40003', '20011']) assert.equal(amapError({ infocode: code }).message, '高德地图将部分地点判定为境外，无法查询')
  })

  it('Google', () => {
    const of = (status: number, reason?: string, metadata?: Record<string, string>) => {
      const r = googleFail(status, reason, metadata) as { body: unknown }
      return googleError(status, JSON.stringify(r.body))
    }
    assert.equal(of(400, 'API_KEY_INVALID').kind, 'key')
    for (const reason of ['API_KEY_SERVICE_BLOCKED', 'API_KEY_IP_ADDRESS_BLOCKED', 'SERVICE_DISABLED', 'BILLING_DISABLED', 'CONSUMER_SUSPENDED'])
      assert.equal(of(403, reason).kind, 'key', reason)
    assert.match(of(403, 'SERVICE_DISABLED').message, /未启用 Places API/)
    assert.match(of(403, 'BILLING_DISABLED').message, /结算/)
    assert.equal(of(429, 'RATE_LIMIT_EXCEEDED', { quota_unit: '1/min/{project}' }).kind, 'temporary')
    assert.equal(of(429).kind, 'temporary')
    assert.match(of(429, 'RATE_LIMIT_EXCEEDED', { quota_limit: 'SearchNearbyRequestPerDayPerProject' }).message, /今天.*明天/)
    assert.equal(of(429, 'RESOURCE_QUOTA_EXCEEDED').kind, 'quota')
    assert.equal(of(400).kind, 'item')
    // 认不出的 403：不说成密钥无效，也不重试
    const unknown = of(403, 'ACCESS_DENIED')
    assert.equal(unknown.kind, 'temporary')
    assert.equal(unknown.retry, false)
    assert.doesNotMatch(unknown.message, /密钥无效/)
    assert.equal(googleError(503, '<html>').kind, 'temporary')
  })

  it('Mapbox', () => {
    assert.equal(mapboxError(401).kind, 'key')
    assert.equal(mapboxError(403).kind, 'key')
    assert.doesNotMatch(mapboxError(403).message, /密钥无效/)
    assert.equal(mapboxError(422).kind, 'item')
    assert.equal(mapboxError(429).kind, 'temporary')
    assert.equal(mapboxError(502).kind, 'temporary')
    assert.equal(httpError('amap', 500).kind, 'temporary')
  })
})

describe('密钥无效、额度用完：第一次被拒就停这一队', () => {
  const cases: [string, Service, Reply, RegExp][] = [
    ['高德密钥无效', 'amap', amapFail('10001'), /高德地图密钥无效，请到「接口与额度」检查密钥。剩余 2 个地点未查询/],
    ['高德当天额度用完', 'amap', amapFail('10003'), /高德地图今天的额度已用完，请明天重试/],
    ['Mapbox 密钥无效', 'mapbox', mapboxFail(401), /Mapbox 密钥无效/],
    ['Google 密钥无效', 'google', googleFail(400, 'API_KEY_INVALID'), /Google Places 密钥无效/],
    ['Google 超限', 'google', googleFail(429, 'RESOURCE_QUOTA_EXCEEDED'), /Google Places 本月的额度已用完，请下个月重试/],
  ]
  for (const [name, service, bad, message] of cases) {
    it(`${name}：只发 1 次，另一队查完`, async () => {
      const cn = addGroups(CN, 3)
      const hk = addGroups(HK, 3)
      reply = (c) => (c.service === service ? bad : 'ok')
      const task = await runTask()
      assert.equal(count(service), 1)
      assert.equal(task.status, 'done')
      assert.match(String(task.result!.reason), message)
      assert.match(String(task.result!.reason), /剩余 2 个地点未查询/)
      // 另一队全部查完；停下的队里没查的保持未完成、没有错误记录
      const [stopped, other] = service === 'amap' ? [cn, hk] : [hk, cn]
      assert.ok(other.every((id) => group(id).geocodedAt && !group(id).geocodeError))
      assert.ok(stopped.slice(1).every((id) => !group(id).geocodedAt && !group(id).geocodeError))
      noLeak([task, stopped.map(group), logs])
    })
  }

  it('Google 失败但 Mapbox 成功：区域名先写入、标记待重试', async () => {
    const [id] = addGroups(HK, 1)
    reply = (c) => (c.service === 'google' ? googleFail(400, 'API_KEY_INVALID') : 'ok')
    const task = await runTask()
    assert.equal(task.status, 'failed')
    assert.match(task.error!, /Google Places 密钥无效/)
    assert.equal(group(id).city, '香港')
    assert.equal(group(id).geocodedAt, null)
    assert.match(group(id).geocodeError, /密钥无效/)
  })

  it('没配 Google 密钥：Mapbox 照常给每个地点填区域名', async () => {
    getUsageDB().prepare("DELETE FROM api_keys WHERE provider = 'google'").run()
    const ids = addGroups(HK, 3)
    const r = await geocodePendingGroups()
    assert.equal(count('google'), 0)
    assert.equal(count('mapbox'), 3)
    assert.ok(ids.every((id) => group(id).city === '香港'))
    assert.equal(r.queues.google.stop, null)
  })

  it('两队都停且原因不同：两边都写明', async () => {
    addGroups(CN, 2)
    addGroups(HK, 2)
    reply = (c) => (c.service === 'amap' ? amapFail('10003') : c.service === 'mapbox' ? mapboxFail(401) : 'ok')
    const task = await runTask()
    assert.equal(task.status, 'failed')
    assert.match(task.error!, /中国大陆地点：高德地图今天的额度.*；其他地区地点：Mapbox 密钥无效/)
  })
})

describe('Google 多个账号', () => {
  beforeEach(() => setApiKey('google', 'spare', KEYS.google2))

  for (const [name, bad] of [
    ['密钥无效', googleFail(400, 'API_KEY_INVALID')],
    ['超限', googleFail(429, 'RESOURCE_QUOTA_EXCEEDED')],
  ] as [string, Reply][]) {
    it(`一个账号${name}：换另一个继续，不再反复试坏的`, async () => {
      const ids = addGroups(HK, 3)
      reply = (c) => (c.key === KEYS.google ? bad : 'ok')
      const r = await geocodePendingGroups()
      assert.equal(r.done, 3)
      assert.equal(calls.filter((c) => c.key === KEYS.google).length, 1)
      assert.ok(ids.every((id) => group(id).geocodedAt))
    })
  }

  it('都用不了才停', async () => {
    addGroups(HK, 3)
    reply = (c) => (c.service === 'google' ? googleFail(400, 'API_KEY_INVALID') : 'ok')
    const r = await geocodePendingGroups()
    assert.equal(count('google'), 2)
    assert.equal(count('mapbox'), 1)
    assert.match(r.queues.google.stop!.message, /密钥无效（账号 (main|spare)）/)
  })
})

describe('临时故障', () => {
  const temporary: [string, Reply][] = [
    ['断网', 'network'],
    ['超时', 'timeout'],
    ['请求太快', amapFail('10021')],
    ['服务故障', { status: 503, body: '' }],
  ]
  for (const [name, bad] of temporary) {
    it(`${name}：每个地点试 3 次`, async () => {
      const [id] = addGroups(CN, 1)
      reply = () => bad
      const r = await geocodeGroup(id)
      assert.equal(r.ok, false)
      assert.equal(count('amap'), 3)
      assert.equal(usage('amap'), 3)
      noLeak([r, group(id)])
    })
  }

  it('Mapbox 的临时故障也试 3 次', async () => {
    const [id] = addGroups(HK, 1)
    reply = () => 'network'
    assert.match((await geocodeGroup(id)).error!, /无法连接 Mapbox，请检查网络后重试/)
    assert.equal(count('mapbox'), 3)
  })

  it('连续 5 个地点失败就停这一队，另一队查完', async () => {
    addGroups(CN, 8)
    const hk = addGroups(HK, 8)
    reply = (c) => (c.service === 'amap' ? 'network' : 'ok')
    const task = await runTask()
    assert.equal(count('amap'), 15)
    assert.match(String(task.result!.reason), /^无法连接高德地图，请检查网络后重试。剩余 3 个地点未查询$/)
    assert.equal(task.result!.done, 8)
    assert.ok(hk.every((id) => group(id).geocodedAt))
  })

  it('中间有一个成功就重新计数', async () => {
    addGroups(CN, 10)
    let n = 0
    reply = () => (n++ === 12 ? 'ok' : 'network') // 前 4 个地点失败（12 次），第 5 个成功
    const r = await geocodePendingGroups()
    assert.equal(r.done, 1)
    assert.equal(r.failed, 9)
    assert.equal(r.queues.amap.failed, 9)
    assert.equal(r.queues.amap.stop!.kind, 'temporary')
    assert.equal(count('amap'), 12 + 1 + 15) // 成功后又数满 5 个才停
  })

  it('只和某个地点有关的失败不停队', async () => {
    addGroups(CN, 8)
    reply = () => amapFail('20000')
    const task = await runTask()
    assert.equal(count('amap'), 8)
    assert.equal(task.status, 'failed')
    assert.match(task.error!, /无法处理部分地点的请求（错误码 20000）$/)
  })

  it('只失败一部分时结果里带原因', async () => {
    addGroups(CN, 3)
    let n = 0
    reply = () => (n++ === 1 ? amapFail('20000') : 'ok')
    const task = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual([task.result!.done, task.result!.failed], [2, 1])
    assert.match(String(task.result!.reason), /错误码 20000/)
  })
})

describe('高德算作境外的地点（10045）', () => {
  it('只算这一个失败：不重试、不停队，下一次补全也不被它挡住', async () => {
    const [abroad, ...rest] = addGroups(CN, 8)
    let first = true
    reply = () => {
      if (!first) return 'ok'
      first = false
      return amapFail('10045')
    }
    const task = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual([task.result!.done, task.result!.failed, task.result!.quotaExceeded], [7, 1, false])
    assert.equal(task.result!.reason, '高德地图将部分地点判定为境外，无法查询')
    assert.equal(count('amap'), 8)
    assert.ok(rest.every((id) => group(id).geocodedAt))
    assert.equal(group(abroad).geocodedAt, null)

    // 下一次补全：它还是最先查到，仍然失败，新来的内地地点照常查
    const added = addGroups(CN, 3)
    calls.length = 0
    let n = 0
    reply = () => (n++ === 0 ? amapFail('10045') : 'ok')
    const again = await runTask()
    assert.deepEqual([again.status, again.result!.done, again.result!.failed], ['done', 3, 1])
    assert.equal(count('amap'), 4)
    assert.ok(added.every((id) => group(id).geocodedAt))
  })

  it('这一轮只有它时，运行中新增的地点仍接着查', async () => {
    addGroups(CN, 1)
    let added: number[] = []
    reply = () => {
      if (added.length) return 'ok'
      added = addGroups(CN, 2)
      return amapFail('10045')
    }
    const task = await runTask()
    assert.deepEqual([task.status, task.result!.done, task.result!.failed], ['done', 2, 1])
    assert.ok(added.every((id) => group(id).geocodedAt))
  })

  it('连续很多个也不停队', async () => {
    addGroups(CN, 7)
    reply = () => amapFail('10045')
    const r = await geocodePendingGroups()
    assert.equal(r.queues.amap.stop, null)
    assert.equal(count('amap'), 7)
  })
})

describe('地点窗口里的上次查询失败原因', () => {
  it('现有库中的密钥、权限与项目问题分别提示，双语均不带账号、错误码和原始响应', () => {
    const cases = [
      ['10001', '密钥无效', 'invalid API key'],
      ['10002', '无权使用', 'lacks permission'],
      ['10005', 'IP 白名单', 'allowlist'],
      ['10006', '域名无效', 'invalid domain'],
      ['10007', '数字签名', 'signature'],
      ['10008', '安全码', 'security code'],
      ['10009', 'Web服务', 'Web Service'],
      ['10010', '封停本机 IP', 'IP address blocked'],
      ['10012', '无权使用', 'lacks permission'],
      ['10013', '已被删除', 'deleted'],
      ['10026', '账号已被封禁', 'account suspended'],
      ['10041', '权限已过期', 'access expired'],
      ['40002', '服务已到期', 'subscription expired'],
      ['API_KEY_SERVICE_BLOCKED', '不允许调用', 'exclude Places API'],
      ['API_KEY_IP_ADDRESS_BLOCKED', '应用限制', 'application restrictions'],
      ['SERVICE_DISABLED', '未启用 Places API', 'not enabled for this project'],
      ['BILLING_DISABLED', '未启用结算', 'billing not enabled'],
      ['CONSUMER_SUSPENDED', '项目已被停用', 'project suspended'],
      ['CONSUMER_INVALID', '项目不可用', 'project unavailable'],
      ['USER_PROJECT_DENIED', '项目不可用', 'project unavailable'],
    ]
    for (const [code, zh, en] of cases) {
      const e = /^\d/.test(code) ? amapError({ infocode: code }) :
        googleError(403, JSON.stringify({ error: { message: 'SECRET', details: [{ reason: code }] } }))
      const safe = groupGeocodeError(e.problem + '（账号 SECRET），' + e.action)
      const group = { incomplete: true, ...safe }
      const cn = lastLookupError(group, false)
      const english = lastLookupError(group, true)
      assert.ok(cn.includes(zh) && english.includes(en), code)
      assert.doesNotMatch(english, /\p{Script=Han}/u)
      assert.doesNotMatch(JSON.stringify([safe, cn, english]), /SECRET|https?:|\d{5}/)
    }
    assert.equal(lastLookupError({ incomplete: true, ...groupGeocodeError(noKeyError('amap').message) }, true), 'Last lookup failed: Amap API key missing')
  })

  it('重新打开、重试、部分成功与成功：同一组只显示最新失败，候选跟着更新', async (t) => {
    const [cn] = addGroups(CN, 1)
    const [hk] = addGroups(HK, 1)
    const app = express()
    app.use('/api/places', placesRouter)
    const server = app.listen(0, '127.0.0.1')
    t.after(() => { server.close() })
    await new Promise((resolve) => server.once('listening', resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const mockServices = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
      if (!url.startsWith('/api/')) return mockServices(url, init)
      const res = await realFetch(origin + url, init)
      noLeak(await res.clone().json())
      return res
    })
    const store = usePhotosStore(createPinia())
    const read = (id: number) => store.fetchPlaceGroup(id)
    const retry = (id: number) => store.regeocodePlaceGroup(id)
    assert.equal(lastLookupError(await read(cn), false), '')
    assert.equal((await retry(cn)).incomplete, false)
    reply = () => amapFail('10003')
    const failed = await retry(cn)
    assert.ok(failed.geocodedAt && failed.incomplete)
    assert.equal(lastLookupError(failed, false), '上次获取失败：高德地图当天的额度已用完')
    assert.equal(lastLookupError(await read(cn), true), 'Last lookup failed: Amap daily quota exhausted')
    assert.equal(lastLookupError(await read(hk), false), '')
    reply = c => c.service === 'google' ? googleFail(403, 'BILLING_DISABLED') : 'ok'
    const response = await realFetch(origin + '/api/places/groups/' + hk + '/regeocode', { method: 'POST' })
    assert.equal(response.status, 502)
    const payload = await response.json()
    noLeak(payload)
    assert.equal(payload.error, payload.group.geocodeError)
    assert.equal(payload.group.geocodeFailure, 'google.billing')
    assert.equal(payload.group.incomplete, true)
    assert.ok(payload.group.candidates.some((c: { source: string }) => c.source === 'area'))
    assert.equal(lastLookupError(payload.group, false), '上次获取失败：Google Places 项目未启用结算')
    reply = c => c.service === 'google' ? googleFail(429, 'RESOURCE_QUOTA_EXCEEDED') : 'ok'
    const partial = await retry(hk)
    assert.equal(partial.city, '香港')
    assert.ok(partial.candidates.some(c => c.source === 'area'))
    assert.equal(lastLookupError(await read(hk), false), '上次获取失败：Google Places 当月的额度已用完')
    reply = () => mapboxFail(503)
    const next = await retry(hk)
    assert.equal(next.provider, 'google')
    assert.equal(lastLookupError(next, true), 'Last lookup failed: Mapbox service unavailable')
    assert.equal((await read(cn)).geocodeFailure, 'amap.day')
    reply = () => 'ok'
    assert.equal(lastLookupError(await retry(hk), false), '')
    const done = await read(hk)
    assert.equal(done.incomplete, false)
    assert.equal(done.geocodeError, null)
    assert.equal(done.geocodeFailure, null)
    assert.equal(lastLookupError({ ...failed, incomplete: false }, false), '')
  })

  it('空原因不误报，未知旧消息、账号和非本地文案不进入提示', () => {
    const [id] = addGroups(HK, 1)
    function detail(message: string) {
      db.prepare('UPDATE place_groups SET geocodeError = ? WHERE id = ?').run(message, id)
      const g = getPlaceGroup(id)!
      noLeak(g)
      return g
    }
    assert.equal(lastLookupError(detail('  '), false), '')
    const key = googleError(401, '{}')
    assert.equal(lastLookupError(detail(`${key.problem}（账号 SECRET），${key.action}`), false), '上次获取失败：Google Places 密钥无效')
    const unknown = detail(`${key.message} https://example.invalid/SECRET?point=1,2`)
    assert.equal(unknown.geocodeError, '获取失败')
    assert.equal(lastLookupError(unknown, false), '上次获取失败')
    assert.equal(lastLookupError({ ...unknown, geocodeFailure: 'SECRET.__proto__' }, true), 'Last lookup failed')
    assert.equal(lastLookupError({ ...unknown, geocodeFailure: 'amap.day.SECRET' }, false), '上次获取失败')
    assert.equal(lastLookupError(detail(amapError({ infocode: '20001' }).message), false), '上次获取失败：高德地图无法查询该地点')
  })

  it('代理报错或组不匹配时不把响应当成地点组或错误文案', async (t) => {
    const store = usePhotosStore(createPinia())
    for (const group of [null, { id: 2, incomplete: true, candidates: [] }]) {
      t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'SECRET', group }, { status: 502 }))
      await assert.rejects(store.regeocodePlaceGroup(1), { message: '获取失败' })
      t.mock.restoreAll()
    }
  })
})

describe('远处景点', () => {
  it('失败提示是中文原因，不带密钥', async () => {
    const [id] = addGroups(CN, 1)
    await geocodeGroup(id)
    reply = () => amapFail('10003')
    const r = await fetchFarCandidates(id)
    assert.deepEqual(r, { ok: false, quota: true, error: '高德地图的地点搜索额度已用完，请到高德开放平台控制台检查' })
  })
})

describe('保存密钥时的检查', () => {
  async function save(provider: string, body: Record<string, string>) {
    const app = express()
    app.use(express.json())
    app.use('/api/config', configRouter)
    const server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    try {
      const res = await realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/config/api-keys/${provider}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: res.status, data: (await res.json()) as any }
    } finally {
      server.close()
    }
  }
  const stored = (provider: string, account = 'default') => (getUsageDB().prepare('SELECT key FROM api_keys WHERE provider=? AND account=?').get(provider, account) as any)?.key

  const providers: [Service, Record<string, string>, Reply, string][] = [
    ['amap', { key: 'SECRET-new-amap' }, amapFail('10001'), 'default'],
    ['mapbox', { key: 'SECRET-new-mapbox' }, mapboxFail(401), 'default'],
    ['google', { key: 'SECRET-new-google', account: 'second' }, googleFail(400, 'API_KEY_INVALID'), 'second'],
  ]
  for (const [provider, body, bad, account] of providers) {
    it(`${provider}：能用、不能用、没法确认`, async () => {
      for (const [r, status, message] of [
        ['ok', 'ok', /^已保存，密钥可以使用$/],
        [bad, 'rejected', /^已保存，但密钥无法使用：.*密钥无效，请检查后重新保存$/],
        ['network', 'unknown', /^已保存，未能检查密钥：无法连接/],
        ['timeout', 'unknown', /^已保存，未能检查密钥：连接.*超时$/],
      ] as [Reply, string, RegExp][]) {
        calls.length = 0
        getUsageDB().exec('DELETE FROM api_usage')
        reply = () => r
        const res = await save(provider, body)
        assert.equal(res.status, 200)
        assert.equal(res.data.check.status, status)
        assert.match(res.data.check.message, message)
        assert.deepEqual(calls, [{ service: provider, key: body.key }], '只试 1 次，且用刚保存的那一个')
        assert.equal(usage(provider, account), 1)
        assert.equal(stored(provider, account), body.key, '用不了也照样保存')
        noLeak(res.data)
      }
    })
  }

  it('本地额度已满：不发请求，如实说没能检查', async () => {
    for (let i = 0; i < 4500; i++) reserveForKey('amap', 'regeo', 'default', KEYS.amap)
    const res = await save('amap', { key: 'SECRET-new-amap' })
    assert.equal(res.data.check.status, 'unknown')
    assert.match(res.data.check.message, /未能检查密钥：高德地图今天的额度已用完/)
    assert.equal(calls.length, 0)
  })
})
