import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库路径才会指向临时目录
const { getDB, getUsageDB, prepareDB } = await import('../src/db')
const { startScanTask, libraryKeyOf } = await import('../src/services/scanTask')
const { startAutoGeocode } = await import('../src/services/libraries')
const { cancelTask, getTask, listTasks, findActiveTask } = await import('../src/services/tasks')
const { setApiKey } = await import('../src/services/apiKeys')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

// ---- 假的地图服务：所有 fetch 都不出网，只数请求次数 ----
let requests = 0
let hold: Promise<void> | null = null // 设置后，每个请求都等它放行
let onRequest: (() => void) | null = null
const realFetch = globalThis.fetch
globalThis.fetch = (async () => {
  requests++
  onRequest?.()
  if (hold) await hold
  else await new Promise((r) => setTimeout(r, 5))
  const body = { status: '1', regeocode: { addressComponent: { city: '测试市', district: '测试区' }, aois: [{ name: '测试公园', type: '110101', distance: '0', area: '1000' }], pois: [] }, pois: [] }
  return new Response(JSON.stringify(body), { status: 200 })
}) as typeof fetch

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what: string, ms = 8000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`等待超时：${what}`)
    await wait(15)
  }
}
const finished = (id: string) => ['done', 'failed', 'cancelled'].includes(getTask(id)?.status ?? '')

// 彼此相距很远的几个城市，每张照片各成一个地点组
const CITIES: [number, number][] = [
  [39.9, 116.4], [31.2, 121.5], [23.1, 113.3], [30.6, 104.1], [34.3, 108.9], [30.6, 114.3],
]
// shift：每个图库把坐标整体错开，保证各自产生新的地点组
let libSeq = 0
async function makeLibrary(name: string): Promise<string> {
  const shift = libSeq++ * 0.8
  const dir = path.join(home.dir, name)
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 0; i < CITIES.length; i++) {
    const file = path.join(dir, `p${i}.jpg`)
    await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 30 + 10, g: 90, b: 120 } } }).jpeg().toFile(file)
    const [lat0, lng] = CITIES[i]
    const lat = lat0 + shift
    await exiftool.write(file, { GPSLatitude: lat, GPSLongitude: lng, GPSLatitudeRef: 'N', GPSLongitudeRef: 'E', DateTimeOriginal: `2024:05:0${i + 1} 10:00:00` }, ['-overwrite_original'])
  }
  return dir
}

