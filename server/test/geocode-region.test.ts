import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库路径才会指向临时目录
const { getDB, getUsageDB, prepareDB } = await import('../src/db')
const { regionCode, usesAmap } = await import('../src/services/region')
const { geocodePlace } = await import('../src/services/geo')
const { geocodePendingGroups, fetchFarCandidates } = await import('../src/services/places')
const { startLibraryGeocode, estimateLibraryGeocode } = await import('../src/services/libraries')
const { cancelTask, getTask, onTaskChange } = await import('../src/services/tasks')
const { setApiKey } = await import('../src/services/apiKeys')
const { reserveApiCall } = await import('../src/services/apiUsage')

prepareDB()
const db = getDB()

// ---- 假的地图服务：所有 fetch 都不出网 ----
type Service = 'amap' | 'mapbox' | 'google'
type Call = { service: Service; url: string }
const calls: Call[] = []
const inflight = { amap: 0, overseas: 0 }
const peak = { amap: 0, overseas: 0, both: 0 }
let fail: Partial<Record<Service, boolean | number>> = {}
let onCall: ((c: Call) => void | Promise<void>) | null = null

const realFetch = globalThis.fetch
globalThis.fetch = (async (input: any) => {
  const url = String(input)
  const service: Service = url.includes('amap.com') ? 'amap' : url.includes('mapbox.com') ? 'mapbox' : 'google'
  const lane = service === 'amap' ? 'amap' : 'overseas'
  calls.push({ service, url })
  inflight[lane]++
  peak[lane] = Math.max(peak[lane], inflight[lane])
  if (inflight.amap && inflight.overseas) peak.both++
  try {
    await onCall?.({ service, url })
    await new Promise((r) => setTimeout(r, 5))
    // Mapbox 只试一次；Google 的 400 不重试；高德用非 200 会重试，测试里只在需要时用
    if (fail[service]) return new Response('{}', { status: fail[service] === true ? 400 : Number(fail[service]) })
    const body =
      service === 'amap'
        ? { status: '1', regeocode: { addressComponent: { city: '深圳市', district: '罗湖区' }, aois: [], pois: [] }, pois: [] }
        : service === 'mapbox'
          ? { features: [{ properties: { feature_type: 'locality', name: '中西区', context: { place: { name: '香港' }, country: { name: '香港' } } } }] }
          : { places: [{ id: 'g1', displayName: { text: '测试景点' } }] }
    return new Response(JSON.stringify(body), { status: 200 })
  } finally {
    inflight[lane]--
  }
}) as typeof fetch

const CN: [number, number] = [22.5345, 114.1121] // 深圳站
const HK: [number, number] = [22.2819, 114.1582] // 中环

let photoSeq = 0
function addGroup([lat, lng]: [number, number]): number {
  const id = Number(db.prepare('INSERT INTO place_groups (lat, lng, anchorLat, anchorLng) VALUES (?, ?, ?, ?)').run(lat, lng, lat, lng).lastInsertRowid)
  db.prepare('INSERT INTO photos (id, latitude, longitude, placeGroupId) VALUES (?, ?, ?, ?)').run(`p${++photoSeq}`, lat, lng, id)
  return id
}
const group = (id: number) => db.prepare('SELECT * FROM place_groups WHERE id = ?').get(id) as any
const count = (s: Service) => calls.filter((c) => c.service === s).length

/** 把某个服务本周期的用量改到只剩 left 次 */
function leaveQuota(provider: 'amap' | 'mapbox', sku: string, left: number) {
  const limit = provider === 'amap' ? 4500 : 95000
  reserveApiCall(provider, sku)
  getUsageDB().prepare('UPDATE api_usage SET count = ? WHERE provider = ? AND sku = ?').run(limit - left, provider, sku)
}

async function runTask() {
  const r = startLibraryGeocode(null, 'fill')!
  const id = r.task!.id
  const progress: { processed: number; total: number }[] = []
  const off = onTaskChange((t) => t.id === id && progress.push({ processed: t.processed, total: t.total }))
  while (!['done', 'failed', 'cancelled'].includes(getTask(id)!.status)) await new Promise((res) => setTimeout(res, 10))
  off()
  return { task: getTask(id)!, progress }
}

