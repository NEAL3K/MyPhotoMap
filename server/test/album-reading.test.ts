import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB, setSetting } = await import('../src/db')
const { listAlbumPhotos } = await import('../src/services/albums')
const { querySuggestions } = await import('../src/services/suggestions')
before(() => {
  prepareDB()
  setSetting('residenceCities', '["云城"]')
  const db = getDB()
  db.exec(`INSERT INTO place_groups (id,lat,lng,anchorLat,anchorLng) VALUES (1,20,100,20,100),(2,20,100,20,100);
    INSERT INTO albums (id,name,createdAt,updatedAt,filter) VALUES (1,'山间','','','{"cities":["山城"]}'),(2,'手动','','',NULL);
    INSERT INTO album_photos VALUES (1,'p1',-1,''),(1,'p0',1,''),(2,'p10',1,''),(2,'p11',1,'')`)
  const add = db.prepare('INSERT INTO photos(id,dateTaken,city,placeGroupId,isEdited,locationName,tzOffset) VALUES (?,?,?,?,?,?,?)')
  for (let i = 119; i >= 0; i--) {
    const day = 1 + Math.floor(i / 40)
    add.run('p' + i, i ? `2026-03-0${day}T10:00:00.000` : null, i ? '山城' : null, 1 + i % 2, i % 3 ? 1 : 0, '山谷', '+11:00')
  }
})
after(async () => {
  // 重置完成后会重新安排后台比较。先取消定时任务并等在途比较退出，再删除临时库。
  const { pauseComparison } = await import('../src/services/compareLibrary')
  await pauseComparison()
  await home.cleanup()
})

it('逐字段对照原建议，包括同刻顺序、手动覆盖、两个地点和缺失日期', () => {
  const results = [{}, { presetId: 'event', overrides: { editedOnly: true, minPhotos: 5, denseMinPhotos: 5, awayOnly: true } }].map(querySuggestions)
  assert.ok(results[0].groups.some(g => g.hidden.coveredByAlbums))
  // 旧版结果的完整 JSON 指纹，数组和字段顺序也参与比较。
  assert.equal(createHash('sha256').update(JSON.stringify(results)).digest('hex'), '250adefd878297daf9908510e4fd1eb617d7f087707c8584549813e5013be505')
})

it('纯编号与旧接口逐张一致，成员翻倍不增加查询次数', async t => {
  const { albumMemberIds } = await import('../src/services/albumMembers')
  const db = getDB()
  const spy = t.mock.method(db, 'prepare')
  function compare(id: number) {
    const expected = listAlbumPhotos(id).photos.map(p => p.id)
    spy.mock.resetCalls()
    assert.deepEqual(albumMemberIds(id), expected)
    return spy.mock.callCount()
  }
  const { listLoosePhotos } = await import('../src/services/albums')
  assert.deepEqual(albumMemberIds('loose'), listLoosePhotos().photos.map(p => p.id))
  compare(1)
  const calls = compare(2)
  db.exec("INSERT INTO album_photos VALUES (2,'p12',1,''),(2,'p13',1,'')")
  assert.equal(compare(2), calls)
})

it('照片数和日期分段翻倍时，建议查询次数不随之增加', t => {
  const db = getDB()
  const spy = t.mock.method(db, 'prepare')
  const count = () => {
    spy.mock.resetCalls()
    querySuggestions({})
    return spy.mock.callCount()
  }
  const before = count()
  db.exec('SAVEPOINT more_days')
  try {
    db.exec(`INSERT INTO photos(id,dateTaken,city,placeGroupId,isEdited,locationName,tzOffset)
      SELECT 'b'||id, replace(dateTaken,'2026-03','2026-05'),city,placeGroupId,isEdited,locationName,tzOffset FROM photos`)
    assert.equal(count(), before)
  } finally {
    db.exec('ROLLBACK TO more_days; RELEASE more_days')
  }
})