const pendingOf = (root: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM place_groups WHERE geocodedAt IS NULL AND id IN (SELECT placeGroupId FROM photos WHERE scanRoot = ?)`).get(root) as { n: number }).n
const groupsOf = (root: string) =>
  (db.prepare(`SELECT COUNT(DISTINCT placeGroupId) AS n FROM photos WHERE scanRoot = ?`).get(root) as { n: number }).n
const geocodeTasks = (root: string) => listTasks().filter((t) => t.kind === 'geocode' && t.target === root)

after(async () => {
  globalThis.fetch = realFetch
  await exiftool.end()
  await home.cleanup()
})

describe('扫描后自动查询地名走任务机制', () => {
  it('扫描结束后自动登记地名任务，查完后新地点都有地名', async () => {
    setApiKey('amap', 'default', 'fake-key')
    const dir = await makeLibrary('libA')
    const root = libraryKeyOf(dir)

    const { task: scan } = startScanTask(dir, 2)
    await until(() => finished(scan.id), '扫描结束')
    assert.equal(getTask(scan.id)!.status, 'done')

    // 地名任务登记在这个图库名下，和手动「补全缺失」是同一种任务
    const geo = geocodeTasks(root)
    assert.equal(geo.length, 1, '应当登记了一个地名任务')
    assert.equal(geo[0].kind, 'geocode')
    await until(() => finished(geo[0].id), '地名任务结束')

    const end = getTask(geo[0].id)!
    assert.equal(end.status, 'done')
    assert.equal(end.total, groupsOf(root))
    assert.equal(end.processed, end.total)
    assert.equal(end.result?.done, end.total)
    assert.equal(pendingOf(root), 0)
    assert.equal(requests > 0, true)
    const named = db.prepare(`SELECT COUNT(*) AS n FROM photos WHERE scanRoot = ? AND locationName IS NOT NULL`).get(root) as { n: number }
    assert.equal(named.n, CITIES.length)
  })

  it('已有地名任务排队或运行时不重复登记，也不会另起一套后台循环', async () => {
    const dir = await makeLibrary('libB')
    const root = libraryKeyOf(dir)
    let release!: () => void
    hold = new Promise<void>((r) => (release = r))

    const { task: scan } = startScanTask(dir, 2)
    await until(() => finished(scan.id), '扫描结束')
    await until(() => !!findActiveTask('geocode', root) && requests > 0, '地名任务开始请求')
    const first = findActiveTask('geocode', root)!

    // 再触发一次（比如又扫了一遍）：不新建
    assert.equal(startAutoGeocode(root), null)
    assert.equal(geocodeTasks(root).filter((t) => t.id !== first.id).length, 0)

    release()
    hold = null
    await until(() => finished(first.id), '地名任务结束')
    assert.equal(getTask(first.id)!.status, 'done')
    assert.equal(pendingOf(root), 0)
    // 全部查完后再触发什么都不做
    assert.equal(startAutoGeocode(root), null)
  })

  it('取消地名任务后，没查的地点保持未查询', async () => {
    const dir = await makeLibrary('libC')
    const root = libraryKeyOf(dir)
    // 先把扫描后自动登记的任务按住，在第 2 个请求发出时取消
    let release!: () => void
    hold = new Promise<void>((r) => (release = r))
    let n = 0
    let cancelId = ''
    onRequest = () => {
      n++
      if (n === 2) {
        const t = findActiveTask('geocode', root)
        if (t) {
          cancelId = t.id
          cancelTask(t.id)
        }
      }
    }
    const before = requests

    const { task: scan } = startScanTask(dir, 2)
    await until(() => finished(scan.id), '扫描结束')
    // 放行请求，让任务往下走
    await until(() => requests - before >= 1, '开始请求')
    release()
    hold = null
    await until(() => !!cancelId, '已发出取消')
    await until(() => finished(cancelId), '任务停下')
    onRequest = null

    const t = getTask(cancelId)!
    assert.equal(t.status, 'cancelled')
    const pending = pendingOf(root)
    assert.ok(pending > 0 && pending < CITIES.length, `取消后应只查了一部分，剩余未查询 ${pending}`)
    assert.equal(Number(t.result?.done) + pending, CITIES.length)
    // 取消后不会再自己恢复请求
    const seen = requests
    await wait(150)
    assert.equal(requests, seen)

    // 之后手动补全：只查剩下的
    const again = startAutoGeocode(root)
    assert.ok(again)
    await until(() => finished(again!.id), '补全结束')
    assert.equal(pendingOf(root), 0)
  })

  it('取消扫描时不自动查询地名', async () => {
    const dir = await makeLibrary('libD')
    const root = libraryKeyOf(dir)
    const { task } = startScanTask(dir, 1)
    cancelTask(task.id)
    await until(() => finished(task.id), '扫描结束')
    await wait(50)
    assert.equal(geocodeTasks(root).length, 0)
  })
})

describe('地名一个都没查成时的结果', () => {
  it('没配 key：任务失败并写明原因，不空转重试', async () => {
    const dir = await makeLibrary('libE')
    const root = libraryKeyOf(dir)
    getUsageDB().prepare("DELETE FROM api_keys WHERE provider = 'amap'").run()
    const before = requests

    const { task: scan } = startScanTask(dir, 2)
    await until(() => finished(scan.id), '扫描结束')
    await until(() => geocodeTasks(root).length === 1 && finished(geocodeTasks(root)[0].id), '地名任务结束')

    const t = geocodeTasks(root)[0]
    assert.equal(t.status, 'failed')
    assert.match(t.error ?? '', /尚未配置高德地图密钥/)
    assert.equal(requests, before, '没有 key 时不应发出任何请求')
    assert.equal(pendingOf(root), CITIES.length)
    // 原因要能读懂：不能是内部的英文报错
    assert.doesNotMatch(t.error ?? '', /^缺少 amap/)
    await wait(100)
    assert.equal(geocodeTasks(root).length, 1, '失败后不再自动重试')
  })
})
