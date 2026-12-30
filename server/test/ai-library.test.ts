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
import type { AiModel, AiTask, AiScope } from '../src/services/ai/contracts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-library-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
process.env.PHOTOMAP_AI_TOKEN = randomUUID()
const { prepareDB, getDB, closeDB, closeUsageDB } = await import('../src/db')
const { aiLibrary: ai, registerAiModule, resumeAi, suspendAi, deviceOf, watchAi, AiScopeError } = await import('../src/services/ai')
const { ApiError } = await import('../src/utils/apiError')
const { broadcastEvent } = await import('../src/services/websocket')
const { addPhotos, createAlbum, removePhotos } = await import('../src/services/albums')
const { changeAiRoot } = await import('../src/services/ai/schema')
const { analysisScopes, loadJob } = await import('../src/services/ai/store')
const { removeLibrary } = await import('../src/services/libraries')
const clip: AiModel = { task: 'clip', modelName: 'test', dimension: 2, revision: '1', preprocessing: 'rgb', normalization: 'l2', device: 'cuda', ready: true }
const ocr: AiModel = { ...clip, task: 'ocr', dimension: null, normalization: 'none' }
const faces: AiModel = { ...clip, task: 'facial-recognition' }
const result = { text: ['浮岚'], box: [0, 0, 1, 0, 1, 1, 0, 1], textScore: [1], boxScore: [1] }
const calls: string[] = []
let model = clip
let device: string | undefined
let invalid = false
let hold: Promise<void> | undefined
let meta: sharp.Metadata | undefined
let captured: string | undefined
const server = createServer(async (req, res) => {
  if (req.url === '/ping') return res.end('pong')
  if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1',
    features: ['clip', 'ocr', 'facial-recognition'], models: [model, ocr, faces] }))
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
  const task = Object.keys(JSON.parse(String(form.get('entries'))))[0]
  const file = form.get('image') as File | null
  if (file) {
    meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    captured = file.name
  }
  calls.push(task)
  await hold
  if (device) res.setHeader('X-PhotoMap-AI-Device', device)
  res.end(JSON.stringify({ imageWidth: meta?.width, imageHeight: meta?.height, clip: invalid ? '[1]' : model === clip ? '[1,0]' : '[0,1]',
    ocr: result, 'facial-recognition': [] }))
})
const root = path.join(dir, 'photos').replaceAll('\\', '/')
const other = root + '-two'
const scope: AiScope = { kind: 'library', root }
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
const status = (task: AiTask = 'clip') => ai.status().tasks.find(t => t.task === task)!
async function until(check: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await delay(10)
  }
  assert.fail('等待识别状态超时')
}
test.before(async () => {
  prepareDB()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:' + addr.port
})
test.beforeEach(() => {
  suspendAi()()
  getDB().exec('DELETE FROM photos; DELETE FROM albums; DELETE FROM ai_jobs; DELETE FROM ai_scopes')
  calls.length = 0
  device = 'cpu'
  invalid = false
  model = clip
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

test('默认关闭、预览、并发按需只处理指定照片一次，方向与元数据、停服读取、删除与版本失效', async () => {
  const plan = { task: 'clip', mode: 'on-demand', scopes: [scope], model: clip } as const
  assert.equal(status().mode, 'off')
  assert.equal(ai.preview(plan).coverage.total, 1)
  assert.equal(calls.length, 0)
  ai.configure(plan)
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  const [v] = await Promise.all([ai.ensureVector('a'), ai.ensureVector('a')])
  assert.deepEqual(calls, ['clip'])
  assert.equal(deviceOf(v), 'cpu')
  assert.equal(deviceOf(await ai.encodeText('example')), 'cpu')
  assert.equal(meta?.width, 960)
  assert.equal(meta?.height, 1920)
  assert(!meta?.exif && !meta?.icc && !meta?.orientation)
  assert.equal(captured, 'image.jpg')
  assert.deepEqual(fs.readFileSync(root + '/a.jpg'), source)
  await ai.encodeImage(source)
  assert.equal([...ai.vectors()].length, 1)
  ai.configure({ ...plan, mode: 'off' })
  const url = process.env.PHOTOMAP_AI_URL
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1'
  try {
    closeDB()
    prepareDB()
    assert.deepEqual(await ai.ensureVector('a'), v)
    assert.equal(deviceOf(ai.vector('a')!), 'cpu')
  } finally { process.env.PHOTOMAP_AI_URL = url }
  getDB().prepare("UPDATE photos SET storageKey='moved.jpg',scanRoot=? WHERE id='a'").run(other)
  changeAiRoot(getDB(), root, other)
  assert.deepEqual(ai.vector('a'), v)
  assert.equal(status().coverage.total, 2)
  getDB().exec(`UPDATE photos SET exif='{"Orientation":3}' WHERE id='a'`)
  assert.equal(ai.vector('a'), null)
  assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 0)
})

test('人物和文字只记录本次响应头的执行设备，缺失或无效时不采用配置设备', async () => {
  const task = 'facial-recognition'
  const unregister = registerAiModule(task, { save() {} })
  try {
    ai.configure({ task, mode: 'on-demand', scopes: [], model: faces })
    ai.configure({ task: 'ocr', mode: 'on-demand', scopes: [], model: ocr })
    await ai.ensureFaces('a')
    device = 'directml'
    await ai.ensureOcr('a')
    device = undefined
    await ai.ensureFaces('b')
    device = 'unknown'
    await ai.ensureOcr('b')
    const rows = getDB().prepare('SELECT task,photoId,device FROM ai_results ORDER BY photoId,task').all()
    assert.deepEqual(rows, [
      { task, photoId: 'a', device: 'cpu' }, { task: 'ocr', photoId: 'a', device: 'directml' },
      { task, photoId: 'b', device: null }, { task: 'ocr', photoId: 'b', device: null },
    ])
    assert.equal(deviceOf(ai.ocr('a')!), 'directml')
    assert.equal(deviceOf(ai.ocr('b')!), null)
  } finally { unregister() }
})

test('删除最后一个按需相册后，不能对相册外照片新建索引', async () => {
  const albumId = createAlbum({ name: 'one' }).id
  addPhotos(albumId, { ids: ['a'] })
  ai.configure({ task: 'clip', mode: 'on-demand', scopes: [{ kind: 'album', albumId }], model: clip })
  getDB().prepare('DELETE FROM albums WHERE id=?').run(albumId)
  assert.deepEqual(status().scopes, [])
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  for (const action of ['pause', 'resume', 'retry'] as const) ai.action('clip', action)
  ai.configure(status())
  ai.action('clip', 'cancel')
  ai.configure({ ...status(), mode: 'on-demand' })
  closeDB()
  prepareDB()
  resumeAi(true)
  assert.deepEqual(analysisScopes(loadJob('clip')), [])
  await assert.rejects(ai.ensureVector('a'), { status: 404 })
  assert.deepEqual(calls, [])
  ai.configure({ ...status(), scopes: [scope] })
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  await ai.ensureVector('a')
  assert.deepEqual(calls, ['clip'])
})

test('删除最后一个预建图库后，不能对其他图库的照片补齐索引', async () => {
  ai.configure({ task: 'clip', mode: 'eager', scopes: [scope], model: clip })
  await until(() => status().status === 'idle')
  removeLibrary(root)
  assert.deepEqual(status().scopes, [])
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  assert.throws(() => ai.configure({ ...status(), model: { ...clip, revision: '2' } }), { status: 400 })
  ai.action('clip', 'retry')
  ai.configure({ ...status(), mode: 'on-demand' })
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  assert.deepEqual(calls, ['clip'])
})

test('不限范围的按需可重启续用，旧库空范围只读已有索引，明确重新授权后可补齐', async () => {
  const plan = { task: 'clip' as const, mode: 'on-demand' as const, scopes: [], model: clip }
  ai.configure(plan)
  closeDB()
  prepareDB()
  assert.equal(analysisScopes(loadJob('clip')), undefined)
  await ai.ensureVector('a')
  getDB().exec('ALTER TABLE ai_jobs DROP COLUMN scopeLimited')
  closeDB()
  prepareDB()
  assert.deepEqual(analysisScopes(loadJob('clip')), [])
  ai.configure(plan)
  assert.deepEqual(await ai.ensureVector('a'), new Float32Array([1, 0]))
  await assert.rejects(ai.ensureVector('b'), { status: 404 })
  assert.deepEqual(calls, ['clip'])
  ai.configure({ ...plan, unrestricted: true })
  await ai.ensureVector('b')
  assert.deepEqual(calls, ['clip', 'clip'])
})

test('移除图库后同路径同编号重新扫描，丢弃在途结果，其他已选图库仍可用', async () => {
  const second = { kind: 'library' as const, root: other }
  ai.configure({ task: 'clip', mode: 'on-demand', scopes: [scope, second], model: clip })
  let release!: () => void
  try {
    hold = new Promise<void>(resolve => { release = resolve })
    const pending = ai.ensureVector('a')
    await until(() => calls.length === 1)
    removeLibrary(root)
    insert('a', root, true)
    release()
    await assert.rejects(pending, { code: 'cancelled' })
    assert.deepEqual(analysisScopes(loadJob('clip')), [second])
    assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 0)
    await assert.rejects(ai.ensureVector('a'), { status: 404 })
    await ai.ensureVector('b')
    assert.deepEqual(calls, ['clip', 'clip'])
  } finally { release?.(); hold = undefined }
})

