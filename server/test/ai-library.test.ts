import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import type { AiModel, AiTask, ModelInfo } from '../src/services/ai/contracts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-library-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
process.env.PHOTOMAP_AI_TOKEN = randomUUID()
const { prepareDB, getDB, closeDB, closeUsageDB } = await import('../src/db')
const { aiLibrary: ai, pace, registerAiModule, resumeAi, suspendAi, deviceOf, watchAi } = await import('../src/services/ai')
const { relink } = await import('../src/services/ai/link')
const { onAppEvent, broadcastEvent } = await import('../src/services/websocket')
const { removeLibrary } = await import('../src/services/libraries')
const { changeAiRoot } = await import('../src/services/ai/schema')
const { decodedPixels, preparationLimits, pixelBudget, preparePage } = await import('../src/services/ai/prepare')
const { recommendedAiPhotos, setAiPreparation, setScanThreads } = await import('../src/services/librarySettings')
const { cancelTask, enqueueTask, getTask } = await import('../src/services/tasks')
const { background, serial } = await import('../src/services/ai/inference')

const clip: AiModel = { task: 'clip', modelName: 'test', dimension: 2, revision: '1', preprocessing: 'rgb', normalization: 'l2', device: 'cuda', ready: true }
const next = { ...clip, modelName: 'test2', revision: '2' }
const ocr: AiModel = { ...clip, task: 'ocr', dimension: null, normalization: 'none' }
const faces: AiModel = { ...clip, task: 'facial-recognition' }
const result = { text: ['浮岚'], box: [0, 0, 1, 0, 1, 1, 0, 1], textScore: [1], boxScore: [1] }
const file = (m: AiModel, patch: Partial<ModelInfo> = {}): ModelInfo => ({ task: m.task, modelName: m.modelName, revision: m.revision,
  source: 'example', license: 'test', requiresAcceptance: false, ready: true, downloadable: true, bytes: 1000, downloadedBytes: 1000,
  status: 'ready', error: null, ...patch })

const calls: string[] = []
const requests: string[] = []
let models: AiModel[] = []
let files: ModelInfo[] = []
let device: string | undefined
let invalid = false
let hold: Promise<void> | undefined
/** 接下来的几次识别怎样出错：状态码，或者中途断开 */
let refuse: (number | 'drop')[] = []
let meta: sharp.Metadata | undefined
let captured: string | undefined
let gpu = false
let residency = 'shared'
let reason = 'oom'
let capacity = 16
let invalidSharedOcr = false
let afterRequest: (() => void) | undefined
const shared: string[][] = []
let releases = 0
let checks = 0
let closeAfterPhoto = false
const server = createServer(async (req, res) => {
  if (req.url === '/v1/release') {
    requests.push('release')
    releases++
    return res.end('{"released":true}')
  }
  if (req.url === '/ping') return res.end('pong')
  if (req.url === '/v1/capabilities') {
    checks++
    return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1',
      features: ['clip', 'ocr', 'facial-recognition'], models, gpuResidency: gpu, gpuMemoryGb: capacity }))
  }
  if (req.url === '/v1/models') return res.end(JSON.stringify({ models: files }))
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
  const tasks = Object.keys(JSON.parse(String(form.get('entries'))))
  const task = tasks[0]
  if (req.headers['x-photomap-ai-residency'] === 'shared') {
    shared.push(tasks)
    if (residency) res.setHeader('X-PhotoMap-AI-Residency', residency)
    if (residency === 'fallback') res.setHeader('X-PhotoMap-AI-Fallback-Reason', reason)
  }
  const image = form.get('image') as File | null
  if (image) {
    meta = await sharp(Buffer.from(await image.arrayBuffer())).metadata()
    captured = image.name
  }
  calls.push(task)
  requests.push(image ? task : 'search')
  await hold
  afterRequest?.()
  const refused = refuse.shift()
  if (refused === 'drop') return req.socket.destroy()
  if (refused) return res.writeHead(refused).end('{}')
  if (closeAfterPhoto) {
    closeAfterPhoto = false
    res.setHeader('Connection', 'close')
  }
  if (device) res.setHeader('X-PhotoMap-AI-Device', device)
  res.end(JSON.stringify({ imageWidth: meta?.width, imageHeight: meta?.height, clip: invalid ? '[1]' : models.includes(next) ? '[0,1]' : '[1,0]',
    ocr: invalidSharedOcr && tasks.length > 1 ? {} : result, 'facial-recognition': [] }))
})
const root = path.join(dir, 'photos').replaceAll('\\', '/')
const other = root + '-two'
const source = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: 'red' } })
  .jpeg().withMetadata({ orientation: 6 }).toBuffer()
function insert(id: string, folder = root, reuseFile = false) {
  fs.mkdirSync(folder, { recursive: true })
  const file = folder + '/' + id + '.jpg'
  if (!reuseFile) fs.writeFileSync(file, source)
  const stat = fs.statSync(file)
  getDB().prepare('INSERT INTO photos(id,storageKey,scanRoot,fileSize,lastModified,mimeType,exif) VALUES (?,?,?,?,?,?,?)')
    .run(id, file, folder, stat.size, stat.mtime.toISOString(), 'image/jpeg', JSON.stringify({ Orientation: 6 }))
}
const feature = (task: AiTask = 'clip') => ai.state().features.find(f => f.task === task)!
const library = (folder = root, task: AiTask = 'clip') => feature(task).libraries.find(l => l.root === folder)!
const numbers = (folder = root) => { const { total, analysed, failed } = library(folder); return { total, analysed, failed } }
async function until(check: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await delay(10)
  }
  assert.fail('等待识别状态超时 ' + JSON.stringify(ai.state().features.map(f => [f.task, f.error, f.libraries])))
}
const settled = (task: AiTask = 'clip') => until(() => !ai.state().running && feature(task).libraries.every(l => ['done', 'off', 'missing'].includes(l.state)))
async function connect(...list: AiModel[]) {
  models = list
  await relink()
}
function restart() {
  const resume = suspendAi()
  closeDB()
  prepareDB()
  resume()
}
/** 请求发出后先停住，直到调用返回的函数 */
function holding() {
  let release!: () => void
  hold = new Promise<void>(resolve => { release = resolve })
  return () => { release(); hold = undefined }
}