it('视口只取附近的照片，全景超过节点上限时仍保留每张的位置和顺序', async () => {
  const { visibleCells } = await import('../../web/src/utils/albumViewport')
  const cells = Array.from({ length: 300 }, (_, i) => ({ id: String(i), x: i * 71, y: 0 }))
  const near = visibleCells(cells, { x: -710, y: 0, k: 1 }, 200, 100, 66, 32)
  assert.deepEqual(near.cards, cells.filter(c => c.x + 66 >= 710 - 132 && c.x <= 910 + 132))
  const fit = visibleCells(cells, { x: 0, y: 0, k: 0.01 }, 300, 100, 66, 32)
  assert.ok(fit.cards.length <= 32)
  assert.deepEqual(fit.overview, cells)
})
it('全景拖动和点选保留已画好的缩略图，不重新请求', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  let requests = 0
  const noop = () => {}
  const context = new Proxy({ drawImage: noop }, { get: (obj, key) => Reflect.get(obj, key) ?? noop })
  const canvas = () => ({ getContext: () => context, width: 0, height: 0 }) as unknown as HTMLCanvasElement
  const view = createOverview(canvas, () => ({
    naturalWidth: 96, naturalHeight: 96,
    set src(_value: string) { requests++ },
    decode: async () => {},
  }) as HTMLImageElement)
  const cells = Array.from({ length: 400 }, (_, i) => ({
    x: i % 20 * 72, y: Math.floor(i / 20) * 72, id: String(i), p: { thumbnailUrl: String(i) },
  }))
  const screen = canvas()
  const paint = (x: number, picked = false) => view.paint(screen, cells, { x, y: 0, k: 0.5 }, 800, 800, 66,
    picked ? new Set(['0']) : null, () => false)
  paint(0)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, cells.length)
  for (const c of cells) Object.assign(c.p, { miniThumbnailUrl: 'mini/' + c.id })
  paint(10)
  paint(10, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, cells.length)
  view.cancel()
})

it('全景载入直接画原图，缩回不补图，屏幕与图集恢复后重新显示全部照片', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  let requests = 0, reads = 0, gray = 0, photos = 0
  const canvas = () => {
    const target = new EventTarget() as HTMLCanvasElement
    const context = new Proxy({}, { get: (_, key) => (source: unknown) => {
      if (target !== screen) return
      if (key === 'fillRect') gray++
      if (key === 'drawImage') {
        photos++
        if (source === atlas) reads++
      }
    } })
    return Object.assign(target, { getContext: () => context })
  }
  const screen = canvas(), atlas = canvas()
  const view = createOverview(() => atlas, () => ({
    naturalWidth: 96, naturalHeight: 96,
    set src(_url: string) { requests++ },
    decode: async () => {},
  }) as HTMLImageElement)
  const cells = Array.from({ length: 400 }, (_, i) => ({
    x: i % 20 * 72, y: Math.floor(i / 20) * 72, id: String(i), p: { thumbnailUrl: String(i) },
  }))
  const paint = (near = cells, k = .5) => view.paint(screen, near, { x: 0, y: 0, k }, 800, 800, 66,
    null, () => false, undefined, false, cells)
  paint()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(photos, cells.length)
  assert.equal(reads, 0)
  gray = 0
  paint(cells.slice(0, 50), 1.4)
  paint()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, cells.length)
  assert.equal(gray, 0)
  assert.equal(reads, cells.length + 50)
  for (const target of [screen, atlas]) {
    photos = 0
    target.dispatchEvent(new Event('contextlost'))
    target.dispatchEvent(new Event('contextrestored'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(photos, cells.length)
  }
  assert.equal(requests, cells.length * 2)
  view.cancel()
})

