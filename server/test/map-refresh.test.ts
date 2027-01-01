import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createMapRefresh, readLocationChanges, viewerLocationPatch } from '../../web/src/utils/mapRefresh'
import { viewerAfterScan } from '../../web/src/utils/mapPhotoList'
import { photosToMarkers } from '../../web/src/utils/clustering'
import { buildSpots } from '../../web/src/utils/nightLights'

const task = (kind: string, status = 'done') => ({ type: 'task' as const, task: { kind, status, processed: 1 } })
const a = { id: 'a', longitude: 1, latitude: 2, locationName: '' }
const b = { ...a, id: 'b' }

test('足迹接收扫描新增、移除、位置更改和后台地名，重连补读，结果相同时不重画', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let rows = [a], previous = JSON.stringify(rows), reads = 0, draws = 0
  let spots = buildSpots(photosToMarkers(rows))
  const queue = createMapRefresh(async () => {
    reads++
    const response = JSON.stringify(rows)
    const changes = readLocationChanges(response, previous)
    if (!changes) return
    previous = response
    spots = buildSpots(photosToMarkers(changes))
    draws++
  }, () => false)
  async function flush() {
    t.mock.timers.tick(250)
    await setImmediate()
  }
  rows = [a, b]
  queue.notify(task('scan'))
  await flush()
  assert.equal(spots[0].count, 2)
  rows = [b]
  queue.notify(task('scan'))
  await flush()
  assert.deepEqual(spots[0].photos.map(p => p.id), ['b'])
  rows = [{ ...b, longitude: 3 }]
  queue.notify(task('scan', 'cancelled'))
  await flush()
  assert.equal(spots[0].lngLat[0], 3)
  rows = [{ ...rows[0], locationName: '公园' }]
  queue.notify(task('geocode'))
  await flush()
  assert.equal(spots[0].name, '公园')
  const before = spots
  queue.notify({ type: 'photos-changed' })
  await flush()
  assert.equal(spots, before)
  assert.equal(draws, 4)
  rows = []
  queue.notify({ type: 'reconnected' })
  await flush()
  assert.deepEqual(spots, [])
  queue.notify(task('preview'))
  queue.notify({ type: 'albums-changed' })
  await flush()
  assert.equal(reads, 6)
})

test('仅改名沿用局部更新，补点、纠偏、清除和撤销进入同一刷新队列，拖动时合并延后', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let moving = false, reads = 0
  const queue = createMapRefresh(async () => { reads++ }, () => moving)
  const patch = { type: 'photos-changed' as const, rev: 'name', photos: [] }
  async function flush() {
    t.mock.timers.tick(250)
    await setImmediate()
  }
  queue.notify(patch)
  await flush()
  assert.equal(reads, 0)
  queue.notify({ ...patch, rev: 'fill', moved: true })
  await flush()
  assert.equal(reads, 1)
  moving = true
  for (const rev of ['correct', 'clear', 'undo']) {
    queue.notify({ ...patch, rev, moved: true })
    await flush()
  }
  assert.equal(reads, 1)
  moving = false
  queue.settled()
  await flush()
  assert.equal(reads, 2)
})

test('刷新查看器的有效位置时，不把手动坐标写成原始 GPS', () => {
  for (const latitude of [null, 35]) {
    const photo = { latitude, longitude: latitude == null ? null : 139, ...viewerLocationPatch(a) }
    assert.equal(photo.latitude, latitude)
    assert.equal(photo.longitude, latitude == null ? null : 139)
    assert.equal(photo.geoLat, a.latitude)
    assert.equal(photo.geoLng, a.longitude)
  }
})

test('连续扫描合并请求，读取期间收到结束通知会补读，移动时推迟，离开页面取消排队', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 })
  let moving = false, count = 1
  const reads: number[] = []
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const queue = createMapRefresh(async () => {
    reads.push(count)
    await wait
  }, () => moving)
  for (const kind of ['scan', 'geocode']) {
    for (let i = 0; i < 10; i++) {
      queue.notify(task(kind, 'running'))
      t.mock.timers.tick(1000)
    }
  }
  assert.deepEqual(reads, [])
  queue.notify(task('scan'))
  t.mock.timers.tick(250)
  assert.deepEqual(reads, [1])
  count = 3200
  queue.notify(task('scan'))
  queue.notify(task('geocode'))
  t.mock.timers.tick(500)
  assert.deepEqual(reads, [1])
  release()
  await setImmediate()
  t.mock.timers.tick(250)
  await setImmediate()
  assert.deepEqual(reads, [1, 3200])
  queue.notify(task('scan', 'running'))
  t.mock.timers.tick(250)
  assert.equal(reads.length, 2)
  moving = true
  count++
  queue.notify(task('scan', 'failed'))
  t.mock.timers.tick(250)
  await setImmediate()
  assert.equal(reads.length, 2)
  moving = false
  queue.settled()
  t.mock.timers.tick(250)
  await setImmediate()
  assert.deepEqual(reads, [1, 3200, 3201])
  queue.notify(task('scan'))
  queue.stop()
  queue.notify({ type: 'reconnected' })
  t.mock.timers.tick(5000)
  assert.equal(reads.length, 3)
})

test('查看器保留当前照片对象和原顺序，失去 GPS 仍可看，移出图库才去掉', async () => {
  const current = { id: 'b' }
  const opened = [a, current, { id: 'c' }]
  const same = await viewerAfterScan(opened, [...opened].reverse(), async () => assert.fail())
  assert.equal(same, opened)
  const kept = await viewerAfterScan(opened, [{ id: 'd' }, { id: 'c' }], async query => {
    assert.equal(query, 'a,b')
    return [{ id: 'b' }]
  })
  assert.equal(kept[0], current)
  assert.deepEqual(kept.map(p => p.id), ['b', 'c'])
  const gone = await viewerAfterScan(kept, [{ id: 'c' }], async () => [])
  assert.equal(gone.find(p => p.id === current.id), undefined)
})