test.before(async () => {
  prepareDB()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:' + addr.port
})
test.beforeEach(async () => {
  suspendAi()()
  gpu = false
  capacity = 16
  invalidSharedOcr = false
  afterRequest = undefined
  reason = 'oom'
  shared.length = 0
  releases = 0
  residency = 'shared'
  files = []
  await connect()
  getDB().exec("DELETE FROM photos; DELETE FROM ai_features; DELETE FROM ai_switches; DELETE FROM settings WHERE key IN ('aiBatchMode','aiPaused','aiPreparationCount','scanThreadCount')")
  calls.length = 0
  checks = 0
  closeAfterPhoto = false
  requests.length = 0
  device = 'cpu'
  invalid = false
  refuse = []
  Object.assign(pace, { retry: 30_000, retryMax: 600_000, away: 30_000 })
  insert('a')
  insert('b', other)
})
test.after(() => {
  suspendAi()
  server.closeAllConnections()
  server.close()
  closeDB()
  closeUsageDB()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('连接支持加速的服务后，批量模式和三项进度每次读取只查一次图库列表', async t => {
  const { peopleModule } = await import('../src/services/peopleAi')
  const { savePeopleProvider } = await import('../src/services/faceTask')
  const unregister = registerAiModule('facial-recognition', peopleModule)
  const db = getDB()
  const prepare = db.prepare
  t.after(() => {
    db.prepare = prepare
    unregister()
    db.exec("DELETE FROM settings WHERE key='peopleProvider'")
  })
  gpu = true
  ai.setPaused(true)
  await connect(clip, ocr)
  ai.setSwitch('clip', [other], false)
  ai.setSwitch('ocr', [root, other], false)
  let reads = 0
  db.prepare = ((sql: string) => {
    if (sql.startsWith('WITH RECURSIVE roots(library)')) reads++
    return prepare.call(db, sql)
  }) as typeof prepare
  for (const provider of ['ai', 'mt'] as const) {
    savePeopleProvider(provider)
    reads = 0
    const state = ai.state()
    assert.equal(reads, 1)
    assert.equal(state.connected, true)
    assert.equal(state.batch?.vramGb, 2)
    assert.equal(state.features.find(f => f.task === 'facial-recognition')?.provider, provider)
    for (const f of state.features) {
      assert.deepEqual(f.libraries.map(l => [l.root, l.total, l.analysed, l.saved]), [
        [root, provider === 'mt' ? 2 : 1, 0, f.task !== 'ocr'],
        [other, 1, 0, f.task === 'facial-recognition'],
      ])
    }
    if (provider === 'ai') insert('c')
  }
})

test('加速共享一张图，显存不足保留成功结果，下轮恢复加速', async () => {
  assert.equal(ai.state().batch, null)
  gpu = true
  residency = 'fallback'
  await connect(clip, ocr)
  assert.equal(ai.state().batch?.recommended, 'fast')
  ai.setBatch('fast')
  await settled()
  await settled('ocr')
  await until(() => releases === 1)
  assert.deepEqual(shared, [['clip', 'ocr']])
  assert.deepEqual(calls, ['clip', 'clip', 'ocr'])
  assert.equal(ai.state().batch?.mode, 'fast')
  assert.equal(ai.state().batch?.fallback, false)
  residency = 'shared'
  insert('c')
  resumeAi()
  await settled()
  await until(() => releases === 2)
  assert.deepEqual(shared[1], ['clip', 'ocr'])
  assert.equal(library(root, 'ocr').analysed, 2)
  assert.equal(calls.length, 4)
})

for (const status of [500, 429]) test(`加速：HTTP ${status} 即使带回退头也只重试当前照片`, async () => {
  gpu = true
  residency = 'fallback'
  refuse = [status]
  afterRequest = () => { residency = 'shared' }
  await connect(clip, ocr)
  await settled()
  await settled('ocr')
  await until(() => releases === 1)
  assert.deepEqual(shared, [['clip', 'ocr'], ['clip', 'ocr']])
  assert.deepEqual(calls, ['clip', 'clip', 'ocr', 'clip'])
  assert.equal(library().failed, 0)
})

for (const cause of ['oom', 'worker-exit', 'device-unavailable', 'other', 'unsupported']) {
  test(`加速：识别回退原因 ${cause}，切换后按保存进度恢复`, async () => {
    gpu = true
    residency = cause === 'unsupported' ? '' : 'fallback'
    reason = cause
    let unblock: (() => void) | undefined
    afterRequest = () => { afterRequest = undefined; unblock = holding() }
    try {
      await connect(clip, ocr)
      await until(() => calls.length === 2)
      assert.equal(ai.state().batch?.fallbackReason, cause)
      assert.equal(library(root, 'ocr').analysed, 1)
      residency = 'shared'
      ai.setBatch('saver')
      ai.setBatch('fast')
      assert.equal(ai.state().batch?.fallback, false)
      unblock?.()
      await settled()
      await settled('ocr')
      assert.deepEqual(shared, [['clip', 'ocr'], ['clip', 'ocr']])
      // 首次回退后转为单项前释放一次，恢复加速后的任务结束还要再释放一次。
      await until(() => releases === 2)
    } finally { unblock?.() }
  })
}

test('加速：配套项无效时先通知并计时，再单独重试缺项', async t => {
  const { RecognitionTiming } = await import('../src/services/ai/timing')
  const clock = t.mock.method(RecognitionTiming.prototype, 'record')
  let notified = false
  let unblock: (() => void) | undefined
  const off = onAppEvent(event => {
    if (event.type === 'ai-changed' && calls.length === 2 && library().analysed === 1) notified = true
  })
  afterRequest = () => { afterRequest = undefined; unblock = holding() }
  gpu = true
  invalidSharedOcr = true
  try {
    await connect(clip, ocr)
    await until(() => notified)
    assert.equal(clock.mock.callCount(), 1)
    assert.equal(library(root, 'ocr').analysed, 0)
  } finally { off(); unblock?.() }
  await settled()
  await settled('ocr')
  await until(() => releases === 1)
  assert.deepEqual(calls, ['clip', 'ocr', 'clip', 'ocr'])
  assert.equal(shared.length, 2)
  assert.equal(library().analysed, 1)
  assert.equal(library(root, 'ocr').analysed, 1)
})

test('加速：节省不发送共享头，暂停切档和关闭单项后仅请求开启项', async () => {
  gpu = true
  ai.setPaused(true)
  await connect(clip, ocr)
  ai.setBatch('saver')
  ai.setPaused(false)
  await settled()
  await settled('ocr')
  assert.deepEqual(shared, [])
  ai.setPaused(true)
  insert('c')
  ai.setSwitch('ocr', [root], false)
  ai.setBatch('fast')
  assert.equal(ai.state().paused, true)
  ai.setPaused(false)
  await settled()
  await until(() => releases === 1)
  assert.deepEqual(shared, [['clip']])
})

test('加速：核对同一模型时同步容量和旧服务能力', async () => {
  gpu = true
  await connect(clip)
  await settled()
  await until(() => releases === 1)
  capacity = 1
  insert('c')
  resumeAi()
  await settled()
  assert.equal(ai.state().batch?.recommended, 'saver')
  // 必须等这一轮的空闲释放送达，再切到旧服务，避免跨用例计数。
  await until(() => releases === 2)
  const count = shared.length
  gpu = false
  insert('d')
  resumeAi()
  await settled()
  assert.equal(ai.state().batch, null)
  assert.equal(shared.length, count)
})

test('加速：处理中照片文件变动不会使下一张退出加速', async () => {
  gpu = true
  afterRequest = () => {
    afterRequest = undefined
    fs.appendFileSync(root + '/a.jpg', 'changed')
  }
  await connect(clip, ocr)
  await settled()
  await settled('ocr')
  await until(() => releases === 1)
  assert.equal(library(root).failed, 1)
  assert.equal(library(other).analysed, 1)
  assert.deepEqual(shared, [['clip', 'ocr'], ['clip', 'ocr']])
})

test('加速：切回节省先释放，首个单项请求不再复用共驻模型', async () => {
  gpu = true
  const unblock = holding()
  try {
    await connect(clip, ocr)
    await until(() => shared.length === 1)
    ai.setBatch('saver')
    unblock()
    await settled()
    await settled('ocr')
    assert.deepEqual(requests, ['clip', 'release', 'clip', 'clip', 'ocr', 'ocr'])
    assert.equal(shared.length, 1)
  } finally { unblock() }
})

test('加速：等待交互期间新任务接手，不释放正在复用的模型', async () => {
  gpu = true
  const unblock = holding()
  const gate = Promise.withResolvers<void>()
  try {
    await connect(clip)
    await until(() => calls.length === 1)
    const interaction = serial(new AbortController().signal, () => gate.promise)
    ai.setPaused(true)
    unblock()
    await until(() => !ai.state().running)
    ai.setPaused(false)
    await delay(20)
    assert.equal(releases, 0)
    gate.resolve()
    await interaction
    await settled()
    await until(() => releases === 1)
  } finally { unblock(); gate.resolve() }
})

test('自动开启：没有模型不算开启，有了模型就识别全部图库，后来下载的模型也一样', async () => {
  files = [file(clip, { ready: false, status: 'missing', downloadedBytes: 0 })]
  await connect()
  assert.equal(feature().ready, false)
  assert.equal(feature().options[0].bytes, 1000)
  assert.deepEqual(feature().libraries.map(l => [l.root, l.enabled, l.state]), [[root, false, 'missing'], [other, false, 'missing']])
  files = [file(clip, { ready: false, status: 'downloading', downloadedBytes: 400 })]
  await connect()
  assert.equal(feature().options[0].downloadedBytes, 400)
  assert.deepEqual(calls, [])

  files = [file(clip)]
  await connect(clip)
  assert.equal(library().enabled, true)
  await settled()
  assert.deepEqual(calls, ['clip', 'clip'])
  assert.deepEqual(numbers(), { total: 1, analysed: 1, failed: 0 })
  assert.equal(library(other).state, 'done')
  assert.equal(library(root, 'ocr').state, 'missing')
  assert.equal(meta?.width, 960)
  assert.equal(meta?.height, 1920)
  assert(!meta?.exif && !meta?.icc && !meta?.orientation)
  assert.equal(captured, 'image.jpg')
  assert.deepEqual(fs.readFileSync(root + '/a.jpg'), source)

  await connect(clip, ocr)
  await settled('ocr')
  assert.deepEqual(calls.slice(2), ['ocr', 'ocr'])
  assert.deepEqual(ai.ocr('b'), result)
})

test('没有模型时也能存下关闭，下载好以后不会自己开始识别', async () => {
  await connect()
  assert.deepEqual([library().enabled, library().saved], [false, true])
  ai.setSwitch('clip', [root], false)
  assert.equal(library().saved, false)
  await connect(clip)
  await settled()
  assert.equal(library().state, 'off')
  assert.equal(ai.vector('a'), null)
  assert(ai.vector('b'))
})

test('手动关过的图库不会再被自动打开，换模型、重新连接、重启都一样', async () => {
  ai.setSwitch('clip', [root], false)
  await connect(clip)
  await settled()
  assert.equal(library().state, 'off')
  assert.equal(ai.vector('a'), null)
  assert(ai.vector('b'))
  await connect(clip, next)
  ai.chooseModel('clip', next)
  await settled()
  restart()
  await connect()
  await connect(clip, next)
  await settled()
  assert.equal(library().enabled, false)
  assert.equal(ai.vector('a'), null)
  // 用户自己打开就识别，一次可以改多个图库
  ai.setSwitch('clip', [root, other], true)
  await settled()
  assert(ai.vector('a'))
  assert.throws(() => ai.setSwitch('clip', ['/no-such'], true), { status: 404 })
  assert.throws(() => ai.setSwitch('clip', [], true), { status: 400 })
})

test('新图库跟着开启，其他图库全被手动关掉时不开', async () => {
  await connect(clip)
  ai.setSwitch('clip', [root], false)
  insert('c', root + '-three')
  resumeAi()
  await settled()
  assert.equal(library(root + '-three').enabled, true)
  assert(ai.vector('c'))
  ai.setSwitch('clip', [other, root + '-three'], false)
  insert('d', root + '-four')
  resumeAi()
  await delay(50)
  assert.equal(library(root + '-four').enabled, false)
  assert.equal(ai.vector('d'), null)
  // 移除后重新添加的算新图库
  await removeLibrary(root)
  ai.setSwitch('clip', [other], true)
  insert('a', root, true)
  resumeAi()
  await settled()
  assert.equal(library().enabled, true)
  assert(ai.vector('a'))
})

test('关闭以后停下，结果保留，照常能搜；服务关掉也能读', async () => {
  await connect(clip)
  await settled()
  ai.setSwitch('clip', [root, other], false)
  insert('c')
  resumeAi()
  await delay(50)
  assert.equal(calls.length, 2)
  assert.deepEqual([...ai.vectors()].map(v => v.photoId), ['a', 'b'])
  assert.equal(library().usable, 1)
  assert.equal(deviceOf(await ai.encodeText('example')), 'cpu')
  await ai.encodeImage(source)
  ai.setPaused(true)
  await ai.encodeText('example')
  const url = process.env.PHOTOMAP_AI_URL
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1'
  try {
    restart()
    await relink()
    assert.equal(ai.state().connected, false)
    assert.equal(ai.state().failure?.code, 'offline')
    assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
    // 没连上时开关照常能改
    ai.setPaused(false)
    ai.setSwitch('clip', [root], true)
    assert.equal(library().state, 'waiting')
  } finally { process.env.PHOTOMAP_AI_URL = url }
  await relink()
  await settled()
  assert(ai.vector('c'))
})

test('每批跨图库只核对一次，搜图和单张识别复用，下一批重新核对', async () => {
  insert('c')
  insert('d')
  ai.setSwitch('ocr', [root, other], false)
  await connect(clip, ocr)
  await settled()
  assert.equal(checks, 1)
  assert.equal(calls.length, 4)
  await ai.encodeText('example')
  await ai.ensureOcr('a')
  assert.equal(checks, 1)
  insert('e')
  resumeAi()
  await settled()
  assert.equal(checks, 2)
  assert(ai.vector('e'))
})

test('两张之间连接正常关闭，下一张仍会重新核对模型', async () => {
  closeAfterPhoto = true
  await connect(clip)
  await settled()
  assert.equal(checks, 2)
  assert.deepEqual(calls, ['clip', 'clip'])
})

test('推理还在进行时换模型，重排后核对新模型，不写入旧请求的结果', async () => {
  const release = holding()
  try {
    await connect(clip, next)
    await until(() => calls.length === 1)
    ai.chooseModel('clip', next)
    release()
    await settled()
    assert.equal(checks, 2)
    assert.equal(calls.length, 3)
    assert.equal(ai.activeModel('clip')?.revision, next.revision)
    const saved = getDB().prepare("SELECT model FROM ai_results WHERE task='clip'").pluck().all()
    const { modelKey } = await import('../src/services/ai/client')
    assert.deepEqual(saved, [modelKey(next), modelKey(next)])
  } finally { release() }
})

test('识别建议张数同时看核数和内存，给硬件保留的内存留余量', () => {
  const tier = (cores: number, gib: number) => recommendedAiPhotos(cores, gib * 1024 ** 3)
  assert.equal(tier(3, 32), 2)
  assert.equal(tier(8, 7.49), 2)
  assert.equal(tier(4, 7.5), 4)
  assert.equal(tier(4, 8), 4)
  assert.equal(tier(7, 16), 4)
  assert.equal(tier(8, 14.99), 4)
  assert.equal(tier(8, 15), 8)
  assert.equal(tier(8, 16), 8)
})

test('未选择时按建议准备，手选后重启保留，扫描线程不影响识别', t => {
  t.mock.method(os, 'totalmem', () => 4 * 1024 ** 3)
  setScanThreads(1)
  assert.deepEqual(ai.state().preparation, { photos: 2, recommended: 2, memoryGb: 0.4, options: [2, 4, 8] })
  assert.deepEqual(preparationLimits(), { photos: 2, pixels: 24_000_000 })
  ai.setPreparation(4)
  assert.equal(ai.state().preparation.memoryGb, 0.5)
  assert.deepEqual(preparationLimits(), { photos: 4, pixels: 48_000_000 })
  ai.setPreparation(8)
  restart()
  assert.deepEqual(ai.state().preparation, { photos: 8, recommended: 2, memoryGb: 0.7, options: [2, 4, 8] })
  assert.deepEqual(preparationLimits(), { photos: 8, pixels: 96_000_000 })
})

test('拒绝无效张数，保留上一次选择', () => {
  ai.setPreparation(4)
  for (const value of [undefined, null, '2', true, 0, 1, 3, 4.1, 12, NaN]) {
    assert.throws(() => setAiPreparation(value), { status: 400 })
  }
  assert.equal(ai.state().preparation.photos, 4)
})

test('识别中调整张数，先交出已准备的照片，下一批按新上限补位，不遗漏不重做', async () => {
  const { photo } = await import('../src/services/ai/store')
  const ids = Array.from({ length: 16 }, (_, i) => 'photo-' + i)
  for (const id of ids) insert(id)
  ai.setPreparation(2)
  const started: string[] = [], received: string[] = []
  for await (const item of preparePage(ids, id => {
    started.push(id)
    return photo(id)
  }, new AbortController().signal)) {
    assert.ok(item?.picture)
    received.push(item.p.id)
    if (received.length === 1) {
      await until(() => started.length === 3)
      ai.setPreparation(8)
    }
    if (received.length === 3) assert.equal(started.length, 3)
    if (received.length === 4) await until(() => started.length === 12)
  }
  assert.deepEqual(started, ids)
  assert.deepEqual(received, ids)
})

test('解码预算按输入图计算，JPEG 的长边、临界值和非整除尺寸都考虑在内', () => {
  const jpeg = (width: number, height: number) => decodedPixels({ format: 'jpeg', width, height })
  assert.equal(jpeg(2560, 1920), 2560 * 1920)
  assert.equal(jpeg(7008, 4672), 3504 * 2336)
  assert.equal(jpeg(6656, 9984), 1664 * 2496)
  assert.equal(jpeg(7680, 4320), 3840 * 2160)
  assert.equal(jpeg(18001, 9001), 2251 * 1126)
  assert.equal(decodedPixels({ format: 'png', width: 7008, height: 4672 }), 7008 * 4672)
})

test('解码像素可用完，超限的一张独占，失败后后面的还能继续', async () => {
  const decode = pixelBudget(10)
  const started: number[] = []
  const a = Promise.withResolvers<void>(), b = Promise.withResolvers<void>()
  const first = decode(6, async () => { started.push(6); await a.promise })
  const second = decode(4, async () => { started.push(4); await b.promise })
  const large = decode(11, async () => { started.push(11); throw Error('image') })
  const last = decode(3, async () => { started.push(3) })
  await Promise.resolve()
  assert.deepEqual(started, [6, 4])
  a.resolve()
  await first
  assert.deepEqual(started, [6, 4])
  b.resolve()
  await second
  await assert.rejects(large, /image/)
  await last
  assert.deepEqual(started, [6, 4, 11, 3])
})

test('同时准备和等待推理的张数都有上限，暂停丢弃准备好的图', async t => {
  const limits = preparationLimits()
  for (let i = 0; i < limits.photos + 2; i++) insert('next-' + i)
  const decode = Promise.withResolvers<void>()
  const original = sharp.prototype.toBuffer
  let started = 0, ready = 0
  t.mock.method(sharp.prototype, 'toBuffer', async function (this: sharp.Sharp, ...args: unknown[]) {
    started++
    await decode.promise
    const pic = await Reflect.apply(original, this, args)
    ready++
    return pic
  })
  const release = holding()
  try {
    await connect(clip)
    await until(() => started >= limits.photos)
    assert.equal(started, limits.photos)
    decode.resolve()
    await until(() => calls.length === 1 && ready === limits.photos + 1)
    assert.equal(started, limits.photos + 1)
    ai.setPaused(true)
    release()
    await until(() => !ai.state().running)
    assert.deepEqual(calls, ['clip'])
    assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 0)
  } finally { decode.resolve(); release() }
})

test('当场搜图和识别文字只等当前一张，预先准备的照片不排在它们前面', async () => {
  insert('c')
  insert('d')
  const release = holding()
  try {
    await connect(clip, ocr)
    await until(() => calls.length === 1)
    const search = ai.encodeText('example')
    const single = ai.ensureOcr('c')
    assert.deepEqual(requests, ['clip'])
    release()
    await Promise.all([search, single])
    await settled('ocr')
    assert.deepEqual(requests.slice(0, 4), ['clip', 'search', 'ocr', 'clip'])
    assert.equal(calls.filter(t => t === 'ocr').length, 4)
  } finally { release() }
})

test('后台已在等前一个交互请求时，后来的交互也优先', async () => {
  const signal = new AbortController().signal
  const gate = Promise.withResolvers<void>()
  const order: string[] = []
  const first = serial(signal, () => gate.promise)
  const queued = background(signal, async () => { order.push('background') })
  const search = serial(signal, async () => { order.push('search') })
  gate.resolve()
  await Promise.all([first, queued, search])
  assert.deepEqual(order, ['search', 'background'])
})

test('先订阅扫描事件，首屏前不连接识别服务，连接后保留暂停', async () => {
  const { startAi } = await import('../src/services/ai')
  ai.setPaused(true)
  models = [clip]
  const unwatch = watchAi(true)
  try {
    await delay(20)
    assert.equal(checks, 0)
    startAi()
    startAi()
    await until(() => checks > 0)
    assert.equal(checks, 1)
    assert.equal(ai.state().paused, true)
    assert.equal(calls.length, 0)
  } finally {
    unwatch()
  }
})

test('扫描打断后台识别，取消后等所有补图结束再继续，期间仍可搜图和识别文字', async () => {
  const unwatch = watchAi()
  const release = holding()
  const gates = ['scan', 'thumb', 'mini-thumb', 'thumbhash', 'preview', 'heic'] as const
  const waits = gates.map(() => Promise.withResolvers<void>())
  try {
    await connect(clip, ocr)
    await until(() => calls.length === 1)
    const tasks = gates.map((kind, i) => enqueueTask({ kind, target: root, run: () => waits[i].promise }).task)
    release()
    await until(() => !ai.state().running)
    assert.equal(library().state, 'done')
    assert.equal(library(other).state, 'queued')
    await ai.encodeText('example')
    await ai.extractText('a')
    assert.equal(cancelTask(tasks[0].id), 'ok')
    for (const [i, task] of tasks.entries()) {
      assert.equal(getTask(task.id)?.status, 'running')
      resumeAi()
      await delay(10)
      assert.equal(ai.state().running, null)
      waits[i].resolve()
      await until(() => !!getTask(task.id)?.finishedAt)
    }
    assert.equal(getTask(tasks[0].id)?.status, 'cancelled')
    assert.deepEqual(requests, ['clip', 'search', 'ocr'])
    await settled('ocr')
    assert(ai.vector('a') && ai.vector('b') && ai.ocr('a') && ai.ocr('b'))
  } finally { release(); waits.forEach(w => w.resolve()); unwatch() }
})

test('更新重复与相似分组时后台识别让出，结束后恢复', async () => {
  const unwatch = watchAi()
  const release = holding()
  const wait = Promise.withResolvers<void>()
  try {
    await connect(clip)
    await until(() => calls.length === 1)
    const { task } = enqueueTask({ kind: 'compare', target: null, run: () => wait.promise })
    release()
    await until(() => getTask(task.id)?.status === 'running')
    assert(ai.vector('a'), '让路时在途识别应正常写入')
    assert.equal(ai.vector('b'), null)
    assert.equal(ai.state().running, null)
    resumeAi()
    await delay(10)
    assert.equal(ai.state().running, null)
    wait.resolve()
    await until(() => !!getTask(task.id)?.finishedAt)
    await settled()
    assert(ai.vector('a') && ai.vector('b'))
  } finally { release(); wait.resolve(); unwatch() }
})

test('扫描失败也能自动恢复，等待时手动暂停则保持暂停', async () => {
  const unwatch = watchAi()
  const fail = Promise.withResolvers<void>()
  try {
    const { task } = enqueueTask({ kind: 'scan', target: root, run: () => fail.promise })
    await connect(clip)
    assert.deepEqual(calls, [])
    fail.reject(Error('test scan failure'))
    await settled()
    assert.equal(getTask(task.id)?.status, 'failed')
    assert(ai.vector('a'))
    insert('c')
    enqueueTask({ kind: 'scan', target: root, run: async () => {} })
    ai.setPaused(true)
    await delay(400)
    assert.equal(ai.vector('c'), null)
    assert.equal(library().state, 'paused')
  } finally { fail.resolve(); unwatch() }
})

test('正在识别时关闭，在途的一张不写入，其他图库继续', async () => {
  const release = holding()
  try {
    await connect(clip)
    await until(() => calls.length === 1)
    assert.deepEqual(ai.state().running, { task: 'clip', root })
    assert.equal(library().state, 'running')
    assert.equal(library(other).state, 'queued')
    ai.setSwitch('clip', [root], false)
    release()
    await settled()
    assert.equal(ai.vector('a'), null)
    assert(ai.vector('b'))
  } finally { release() }
})

test('普通识别进度和完成只更新任务，换完模型后完整通知一次', async t => {
  await connect(clip, next)
  const events: { progressOnly?: boolean; clipFinished?: boolean; completedRoot?: string | null }[] = []
  const revisions: string[] = []
  const off = onAppEvent(event => {
    if (event.type !== 'ai-changed') return
    events.push(event)
    if (!('progressOnly' in event)) revisions.push(ai.activeModel('clip')!.revision)
  })
  t.after(() => { off() })
  await settled()
  assert.ok(events.some(e => e.completedRoot !== undefined))
  assert.ok(events.some(e => e.clipFinished))
  assert.ok(events.every(e => e.progressOnly === true))
  ai.chooseModel('clip', next)
  await settled()
  assert.deepEqual(revisions, ['1', '2'])
  assert.equal(events.filter(e => !e.progressOnly).length, 2)
})

test('换模型时旧结果还能搜，已关闭的图库里识别过的照片也一起换，换到一半全部关闭时继续用原来的', async () => {
  await connect(clip)
  await settled()
  ai.setSwitch('clip', [other], false)
  insert('c', other)
  const release = holding()
  try {
    await connect(clip, next)
    ai.chooseModel('clip', next)
    await until(() => calls.length === 3)
    assert.equal(feature().switching, true)
    assert.deepEqual(numbers(), { total: 1, analysed: 0, failed: 0 })
    assert.equal(library().usable, 1)
    assert.equal(ai.activeModel('clip')?.revision, '1')
    assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
    await assert.doesNotReject(async () => { assert.equal([...ai.vectors()].length, 2) })
    ai.setSwitch('clip', [root], false)
    release()
    await delay(50)
    assert.equal(ai.activeModel('clip')?.revision, '1')
    assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
  } finally { release() }
  ai.setSwitch('clip', [root], true)
  await settled()
  assert.equal(ai.activeModel('clip')?.revision, '2')
  assert.equal(feature().switching, false)
  assert.deepEqual([...ai.vectors()].map(v => [v.photoId, ...v.vector]), [['a', 0, 1], ['b', 0, 1]])
  assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 2)
})