it('整册小图不够清晰时，平移按屏幕像素重画，移回已看过的位置不画灰格', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  const widths: number[] = []
  let gray = 0
  const atlases: HTMLCanvasElement[] = []
  const canvas = () => {
    const context = new Proxy({}, { get: (_, key) => (source: unknown, _x: number, _y: number, width: number) => {
      if (target !== screen) return
      if (key === 'fillRect') gray++
      if (key === 'drawImage' && atlases.includes(source as HTMLCanvasElement)) widths.push(width)
    } })
    const target = { getContext: () => context } as unknown as HTMLCanvasElement
    return target
  }
  const screen = canvas()
  const view = createOverview(() => {
    const atlas = canvas()
    atlases.push(atlas)
    return atlas
  }, () => ({ naturalWidth: 160, naturalHeight: 160, decode: async () => {} }) as HTMLImageElement)
  const cells = Array.from({ length: 10000 }, (_, i) => ({
    x: i % 20 * 40, y: Math.floor(i / 20) * 40, id: String(i), p: { thumbnailUrl: String(i) },
  }))
  const paint = (start: number, shift = 0) => view.paint(screen, cells.slice(start, start + 400),
    { x: shift, y: -start * 2, k: 1 }, 800, 800, 40, null, () => false, undefined, false, cells)
  for (const start of [0, 400, 800, 1200]) {
    paint(start)
    await new Promise(resolve => setImmediate(resolve))
    widths.length = 0
    paint(start, -1)
    assert.equal(widths.length, 400)
    assert.ok(widths.every(width => width >= 40))
  }
  gray = 0
  paint(0)
  assert.equal(gray, 0)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(atlases.reduce((sum, a) => sum + a.width * a.height, 0) <= 4 * 800 * 800)
  view.cancel()
})

it('没有图片也绘制选中、实况和垃圾桶标记', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  const drawn: string[] = []
  const context = new Proxy({}, { get: (_, key) => (...args: unknown[]) => {
    drawn.push(key === 'drawImage' ? (args[0] as HTMLImageElement).alt : String(key))
  } })
  const canvas = () => ({ getContext: () => context }) as unknown as HTMLCanvasElement
  const view = createOverview(canvas)
  const icon = (alt: string) => ({ naturalWidth: 16, alt }) as HTMLImageElement
  view.setIcons(icon('live'), icon('trash'))
  view.paint(canvas(), [{ id: 'a', x: 0, y: 0, p: { isLivePhoto: true } }],
    { x: 0, y: 0, k: 1 }, 100, 100, 66, new Set(['a']), () => true)
  for (const mark of ['strokeRect', 'stroke', 'live', 'trash']) assert.ok(drawn.includes(mark), mark)
})

it('迷你图失效时回退到普通缩略图，两个地址均失效则重画不重试', async () => {
  const { createOverview } = await import('../../web/src/utils/albumViewport')
  const requests: string[] = []
  let images = 0
  const context = new Proxy({}, { get: (_, key) => () => { if (key === 'drawImage') images++ } })
  const canvas = () => ({ getContext: () => context }) as unknown as HTMLCanvasElement
  const view = createOverview(canvas, () => {
    let src = ''
    return { naturalWidth: 64, naturalHeight: 64,
      set src(url: string) { requests.push(url); src = url },
      decode: async () => { if (src !== 'full-a') throw new Error('missing') },
    } as HTMLImageElement
  })
  const cells = ['a', 'b'].map((id, i) => ({ id, x: 70 * i, y: 0, p: { thumbnailUrl: 'full-' + id, miniThumbnailUrl: 'mini-' + id } }))
  const paint = () => view.paint(canvas(), cells, { x: 0, y: 0, k: 1 }, 200, 100, 66, null, () => false)
  paint()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests.sort(), ['full-a', 'full-b', 'mini-a', 'mini-b'])
  assert.equal(images, 2)
  paint()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests.length, 4)
  assert.equal(images, 3)
})

it('工作线程给出的预设条数和预览与直接计算一致', async () => {
  const { readAlbum } = await import('../src/services/albumRead')
  const { listPresets } = await import('../src/services/presets')
  const { previewPreset, countSuggestions } = await import('../src/services/suggestions')
  const { signal } = new AbortController()
  const list = listPresets()
  const counts = countSuggestions(list)
  assert.deepEqual(await readAlbum({ kind: 'counts' }, signal), list.map(p => ({ ...p, draftCount: counts.get(p.id) ?? 0 })))
  const body = { presetId: 'event', params: { minPhotos: 5 } }
  assert.deepEqual(await readAlbum({ kind: 'preview', body }, signal), previewPreset(body))
})

it('后台快照与同一库直接查询逐字段一致，可以取消', async () => {
  const { readAlbum } = await import('../src/services/albumRead')
  const controller = new AbortController()
  const result = await readAlbum({ kind: 'suggestions', body: {} }, controller.signal)
  assert.deepEqual(result, querySuggestions({}))
  const pending = readAlbum({ kind: 'ids', id: 1 }, controller.signal)
  controller.abort()
  assert.equal(await pending, undefined)
})