beforeEach(() => {
  db.exec('DELETE FROM photos; DELETE FROM place_groups; DELETE FROM place_raw')
  getUsageDB().exec('DELETE FROM api_usage; DELETE FROM api_keys')
  setApiKey('amap', 'default', 'fake-amap')
  setApiKey('mapbox', 'default', 'fake-mapbox')
  setApiKey('google', 'test', 'fake-google')
  calls.length = 0
  peak.amap = peak.overseas = peak.both = 0
  fail = {}
  onCall = null
})

after(async () => {
  globalThis.fetch = realFetch
  await home.cleanup()
})

describe('按坐标选地图服务', () => {
  const cases: [string, number, number, string][] = [
    ['中环', 22.2819, 114.1582, 'HK'],
    ['沙田', 22.3813, 114.188, 'HK'],
    ['香港机场', 22.308, 113.9185, 'HK'],
    ['落马洲', 22.508, 114.069, 'HK'],
    ['大三巴', 22.1975, 113.5409, 'MO'],
    ['路环黑沙', 22.118, 113.57, 'MO'],
    ['台北', 25.033, 121.5654, 'TW'],
    ['广州', 23.1, 113.32, 'CN'],
    ['深圳站', 22.5345, 114.1121, 'CN'],
    ['福田口岸', 22.5184, 114.0641, 'CN'],
    ['蛇口', 22.482, 113.915, 'CN'],
    ['沙头角（深圳侧）', 22.556, 114.229, 'CN'],
    ['拱北口岸', 22.22, 113.5493, 'CN'],
    ['珠海湾仔', 22.1975, 113.532, 'CN'],
    ['珠海湾仔沿岸', 22.19, 113.528, 'CN'],
    ['横琴口岸', 22.14, 113.548, 'CN'],
    ['关岛', 13.47, 144.79, 'US'],
    ['留尼汪', -20.88, 55.45, 'FR'],
  ]
  for (const [name, lat, lng, code] of cases) {
    it(`${name} → ${code}`, () => {
      assert.equal(regionCode(lat, lng), code)
      assert.equal(usesAmap(lat, lng), code === 'CN')
    })
  }

  it('香港走 Mapbox + Google，Mapbox 要简体中文；深圳走高德', async () => {
    const hk = await geocodePlace(...HK)
    assert.equal(hk.provider, 'google')
    assert.equal(hk.countryCode, 'HK')
    assert.equal(hk.city, '香港')
    assert.deepEqual(calls.map((c) => c.service), ['mapbox', 'google'])
    assert.match(calls[0].url, /language=zh-Hans/)
    calls.length = 0
    const sz = await geocodePlace(...CN)
    assert.equal(sz.provider, 'amap')
    assert.deepEqual(calls.map((c) => c.service), ['amap'])
  })

  it('用量估算和查询用同一个判断', () => {
    addGroup(CN)
    addGroup(HK)
    addGroup([22.1975, 113.5409])
    addGroup([25.033, 121.5654])
    const need = Object.fromEntries(estimateLibraryGeocode(null, 'fill')!.calls.map((c) => [c.provider, c.calls]))
    assert.deepEqual(need, { amap: 1, mapbox: 3, google: 3 })
  })

  it('旧版本用高德查过的香港地点：远处景点走 Google', async () => {
    const id = addGroup(HK)
    db.prepare("UPDATE place_groups SET provider = 'amap', candidates = '[]' WHERE id = ?").run(id)
    assert.deepEqual(await fetchFarCandidates(id), { ok: true })
    assert.deepEqual(calls.map((c) => c.service), ['google'])
  })
})