test('先选还没下载的模型，下载好以后自动换上；改回原来的不用重新识别', async () => {
  files = [file(clip), file(next, { ready: false, status: 'missing' })]
  await connect(clip)
  await settled()
  ai.chooseModel('clip', next)
  assert.equal(feature().model?.revision, '2')
  assert.equal(feature().switching, false)
  await settled()
  assert.equal(calls.length, 2)
  ai.chooseModel('clip', clip)
  await connect(clip, next)
  await settled()
  assert.equal(calls.length, 2)
  ai.chooseModel('clip', next)
  await settled()
  assert.equal(calls.length, 4)
  assert.equal(ai.activeModel('clip')?.revision, '2')
  assert.throws(() => ai.chooseModel('clip', { modelName: 'none', revision: '1' }), { code: 'model' })
})

test('服务里的同名模型换了版本时自动换上，不当成没有下载', async () => {
  await connect(clip)
  await settled()
  ai.chooseModel('clip', clip)
  await connect({ ...clip, revision: '2' })
  assert.equal(library().enabled, true)
  await until(() => ai.activeModel('clip')?.revision === '2')
  await settled()
  assert.equal(calls.length, 4)
  await connect({ ...next, revision: '3' })
  assert.equal(library().state, 'missing', '名称不同的不自动换')
})