test('人物单张识别在准备期间失去范围，不写入、不激活，也不能借用已缓存的结果激活', async () => {
  const task = 'facial-recognition'
  const events: string[] = []
  const unregister = registerAiModule(task, {
    async prepare() { if (calls.length === 2) changeAiRoot(getDB(), root) },
    save() { events.push('save') },
    activate() { events.push('activate') },
  })
  try {
    insert('c')
    ai.configure({ task, mode: 'on-demand', scopes: [scope], model: faces })
    await ai.ensureFaces('a')
    await assert.rejects(ai.ensureFaces('c'), { code: 'cancelled' })
    await assert.rejects(ai.ensureFaces('a'), { status: 404 })
    await assert.rejects(ai.ensureFaces('b'), { status: 404 })
    assert.deepEqual(events, ['save', 'activate'])
    assert.deepEqual(calls, [task, task])
    assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 1)
  } finally { unregister() }
})

test('切换模型时删除最后一个相册，重试不启用新模型，旧结果仍可离线读取', async () => {
  const albumId = createAlbum({ name: 'one' }).id
  addPhotos(albumId, { ids: ['a'] })
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes: [{ kind: 'album' as const, albumId }], model: clip }
  ai.configure(plan)
  await until(() => status().status === 'idle')
  let release!: () => void
  try {
    hold = new Promise<void>(resolve => { release = resolve })
    model = { ...clip, revision: '2' }
    ai.configure({ ...plan, model })
    await until(() => calls.length === 2)
    getDB().prepare('DELETE FROM albums WHERE id=?').run(albumId)
    release()
    await until(() => status().status === 'idle')
    assert.equal(ai.action('clip', 'retry').status, 'idle')
    assert.equal(ai.activeModel('clip')?.revision, '1')
    assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 1)
    assert.deepEqual(await ai.ensureVector('a'), new Float32Array([1, 0]))
    await assert.rejects(ai.ensureVector('b'), { code: 'model' })
    assert.deepEqual(calls, ['clip', 'clip'])
  } finally { release?.(); hold = undefined }
})