describe('两队同时查询', () => {
  const fill = (n: number) => Array.from({ length: n }, () => [addGroup(CN), addGroup(HK)])

  it('两队同时进行，每队内部一个查完再查下一个；进度只增不减', async () => {
    fill(3)
    const { task, progress } = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual(task.result, { done: 6, failed: 0, quotaExceeded: false, mode: 'fill' })
    assert.ok(peak.both > 0, '两队应当有同时在请求的时刻')
    assert.equal(peak.amap, 1)
    assert.equal(peak.overseas, 1)
    assert.equal(task.processed, 6)
    assert.equal(task.total, 6)
    for (let i = 1; i < progress.length; i++) assert.ok(progress[i].processed >= progress[i - 1].processed)
  })

  it('高德额度用完只停高德，另一队查完', async () => {
    fill(3)
    leaveQuota('amap', 'regeo', 1)
    const { task } = await runTask()
    assert.equal(task.status, 'done')
    // 高德：1 个成功、1 个撞上额度、1 个没查；另一队 3 个全部成功
    assert.deepEqual(task.result, { done: 4, failed: 1, quotaExceeded: true, mode: 'fill', reason: '高德地图今天的额度已用完，请明天重试。剩余 1 个地点未查询' })
    assert.equal(count('amap'), 1)
    assert.equal(count('mapbox'), 3)
    assert.equal(task.processed, 5)
    assert.equal(task.total, 6)
  })

  it('Mapbox 额度用完只停这一队，高德查完', async () => {
    fill(3)
    leaveQuota('mapbox', 'geocode', 0)
    const { task } = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual(task.result, { done: 3, failed: 1, quotaExceeded: true, mode: 'fill', reason: 'Mapbox 本月的额度已用完，请下个月重试。剩余 2 个地点未查询' })
    assert.equal(count('mapbox'), 0)
    assert.equal(count('amap'), 3)
  })

  it('一边缺密钥，另一边照常查完，失败个数如实记录', async () => {
    fill(2)
    getUsageDB().prepare("DELETE FROM api_keys WHERE provider = 'amap'").run()
    const { task } = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual(task.result, { done: 2, failed: 2, quotaExceeded: false, mode: 'fill', reason: '尚未配置高德地图密钥，请到「接口与额度」填写' })
  })

  it('两边都没查成且原因不同：失败原因两边都写明', async () => {
    fill(1)
    leaveQuota('amap', 'regeo', 0)
    getUsageDB().prepare("DELETE FROM api_keys WHERE provider = 'mapbox'").run()
    const { task } = await runTask()
    assert.equal(task.status, 'failed')
    assert.match(task.error!, /中国大陆地点：.*额度已用完/)
    assert.match(task.error!, /其他地区地点：尚未配置 Mapbox 密钥/)
  })

  it('运行中新增的地点接着查，不重复；停下的那一队不再续跑', async () => {
    fill(1)
    fail = { amap: false, mapbox: 403 }
    let added = false
    onCall = (c) => {
      if (added || c.service !== 'amap') return
      added = true
      addGroup(CN)
      addGroup(HK)
    }
    const { task } = await runTask()
    assert.equal(task.status, 'done')
    assert.deepEqual(task.result, { done: 2, failed: 1, quotaExceeded: false, mode: 'fill', reason: 'Mapbox 拒绝访问（账号异常，或密钥设有网址限制），请到 Mapbox 控制台检查。剩余 1 个地点未查询' })
    assert.equal(count('amap'), 2)
    assert.equal(count('mapbox'), 1)
    assert.equal(task.processed, 3)
    assert.equal(task.total, 3)
  })

  it('取消后两边都停下', async () => {
    fill(4)
    let id = ''
    onCall = async () => {
      const second = calls.length === 2
      // 任务在 startLibraryGeocode 返回之前就发出第一批请求，等一拍才拿得到任务 id
      await new Promise((res) => setTimeout(res, 1))
      if (second) cancelTask(id)
    }
    const r = startLibraryGeocode(null, 'fill')!
    id = r.task!.id
    while (getTask(id)!.status === 'running' || getTask(id)!.status === 'queued') await new Promise((res) => setTimeout(res, 10))
    assert.equal(getTask(id)!.status, 'cancelled')
    // 每队只做完取消时手头的那一个
    assert.equal(count('amap'), 1)
    assert.equal(count('mapbox'), 1)
    assert.equal(getTask(id)!.result!.done, 2)
  })

  it('直接调用时按队汇总结果', async () => {
    const [[first]] = fill(2)
    fail = { mapbox: true }
    const r = await geocodePendingGroups()
    assert.equal(r.done, 2)
    assert.equal(r.failed, 2)
    assert.equal(r.queues.amap.done, 2)
    assert.equal(r.queues.google.failed, 2)
    assert.match(r.queues.google.firstError, /Mapbox .*错误码 400/)
    assert.equal(group(first).geocodeError, null)
  })
})