test('换模型时有旧结果的照片识别失败就不换，重试成功后才换', async () => {
  await connect(clip)
  await settled()
  invalid = true
  await connect(clip, next)
  ai.chooseModel('clip', next)
  await settled()
  assert.equal(feature().error, null)
  assert.deepEqual(numbers(), { total: 1, analysed: 0, failed: 1 })
  assert.equal(ai.activeModel('clip')?.revision, '1')
  invalid = false
  fs.renameSync(root + '/a.jpg', root + '/missing.jpg')
  try {
    ai.retry('clip')
    await settled()
    assert.deepEqual(numbers(), { total: 1, analysed: 0, failed: 1 })
    assert.equal(ai.activeModel('clip')?.revision, '1')
    assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
  } finally { fs.renameSync(root + '/missing.jpg', root + '/a.jpg') }
  const before = calls.length
  ai.retry('clip', [root])
  await settled()
  assert.equal(calls.length, before + 1)
  assert.equal(ai.activeModel('clip')?.revision, '2')
  assert.deepEqual(ai.vector('a'), new Float32Array([0, 1]))
})

test('失败按图库计数，只重试失败的；图库文件夹不在时先跳过，不算失败', async () => {
  insert('c')
  fs.renameSync(root + '/c.jpg', root + '/missing.jpg')
  fs.renameSync(other, other + '-away')
  try {
    await connect(clip)
    await until(() => !ai.state().running && library(other).state === 'away')
    assert.deepEqual(numbers(), { total: 2, analysed: 1, failed: 1 })
    assert.deepEqual(numbers(other), { total: 1, analysed: 0, failed: 0 })
  } finally {
    fs.renameSync(root + '/missing.jpg', root + '/c.jpg')
    fs.renameSync(other + '-away', other)
  }
  ai.retry('clip', [root])
  await settled()
  assert.equal(calls.length, 3)
  assert.deepEqual(numbers(), { total: 2, analysed: 2, failed: 0 })
  assert(ai.vector('b'))
})