test('换模型只跳过没有旧结果的不可读照片，保留原因，重试只补这一张', async () => {
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes: [scope], model: clip }
  ai.configure(plan)
  await until(() => status().status === 'idle')
  insert('c')
  fs.renameSync(root + '/c.jpg', root + '/missing.jpg')
  try {
    model = { ...clip, revision: '2' }
    ai.configure({ ...plan, model })
    await until(() => status().status === 'failed')
    assert.equal(ai.activeModel('clip')?.revision, '2')
    assert.deepEqual(ai.vector('a'), new Float32Array([0, 1]))
    assert.equal(status().error, 'image')
    assert.deepEqual(status().coverage, { total: 2, analysed: 1, pending: 0, failed: 1 })
    insert('d')
    resumeAi()
    await until(() => status().status === 'failed')
    assert(ai.vector('d'))
    assert.equal(calls.length, 3)
  } finally { fs.renameSync(root + '/missing.jpg', root + '/c.jpg') }
  ai.action('clip', 'retry')
  await until(() => status().status === 'idle')
  assert(ai.vector('c'))
  assert.equal(calls.length, 4)
})

test('换模型全部不可读或部分不可读且有旧结果时，重试成功前不切换', async () => {
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes: [scope], model: clip }
  ai.configure(plan)
  await until(() => status().status === 'idle')
  fs.renameSync(root + '/a.jpg', root + '/missing.jpg')
  try {
    model = { ...clip, revision: '2' }
    ai.configure({ ...plan, model })
    await until(() => status().status === 'failed')
    assert.equal(ai.activeModel('clip')?.revision, '1')
    insert('c')
    resumeAi()
    await until(() => status().status === 'failed')
    assert.equal(status().error, 'image')
    assert.equal(status().coverage.analysed, 1)
    assert.equal(ai.activeModel('clip')?.revision, '1')
    assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
    assert.equal(ai.vector('c'), null)
  } finally { fs.renameSync(root + '/missing.jpg', root + '/a.jpg') }
  ai.action('clip', 'retry')
  await until(() => status().status === 'idle')
  assert.equal(ai.activeModel('clip')?.revision, '2')
  assert.equal(calls.length, 3)
})