it('墙面、散页、相纸顺序逐项对照，替换同数量成员也要更新', async () => {
  const { listAlbums, getLoose, backdropSample, getAlbum } = await import('../src/services/albums')
  const db = getDB()
  db.exec(`INSERT OR IGNORE INTO album_photos VALUES (2,'p12',1,''),(2,'p13',1,'');
    UPDATE photos SET thumbnailUrl='/thumb/'||id;
    INSERT INTO albums (id,name,createdAt,updatedAt,filter) VALUES (3,'空册','','',NULL);
    UPDATE photos SET city='外城' WHERE id IN ('p10','p11','p12','p13','p14','p15','p16')`)
  const snapshot = () => {
    const list = listAlbums()
    for (const item of list) assert.deepEqual(getAlbum(item.id), item)
    return [list, getLoose(), backdropSample([{ id: 1, count: 5 }, { id: 2, count: 4 }, { id: 'loose', count: 3 }], 15)]
  }
  const before = snapshot()
  assert.deepEqual(snapshot(), before)
  db.exec("UPDATE album_photos SET photoId='p15' WHERE photoId='p10' AND albumId=2")
  const after = snapshot()
  assert.notDeepEqual(after, before)
  db.exec('UPDATE photos SET portfolioPick=-1')
  const short = snapshot()
  assert.equal(createHash('sha256').update(JSON.stringify([before, after, short])).digest('hex'), '8f6655732122fad271f9e08f9fc8d2dccdb94ba933f2606f1883bbcb9bf3d106')
})

it('前一个预设请求报错、排队中的读取取消后，后续读取仍可执行', async () => {
  const { readAlbum } = await import('../src/services/albumRead')
  const { signal } = new AbortController()
  const bad = assert.rejects(readAlbum({ kind: 'preview', body: { presetId: 42 } }, signal), { status: 400 })
  const ids = readAlbum({ kind: 'ids', id: 2 }, signal)
  const cancel = new AbortController()
  const queued = readAlbum({ kind: 'counts' }, cancel.signal)
  const next = readAlbum({ kind: 'suggestions', body: {} }, signal)
  cancel.abort()
  assert.equal(await queued, undefined)
  await bad
  assert.ok(Array.isArray(await ids))
  assert.deepEqual(await next, querySuggestions({}))
})

it('重置从准备阶段就拒绝新请求和队列，收到消息仍须等线程退出', async () => {
  const { Worker } = await import('node:worker_threads')
  const { runAlbumWorker, pauseAlbumReads, resumeAlbumReads } = await import('../src/services/albumWorkers')
  const { readAlbum } = await import('../src/services/albumRead')
  const { resetDatabase } = await import('../src/services/reset')
  const { PATHS } = await import('../src/config')
  assert.match(PATHS.DB_PATH, /photomap-test-/)
  const { signal } = new AbortController()
  await pauseAlbumReads()
  resumeAlbumReads()
  // 第一条消息模拟正常回复，第二条保持运行，验证重置会等线程退出。
  const worker = new Worker(`
    const { parentPort } = require('node:worker_threads')
    parentPort.on('message', value => { if (value === 'ready') parentPort.postMessage(value) })
  `, { eval: true })
  let exited = false
  worker.once('exit', () => { exited = true })
  const rejected = (p: Promise<unknown>) => assert.rejects(p, { status: 409 })
  assert.equal(await runAlbumWorker(() => worker, signal, 'ready'), 'ready')
  const closing = rejected(runAlbumWorker(() => worker, signal, 'hold'))
  const suggestion = rejected(readAlbum({ kind: 'suggestions', body: {} }, signal))
  const queued = rejected(readAlbum({ kind: 'counts' }, signal))
  const reset = resetDatabase()
  const fresh = rejected(readAlbum({ kind: 'ids', id: 1 }, signal))
  assert.equal((await reset).success, true)
  assert.equal(exited, true)
  await Promise.all([closing, suggestion, queued, fresh])
  assert.deepEqual(await readAlbum({ kind: 'suggestions', body: {} }, signal), querySuggestions({}))
})