test('离线的图库接回来以后自动接着识别', async () => {
  pace.away = 30
  fs.renameSync(other, other + '-away')
  try {
    await connect(clip)
    await until(() => !ai.state().running && library(other).state === 'away')
    await delay(100)
    assert.equal(library(other).state, 'away')
  } finally { fs.renameSync(other + '-away', other) }
  await settled()
  assert(ai.vector('b'))
  assert.deepEqual(numbers(other), { total: 1, analysed: 1, failed: 0 })
})

test('清除过程中能读取进度，单张新结果保留，旧结果全部删除', async () => {
  const { photo, writeResult } = await import('../src/services/ai/store')
  const db = getDB()
  ai.setPaused(true)
  await connect(clip)
  db.transaction(() => {
    for (let i = 0; i < 180; i++) {
      const id = 'image-' + String(i).padStart(3, '0')
      db.prepare('INSERT INTO photos(id, storageKey, scanRoot) VALUES(?,?,?)').run(id, id + '.jpg', root)
      writeResult(clip, photo(id)!, Buffer.alloc(8), null)
    }
  })()
  insert('outside', other)
  const max = db.prepare('SELECT MAX(rowid) FROM ai_results').pluck().get()
  const last = db.prepare('SELECT MAX(photoId) FROM ai_results').pluck().get() as string
  const clearing = ai.clear('clip', [root])
  assert.equal(library().enabled, false)
  assert.ok([...ai.vectors()].length > 0)
  db.prepare('DELETE FROM ai_results WHERE rowid=?').run(max)
  writeResult(clip, photo('outside')!, Buffer.alloc(8), null)
  assert.equal(db.prepare("SELECT rowid FROM ai_results WHERE photoId='outside'").pluck().get(), max)
  writeResult(clip, photo(last)!, Buffer.alloc(8, 1), null)
  await clearing
  assert.deepEqual(db.prepare('SELECT photoId,payload FROM ai_results ORDER BY photoId').all(), [
    { photoId: last, payload: Buffer.alloc(8, 1) }, { photoId: 'outside', payload: Buffer.alloc(8) },
  ])
})