test('人物部分可读须模块许可才发布成功项，后台仅范围撤销记为取消', async () => {
  const task = 'facial-recognition'
  let allowed = false
  let error: Error | undefined
  let activated = 0
  const unregister = registerAiModule(task, {
    save() {},
    canActivatePartial() { return allowed },
    activate() { if (error) throw error; activated++ },
  })
  try {
    fs.unlinkSync(root + '/a.jpg')
    ai.configure({ task, mode: 'eager', scopes: [scope], model: faces })
    await until(() => status(task).status === 'failed')
    assert.equal(activated, 0)
    insert('c')
    resumeAi()
    await until(() => status(task).status === 'failed')
    assert.equal(activated, 0)
    allowed = true
    resumeAi()
    await until(() => status(task).status === 'failed')
    assert.equal(activated, 1)
    error = new AiScopeError('范围已变更')
    assert(error instanceof ApiError && error.status === 409)
    resumeAi()
    await until(() => status(task).error === 'cancelled')
    error = new ApiError(409, '其他冲突')
    ai.action(task, 'resume')
    await until(() => status(task).error === 'storage')
    assert.equal(calls.length, 1)
  } finally { unregister() }
})

test('同维度换模型先暂存，异常与取消保留旧版，重试后才切换，局部清除', async () => {
  const scopes = [scope, { kind: 'library' as const, root: other }]
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes, model: clip }
  ai.configure(plan)
  await until(() => status().status === 'idle')
  assert.equal(status().coverage.analysed, 2)
  const next = { ...clip, revision: '2' }
  model = next
  invalid = true
  assert.equal(ai.preview({ ...plan, model }).coverage.pending, 2)
  ai.configure({ ...plan, model })
  await until(() => status().status === 'failed')
  assert.equal(status().activeCoverage.analysed, 2)
  assert.equal(status().coverage.failed, 1)
  assert.equal(ai.activeModel('clip')?.revision, '1')
  assert.deepEqual(ai.vector('a'), new Float32Array([1, 0]))
  ai.action('clip', 'cancel')
  assert.equal(ai.activeModel('clip')?.revision, '1')
  ai.configure({ ...plan, model })
  await until(() => status().status === 'failed')
  invalid = false
  ai.action('clip', 'resume')
  await until(() => status().status === 'failed')
  assert.equal(status().coverage.analysed, 1)
  assert.equal(status().error, 'protocol')
  assert.equal(ai.activeModel('clip')?.revision, '1')
  ai.action('clip', 'retry')
  await until(() => status().status === 'idle')
  assert.deepEqual(ai.vector('a'), new Float32Array([0, 1]))
  ai.clear('clip', [scope])
  assert.equal(ai.vector('a'), null)
  assert(ai.vector('b'))
  getDB().exec("DELETE FROM photos WHERE id='b'")
  assert.equal(ai.vector('b'), null)
  assert.equal(getDB().prepare('SELECT count(*) FROM ai_results').pluck().get(), 0)
})