test('清除按图库按功能，清除后算手动关过，在途结果不回写', async () => {
  await connect(clip, ocr)
  await settled('ocr')
  insert('c')
  const release = holding()
  try {
    resumeAi()
    await until(() => calls.length === 5)
    await ai.clear('clip', [root])
    release()
  } finally { release() }
  await settled('ocr')
  resumeAi(true)
  await settled()
  assert.equal(library().state, 'off')
  assert.deepEqual(getDB().prepare("SELECT photoId,error FROM ai_results WHERE task='clip'").all(), [{ photoId: 'b', error: null }])
  assert.equal(library().usable, 0)
  assert.deepEqual([...ai.vectors()].map(v => v.photoId), ['b'])
  assert(ai.ocr('a') && ai.ocr('c'))
})

test('三项一起暂停，重启后还记得，继续后接着识别', async () => {
  const unwatch = watchAi()
  const release = holding()
  try {
    await connect(clip, ocr)
    await until(() => calls.length === 1)
    assert.equal(library().etaSeconds, null)
    assert.equal(feature().etaSeconds, null)
    assert.equal(library(other).etaSeconds, undefined)
    assert.equal(feature('ocr').etaSeconds, undefined)
    ai.setPaused(true)
    assert.equal(library().etaSeconds, undefined)
    assert.equal(feature().etaSeconds, undefined)
    release()
    restart()
    await relink()
    resumeAi(true)
    await delay(50)
    assert.equal(ai.state().paused, true)
    assert.equal(library().state, 'paused')
    assert.equal(library(root, 'ocr').state, 'paused')
    assert.equal(ai.vector('a'), null)
    assert.equal(calls.length, 1)
    ai.setPaused(false)
    await settled()
    await settled('ocr')
    assert.equal(library().etaSeconds, undefined)
    assert.equal(feature().etaSeconds, undefined)
    assert.equal(feature('ocr').etaSeconds, undefined)
    insert('c')
    broadcastEvent({ type: 'libraries-changed' })
    await until(() => !!ai.vector('c') && !!ai.ocr('c'))
  } finally { release(); unwatch() }
})

test('识别中途断开，留着没做完的，连上后自动接着', async () => {
  await connect(clip)
  await settled()
  insert('c')
  const url = process.env.PHOTOMAP_AI_URL
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1'
  try {
    resumeAi()
    await until(() => !ai.state().running && library().state === 'waiting')
    assert.equal(feature().error?.code, 'offline')
    assert.deepEqual(numbers(), { total: 2, analysed: 1, failed: 0 })
  } finally { process.env.PHOTOMAP_AI_URL = url }
  const before = checks
  await relink()
  await settled()
  assert.equal(checks, before + 1)
  assert.equal(calls.length, 3)
  assert(ai.vector('c'))
})

test('服务临时出错或中途断线又恢复时，隔一会儿自动再试，间隔逐次加长', async () => {
  Object.assign(pace, { retry: 40, retryMax: 100 })
  refuse = [503, 409, 'drop']
  await connect(clip)
  await until(() => feature().error?.code === 'model')
  assert.equal(library().state, 'waiting')
  await settled()
  assert.equal(feature().error, null)
  assert.equal(calls.length, 5)
  assert(checks >= 4, '503、409 和断线后均应重新核对模型')
  assert.deepEqual(numbers(), { total: 1, analysed: 1, failed: 0 })
  assert(ai.vector('b'))
})

test('同一张照片总让服务断开时记为失败，接着识别后面的', async () => {
  Object.assign(pace, { retry: 20, retryMax: 20 })
  refuse = ['drop', 'drop', 'drop']
  await connect(clip)
  await settled()
  assert.deepEqual(numbers(), { total: 1, analysed: 0, failed: 1 })
  assert(ai.vector('b'))
  ai.retry('clip')
  await settled()
  assert(ai.vector('a'))
})

test('一张照片得不到有效结果时记为失败，接着识别后面的；接连五张都这样才停下', async () => {
  refuse = [500]
  await connect(clip)
  await settled()
  assert.equal(feature().error, null)
  assert.deepEqual(numbers(), { total: 1, analysed: 0, failed: 1 })
  assert(ai.vector('b'))
  for (const id of ['c', 'd', 'e', 'f', 'g', 'h']) insert(id)
  invalid = true
  resumeAi()
  await until(() => feature().error?.code === 'protocol' && !ai.state().running)
  assert.equal(library().state, 'waiting')
  assert.deepEqual(numbers(), { total: 7, analysed: 0, failed: 6 })
  invalid = false
  ai.retry('clip')
  await settled()
  assert.deepEqual(numbers(), { total: 7, analysed: 7, failed: 0 })
})

test('存放模型的文件夹找不到时说明原因，不当成没有下载', async () => {
  await connect(clip)
  await settled()
  files = [file(clip, { ready: false, status: 'failed', error: 'location_missing' })]
  await connect()
  insert('c')
  assert.equal(ai.state().connected, true)
  assert.match(ai.state().failure!.message, /移动硬盘/)
  assert.equal(library().enabled, true)
  assert.equal(library().state, 'waiting')
  files = [file(clip)]
  await connect(clip)
  await settled()
  assert(ai.vector('c'))
})

test('照片移动或图库改位置后结果还在，画面变了才重新识别', async () => {
  await connect(clip)
  await settled()
  ai.setSwitch('clip', [root], false)
  getDB().prepare("UPDATE photos SET storageKey='moved.jpg',scanRoot=? WHERE id='a'").run(root + '-moved')
  changeAiRoot(getDB(), root, root + '-moved')
  assert(ai.vector('a'))
  assert.equal(library(root + '-moved').enabled, false)
  getDB().exec(`UPDATE photos SET exif='{"Orientation":3}' WHERE id='a'`)
  assert.equal(ai.vector('a'), null)
})

test('单张文字识别和开关、暂停无关；提取不保存；清除一张后不自动补回', async () => {
  await connect(ocr)
  ai.setSwitch('ocr', [root, other], false)
  await delay(20)
  await ai.clear('ocr', [root, other])
  ai.setPaused(true)
  assert.deepEqual(await ai.extractText('a'), result)
  assert.equal(ai.ocr('a'), null)
  device = 'directml'
  assert.deepEqual(await ai.ensureOcr('a'), result)
  assert.equal(deviceOf(ai.ocr('a')!), 'directml')
  device = 'unknown'
  await ai.ensureOcr('b')
  assert.equal(deviceOf(ai.ocr('b')!), null)
  ai.clearOcr('a')
  ai.setPaused(false)
  ai.setSwitch('ocr', [root], true)
  await settled('ocr')
  assert.equal(ai.ocr('a'), null)
  assert.equal(ai.ocrFailure('a'), null)
  assert.equal(library(root, 'ocr').failed, 0)
  await ai.ensureOcr('a')
  assert(ai.ocr('a'))
})

test('人物模块独立注册：没有注册不识别，按图库换上结果，重新识别从头来', async () => {
  const task = 'facial-recognition'
  await connect(faces)
  await delay(50)
  assert.equal(calls.length, 0)
  const events: string[] = []
  let partial = false
  const unregister = registerAiModule(task, {
    async prepare() { events.push('prepare') },
    save() { events.push('save') },
    activate() { events.push('activate') },
    partial: () => partial,
  })
  try {
    resumeAi(true)
    await settled(task)
    assert.deepEqual(events, ['prepare', 'save', 'prepare', 'save', 'activate'])
    partial = true
    events.length = 0
    ai.rebuildFaces()
    await settled(task)
    assert.match(events.join(' '), /prepare save activate prepare save activate/)
    assert.equal(calls.length, 4)
  } finally { unregister() }
})

test('旧设置升级后结果一条不少，范围和「按需」不再起作用，三项重新按新规则开启', async () => {
  await connect(clip, ocr)
  await settled('ocr')
  const read = () => getDB().prepare('SELECT * FROM ai_results ORDER BY task,photoId').all()
  const before = read()
  assert.equal(before.length, 4)
  getDB().exec(`DROP TABLE ai_features; DROP TABLE ai_switches;
    CREATE TABLE ai_jobs (task TEXT PRIMARY KEY, mode TEXT NOT NULL, model TEXT, active TEXT, paused INTEGER NOT NULL, error TEXT, scopeLimited INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE ai_scopes (task TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY (task, scope));`)
  const job = getDB().prepare('INSERT INTO ai_jobs(task,mode,model,active,paused) VALUES (?,?,?,?,?)')
  job.run('clip', 'on-demand', JSON.stringify(clip), JSON.stringify(clip), 1)
  job.run('ocr', 'off', JSON.stringify(ocr), JSON.stringify(ocr), 0)
  getDB().prepare('INSERT INTO ai_scopes VALUES (?,?)').run('clip', JSON.stringify({ kind: 'library', root }))
  insert('c', other)
  calls.length = 0
  restart()
  assert.deepEqual(read(), before)
  assert(ai.vector('a') && ai.vector('b') && ai.ocr('a') && ai.ocr('b'))
  resumeAi(true)
  await settled()
  await settled('ocr')
  assert.deepEqual(calls.sort(), ['clip', 'ocr'], '只补没识别过的一张')
  assert.equal(library(other).enabled, true)
  assert.deepEqual(read().filter((r: any) => r.photoId !== 'c'), before)
  getDB().exec('DROP TABLE ai_jobs; DROP TABLE ai_scopes')
})

test('重置期间拒绝新推理，不读取临时主库', async () => {
  await connect(clip)
  await settled()
  const release = suspendAi()
  try {
    assert.throws(() => ai.activeModel('clip'), { code: 'cancelled' })
    assert.throws(() => [...ai.vectors()], { code: 'cancelled' })
    assert.throws(() => ai.encodeText('test'), { code: 'cancelled' })
    assert.throws(() => ai.clear('clip', [root]), { code: 'cancelled' })
    assert.throws(() => ai.state(), { code: 'cancelled' })
  } finally { release() }
  // 重置后换了新数据库，下一次扫描完就重新选上模型
  getDB().exec('DELETE FROM ai_features; DELETE FROM ai_switches; DELETE FROM ai_results')
  resumeAi()
  await settled()
  assert.equal(calls.length, 4)
})

test('加速跨库识别为分组让路时复用模型，最后一次收尾才释放', async () => {
  gpu = true
  const unwatch = watchAi()
  const boundaries: (string | null)[] = []
  const off = onAppEvent(event => {
    if (event.type !== 'ai-changed' || event.completedRoot === undefined) return
    boundaries.push(event.completedRoot)
    enqueueTask({ kind: 'compare', target: event.completedRoot, run: async () => {} })
  })
  try {
    await connect(clip, ocr)
    await settled()
    await settled('ocr')
    await until(() => releases > 0)
    assert.equal(boundaries.length, 2)
    assert.equal(shared.length, 2)
    assert.equal(releases, 1)
  } finally { off(); unwatch() }
})