test('单张提取不入搜索，保存与搜索分开，限制相册交集，清除一本不影响另一本', async () => {
  const one = createAlbum({ name: 'one' }).id
  const two = createAlbum({ name: 'two' }).id
  const album = (albumId: number): AiScope => ({ kind: 'album', albumId })
  addPhotos(one, { ids: ['a'] })
  addPhotos(two, { ids: ['a', 'b'] })
  const plan = { task: 'ocr' as const, model: ocr, mode: 'on-demand' as const, scopes: [] }
  assert.throws(() => ai.configure({ ...plan, scopes: [scope] }))
  ai.configure(plan)
  assert.deepEqual(await ai.extractText('a'), result)
  assert.equal(ai.ocr('a'), null)
  assert.deepEqual(await ai.ensureOcr('b'), result)
  assert.deepEqual([...ai.ocrRows([two])], [])
  ai.configure({ ...plan, mode: 'eager', scopes: [album(one)] })
  await until(() => status('ocr').status === 'idle')
  assert.deepEqual([...ai.ocrRows([one, two])].map(r => r.photoId), ['a'])
  assert.deepEqual([...ai.ocrRows([two])], [])
  ai.configure({ ...plan, mode: 'eager', scopes: [album(one), album(two)] })
  await until(() => status('ocr').status === 'idle')
  ai.clear('ocr', [album(one)])
  assert.deepEqual([...ai.ocrRows([one])], [])
  assert.equal([...ai.ocrRows([two])].length, 2)
  removePhotos(two, { ids: ['a'] })
  assert.deepEqual([...ai.ocrRows([two])].map(r => r.photoId), ['b'])
  ai.clearOcr('b')
  assert.equal(ai.ocr('b'), null)
  assert.equal(status('ocr').status, 'paused')
})

test('暂停中止在途请求，重启恢复，扫描事件只增量补齐，清除不回写', async () => {
  const unwatch = watchAi()
  let release!: () => void
  try {
    hold = new Promise<void>(resolve => { release = resolve })
    ai.configure({ task: 'clip', mode: 'eager', scopes: [scope], model: clip })
    await until(() => calls.length > 0)
    ai.action('clip', 'pause')
    release()
    hold = undefined
    await delay(20)
    closeDB()
    prepareDB()
    resumeAi()
    assert.equal(status().status, 'paused')
    assert.equal(ai.vector('a'), null)
    ai.action('clip', 'resume')
    await until(() => status().status === 'idle')
    assert(ai.vector('a'))
    insert('c')
    broadcastEvent({ type: 'albums-changed' })
    await until(() => !!ai.vector('c'))
    assert.equal(calls.length, 3)
    insert('d')
    hold = new Promise<void>(resolve => { release = resolve })
    resumeAi()
    await until(() => calls.length === 4)
    ai.clear('clip', [scope])
    release()
    await delay(20)
    assert.deepEqual([...ai.vectors()], [])
  } finally { unwatch(); hold = undefined; release?.() }
})

test('人物模块独立注册，准备、落库、激活顺序与同模型重建', async () => {
  const plan = { task: 'facial-recognition' as const, mode: 'eager' as const, scopes: [scope], model: faces }
  assert.throws(() => ai.configure(plan))
  const events: string[] = []
  const unregister = registerAiModule('facial-recognition', {
    async prepare() { events.push('prepare') },
    save() { events.push('save') },
    activate() { events.push('activate') },
  })
  try {
    ai.configure(plan)
    await until(() => status(plan.task).status === 'idle')
    assert.deepEqual(events, ['prepare', 'save', 'activate'])
    await ai.ensureFaces('a')
    assert.equal(calls.length, 1)
    ai.rebuildFaces()
    await until(() => status(plan.task).status === 'idle')
    assert.equal(calls.length, 2)
    assert.equal(events.at(-1), 'activate')
  } finally { unregister() }
})

test('服务中断保留已完成进度，恢复只补缺失，用户暂停优先于自动续跑', async () => {
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes: [scope], model: clip }
  ai.configure(plan)
  await until(() => status().status === 'idle')
  insert('c')
  const url = process.env.PHOTOMAP_AI_URL
  process.env.PHOTOMAP_AI_URL = 'http://127.0.0.1:1'
  try {
    resumeAi()
    await until(() => status().status === 'failed')
    assert.equal(status().error, 'offline')
    assert.deepEqual(status().coverage, { total: 2, analysed: 1, pending: 1, failed: 0 })
    assert(ai.vector('a'))
    ai.action('clip', 'pause')
  } finally { process.env.PHOTOMAP_AI_URL = url }
  resumeAi(true)
  assert.equal(status().status, 'paused')
  ai.action('clip', 'resume')
  await until(() => status().status === 'idle')
  assert.equal(calls.length, 2)
  assert(ai.vector('c'))
  insert('d')
  fs.unlinkSync(root + '/d.jpg')
  resumeAi()
  await until(() => status().status === 'failed')
  assert.equal(status().coverage.failed, 1)
  assert.equal(status().coverage.analysed, 2)
  assert.equal(status().error, 'image')
  assert.equal(loadJob('clip').error, null)
})

test('切换范围与移除照片不让在途结果回写，重新连接数据库不恢复旧请求', async () => {
  const plan = { task: 'clip' as const, mode: 'eager' as const, scopes: [scope], model: clip }
  let release!: () => void
  try {
    hold = new Promise<void>(resolve => { release = resolve })
    ai.configure(plan)
    await until(() => calls.length === 1)
    ai.configure({ ...plan, scopes: [{ kind: 'library', root: other }] })
    release()
    hold = undefined
    await until(() => status().status === 'idle')
    assert.equal(ai.vector('a'), null)
    assert(ai.vector('b'))
    hold = new Promise<void>(resolve => { release = resolve })
    ai.configure(plan)
    await until(() => calls.length === 3)
    getDB().exec("DELETE FROM photos WHERE id='a'")
    release()
    hold = undefined
    await until(() => status().status === 'idle')
    assert.equal(getDB().prepare("SELECT count(*) FROM ai_results WHERE photoId='a'").pluck().get(), 0)
    insert('c')
    hold = new Promise<void>(resolve => { release = resolve })
    resumeAi()
    await until(() => calls.length === 4)
    const reset = suspendAi()
    closeDB()
    prepareDB()
    reset()
    release()
    await delay(20)
    assert.equal(ai.vector('c'), null)
  } finally { release?.(); hold = undefined }
})

test('删除正在识别的相册丢弃这张结果，保留另一本的范围并继续', async () => {
  const a = createAlbum({ name: 'a' }).id
  const b = createAlbum({ name: 'b' }).id
  addPhotos(a, { ids: ['a'] })
  addPhotos(b, { ids: ['b'] })
  const scopes = [a, b].map(albumId => ({ kind: 'album' as const, albumId }))
  let release!: () => void
  try {
    hold = new Promise<void>(resolve => { release = resolve })
    ai.configure({ task: 'ocr', mode: 'eager', scopes, model: ocr })
    await until(() => calls.length === 1)
    getDB().prepare('DELETE FROM albums WHERE id=?').run(a)
    release()
    hold = undefined
    await until(() => ['idle', 'failed'].includes(status('ocr').status))
    assert.equal(status('ocr').status, 'idle')
    assert.deepEqual(status('ocr').scopes, [scopes[1]])
    assert.equal(ai.ocr('a'), null)
    assert.deepEqual(ai.ocr('b'), result)
  } finally { release?.(); hold = undefined }
})

test('服务未就绪和重置期间拒绝新推理，不读取临时主库', async () => {
  model = { ...clip, ready: false }
  ai.configure({ task: 'clip', mode: 'eager', scopes: [scope], model: clip })
  await until(() => status().status === 'failed')
  assert.equal(status().error, 'model')
  assert.equal(status().coverage.pending, 1)
  assert.equal(calls.length, 0)
  const release = suspendAi()
  try {
    assert.throws(() => ai.activeModel('clip'), { code: 'cancelled' })
    assert.throws(() => [...ai.vectors()], { code: 'cancelled' })
    assert.throws(() => ai.encodeText('test'), { code: 'cancelled' })
    assert.throws(() => ai.clear('clip', [scope]), { code: 'cancelled' })
  } finally { release() }
  model = clip
  resumeAi(true)
  await until(() => status().status === 'idle')
  assert.equal(calls.length, 1)
})