test('识别增量计数在照片、开关、模型和结果变化后与重新统计一致', async () => {
  const { countByRoot, markCleared, photo, writeResult } = await import('../src/services/ai/store')
  const { faceCounts } = await import('../src/services/faceTask')
  const { getFaceModel, setFaceModel } = await import('../src/services/people')
  const db = getDB()
  ai.setPaused(true)
  await connect(clip, next)
  const original = getFaceModel()
  setFaceModel('demo')
  const read = () => ({
    libraries: feature().libraries, clip: countByRoot('clip', clip), next: countByRoot('clip', next),
    ocr: countByRoot('ocr', ocr), faces: faceCounts(),
  })
  const check = (change?: () => unknown, incremental = false) => {
    change?.()
    if (incremental) {
      for (const table of ['progress_ai_results', 'progress_face_scans']) {
        assert.ok(db.prepare(`SELECT 1 FROM ${table}`).get(), table)
      }
    }
    const actual = read()
    db.exec('DELETE FROM progress_ai_results; DELETE FROM progress_face_scans')
    assert.deepEqual(actual, read())
  }
  try {
    read()
    check(() => insert('added'), true)
    check(() => ai.setSwitch('clip', [root], false))
    check(() => ai.setSwitch('clip', [root], true))
    const p = photo('a')!
    check(() => writeResult(clip, p, null, 'image'), true)
    check(() => ai.retry('clip', [root]), true)
    check(() => writeResult(clip, p, Buffer.alloc(8), null), true)
    check(() => writeResult(ocr, p, null, 'image'), true)
    check(() => markCleared(ocr, p), true)
    check(() => ai.chooseModel('clip', next))
    check(() => writeResult(next, p, Buffer.alloc(8), null), true)
    const scan = db.prepare("INSERT OR REPLACE INTO face_scans(photoId,model,fingerprint,error,scannedAt) VALUES ('a',?,?,?,'2025')")
    check(() => scan.run('demo', p.fingerprint, null), true)
    check(() => scan.run('pending:demo', p.fingerprint, 'failed'), true)
    check(() => scan.run('pending:demo', p.fingerprint, null), true)
    check(() => db.exec("DELETE FROM face_scans WHERE model='demo'; UPDATE face_scans SET model='demo' WHERE model='pending:demo'"), true)
    check(() => db.exec("BEGIN; DELETE FROM ai_results; DELETE FROM face_scans; ROLLBACK"), true)
    check(() => db.exec("INSERT INTO trash(photoId,addedAt) VALUES ('a','2025')"), true)
    check(() => db.exec("DELETE FROM trash WHERE photoId='a'"), true)
    check(() => db.prepare("UPDATE photos SET scanRoot=? WHERE id='a'").run(other))
    check(() => db.exec("UPDATE photos SET exif='{}' WHERE id='a'"), true)
    check(() => db.exec("UPDATE photos SET fileSize=fileSize+1 WHERE id='a'"), true)
    check(() => writeResult(next, photo('b')!, null, 'image'), true)
    await ai.clear('clip', [other])
    check()
    check(() => db.exec("DELETE FROM photos WHERE id='added'"), true)
    await removeLibrary(other)
    check()
  } finally {
    setFaceModel(original)
  }
})

test('首次分段统计期间写入、补缩略图和更新画面信息只修正受影响的照片', async () => {
  const { rootProgress, photo, writeResult } = await import('../src/services/ai/store')
  const { faceProgress } = await import('../src/services/faceTask')
  const { getFaceModel, setFaceModel } = await import('../src/services/people')
  const db = getDB()
  ai.setPaused(true)
  const original = getFaceModel()
  setFaceModel('demo')
  try {
    db.prepare(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<4500)
      INSERT INTO photos(id,storageKey,scanRoot) SELECT printf('sample%04d', x),'test.jpg',? FROM n`).run(root)
    const clipCounts = rootProgress('clip', clip), faces = faceProgress()
    const first = clipCounts.prepare()
    assert.equal(rootProgress('clip', clip).prepare(), first)
    assert.equal(clipCounts.ready(), false)
    const ready = Promise.all([first, faces.prepare()])
    db.prepare("INSERT INTO photos(id,storageKey,scanRoot) VALUES ('early','early.jpg',?),('z','z.jpg',?)").run(root, root)
    for (const table of ['progress_ai_results', 'progress_face_scans']) {
      assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE root=? AND cursor IS NOT NULL`).get(root))
    }
    const scan = db.prepare("INSERT OR REPLACE INTO face_scans(photoId,model,fingerprint,scannedAt) VALUES (?,'demo',?,'2025')")
    for (const id of ['a', 'sample4500']) {
      const p = photo(id)!
      writeResult(clip, p, Buffer.alloc(8), null)
      scan.run(id, p.fingerprint)
    }
    await Promise.all([ready, clipCounts.prepare(), faces.prepare()])
    assert.equal(clipCounts.ready(), true)
    const check = (expected: number) => {
      for (const table of ['progress_ai_results', 'progress_face_scans']) {
        assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE root=? AND cursor IS NULL`).get(root))
      }
      assert.equal(clipCounts.read().get(root)?.analysed, expected)
      assert.equal(faces.read().get(root)?.usable, expected)
      assert.equal(clipCounts.read().get(root)?.total, 4503)
      assert.equal(faces.read().get(root)?.total, 4503)
    }
    check(2)
    db.exec("UPDATE photos SET thumbnailUrl='new' WHERE id='sample4500'")
    check(1)
    db.exec("UPDATE photos SET width=width+1,exif=json_set(exif,'$.Model','test') WHERE id='a'")
    check(1)
    db.exec("UPDATE photos SET height=100 WHERE id='a'")
    check(0)
  } finally {
    setFaceModel(original)
  }
})

test('连续删除期间识别状态仍会完成，分批统计和完整统计一致', { timeout: 5000 }, async () => {
  const { prepareRecognitionStatus } = await import('../src/services/peopleAi')
  const { faceProgress } = await import('../src/services/faceTask')
  const { rootProgress } = await import('../src/services/ai/store')
  const db = getDB()
  ai.setPaused(true)
  db.prepare(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<3000)
    INSERT INTO photos(id,storageKey,scanRoot) SELECT printf('del%04d',x),'test.jpg',? FROM n`).run(root)
  const faces = faceProgress(), clipCounts = rootProgress('clip', null)
  const clear = () => db.exec('DELETE FROM progress_ai_results; DELETE FROM progress_face_scans')
  clear()
  let deleted = 0
  const remove = db.prepare('DELETE FROM photos WHERE id=?')
  let timer: NodeJS.Immediate
  function next() {
    remove.run('del' + String(++deleted).padStart(4, '0'))
    timer = setImmediate(next)
  }
  timer = setImmediate(next)
  try {
    await prepareRecognitionStatus()
    assert.ok(deleted > 1 && deleted < 1000, String(deleted))
  } finally { clearImmediate(timer) }
  const status = ai.state().features
  const actual = [faces.read(), clipCounts.read()]
  clear()
  assert.deepEqual(actual, [faces.read(), clipCounts.read()])
  assert.deepEqual(ai.state().features, status)
  clear()
  const pending = faces.prepare()
  for (let i = 0; i < 4 && !faces.ready(); i++) {
    db.exec('DELETE FROM progress_face_scans')
    await new Promise(resolve => setImmediate(resolve))
  }
  await pending
  assert.deepEqual(faces.read(), actual[0])
  clear()
  const partial = faces.prepare()
  assert.equal(faces.ready(), false)
  faces.finish()
  await partial
  assert.deepEqual(faces.read(), actual[0])
})
