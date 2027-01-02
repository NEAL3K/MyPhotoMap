import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { aiState } from '../../web/src/composables/ai'
import { aiApi, immichProtocol, type AiFeature, type AiState, type ModelFile, type ModelOption } from '../../web/src/utils/aiApi'
import { chosenOption, immichSupport, modelName, modelSources, modelTag, usableCount, usingImmich } from '../../web/src/components/ai/models'
import { gapReason, libraryView, serviceProblem } from '../../web/src/components/ai/status'
import { blockedReason } from '../../web/src/components/nav/searchBlocked'
import { formatModelSize } from '../../web/src/utils/fileSize'

const file: ModelFile = { task: 'clip', modelName: 'siglip2-b16-224-fp16', revision: 'one', source: 'example', license: 'test',
  requiresAcceptance: true, ready: false, downloadable: true, bytes: 785_300_000, downloadedBytes: 0, status: 'missing', error: null }
const option: ModelOption = { ...file, usable: false }
const library = { root: 'C:/a', enabled: true, saved: true, state: 'done' as const, total: 9, analysed: 2, failed: 0, usable: 7 }
const feature: AiFeature = { task: 'clip', provider: 'ai', model: { modelName: file.modelName, revision: 'one' }, ready: true,
  options: [{ ...option, revision: 'two' }, option], active: null, switching: false, error: null, libraries: [library, { ...library, root: null, usable: 3 }] }
const state: AiState = { source: 'none', configured: false, address: '', connected: true, connecting: false, failure: null, paused: false, running: null,
  preparation: { photos: 4, recommended: 8, memoryGb: 0.5, options: [2, 4, 8] }, features: [feature] }

test('模型按编号和版本认，名称和档次照设置页的写法，大小按 1000 换算', () => {
  assert.equal(chosenOption(feature), option)
  assert.equal(chosenOption({ ...feature, model: { modelName: file.modelName, revision: 'gone' } }), undefined)
  assert.deepEqual(['embeddinggemma-2-70-fp16', 'siglip2-b16-224-fp16', 'siglip2-b16-224', 'PP-OCRv6_medium', 'PP-OCRv6_small'].map(modelTag),
    ['高性能', '轻量', '', '高性能', '轻量'])
  assert.notEqual(modelName('siglip2-b16-224'), modelName('siglip2-b16-224-fp16'))
  assert.equal(modelName('buffalo_l'), 'buffalo_l')
  assert.equal(formatModelSize(file.bytes), '785.3 MB')
  // 换模型时说的张数是现在能用的，不是新模型已经识别的
  assert.equal(usableCount(feature), 10)
})

test('许可清单逐项展示用途与来源，旧服务、单一来源或不支持的清单沿用原来源', () => {
  const first = 'https://example.org/a/model'
  const second = 'https://example.org/b/model'
  const sources: ModelFile['sources'] = [
    { role: 'detection', source: first }, { role: 'recognition', source: second },
    { role: 'orientation', source: first }, { role: 'model', source: second },
  ]
  assert.deepEqual(modelSources({ ...file, sources }), [
    { role: '文字检测', source: first }, { role: '文字识别', source: second },
    { role: '方向识别', source: first }, { role: '模型', source: second },
  ])
  assert.deepEqual(modelSources(file), [])
  assert.deepEqual(modelSources({ ...file, sources: [sources[0]] }), [])
  assert.deepEqual(modelSources({ ...file, sources: [sources[0], sources[2]] }), [])
  for (const other of [{ role: 'unsupported', source: second }, { role: 'model', source: 'invalid' },
    { role: 'model', source: second + '?test=1' }, { role: 'model', source: 'http://example.org' }]) {
    assert.deepEqual(modelSources({ ...file, sources: [sources[0], other] as ModelFile['sources'] }), [])
  }
})

test('有识别结果时关闭以后照样能搜。照片里的字不连服务也能搜，搜图要连接', () => {
  const show = (patch: Partial<AiFeature>, connected = true) => {
    aiState.value = { ...state, connected, features: [{ ...feature, ...patch }, { ...feature, task: 'ocr', ...patch }] }
    return [blockedReason('clip'), blockedReason('ocr')]
  }
  const none = { ...library, usable: 0 }
  const off = { ...library, enabled: false }
  assert.deepEqual(show({ libraries: [off] }), ['', ''])
  assert.deepEqual(show({ libraries: [off] }, false), ['没有连接 MyPhotoMap AI', ''])
  assert.deepEqual(show({ libraries: [none], ready: false }), ['还没有下载模型', '还没有下载模型'])
  assert.deepEqual(show({ libraries: [none] }), ['还没有识别照片', '还没有识别照片'])
  assert.deepEqual(show({ libraries: [{ ...none, enabled: false }] }), ['未开启', '未开启'])
  assert.equal(blockedReason('name'), '')
  aiState.value = undefined
  assert.equal(blockedReason('clip'), '')
})

test('没连上时写明正在连接、没有连接或具体原因，已经识别的张数还在', () => {
  const waiting = { ...library, state: 'waiting' as const }
  const text = (patch: Partial<AiState>, row = waiting, f = feature) => { aiState.value = { ...state, ...patch }; return libraryView(f, row).text }
  assert.equal(text({ connected: false, connecting: true }, { ...waiting, analysed: 0 }), '正在连接 MyPhotoMap AI')
  assert.equal(text({ connected: false }), '已识别 2 / 9 张，没有连接 MyPhotoMap AI')
  assert.equal(text({ connected: false, failure: { code: 'timeout', message: '识别服务响应超时' } }), '已识别 2 / 9 张，识别服务响应超时')
  // MT Photos AI 单独连接，不看 MyPhotoMap AI 有没有连上
  const mt = { ...feature, provider: 'mt' as const }
  assert.equal(serviceProblem(mt), '')
  assert.equal(text({}, waiting, { ...mt, ready: false }), '已识别 2 / 9 张，没有连接 MT Photos AI')
  assert.equal(serviceProblem(feature), '')
  aiState.value = undefined
})

test('兼容入口必须由后端明确提供，环境变量连接不提供切换', () => {
  assert.equal(immichSupport(state), undefined)
  const immich = { protocol: immichProtocol, supportedModels: ['test'], installedModels: null } as const
  const next = { ...state, immich: { ...immich, supportedModels: ['test'] } }
  assert.equal(immichSupport(next), next.immich)
  assert.equal(usingImmich(next), false)
  assert.equal(usingImmich({ ...next, immich: { ...next.immich, installedModels: ['test'] } }), true)
  assert.equal(immichSupport({ ...next, source: 'env' }), undefined)
  assert.equal(immichSupport({ ...next, immich: { ...next.immich, protocol: 'other' as typeof immichProtocol } }), undefined)
})

test('请求只走应用会话。下载默认未同意许可，兼容连接不附加密钥或自动连接选项', async t => {
  const token = randomUUID()
  const calls: { path: string; body: unknown; method?: string }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/session') return Response.json({ token })
    assert.equal(new Headers(init?.headers).get('X-PhotoMap-Token'), token)
    calls.push({ path, body: init?.body && JSON.parse(String(init.body)), method: init?.method })
    return Response.json({})
  })
  const identity = { task: file.task, modelName: file.modelName, revision: file.revision }
  const params = { protocol: immichProtocol, address: 'http://127.0.0.1:12345', installedModels: ['test'], trustedOffline: true } as const
  const input = { ...params, installedModels: [...params.installedModels], key: randomUUID(), auto: true }
  await aiApi.state()
  await aiApi.setSwitch('clip', ['C:/a', null], false)
  await aiApi.setPreparation(4)
  await aiApi.chooseModel(option)
  await aiApi.transfer('download', option)
  await aiApi.transfer('download', option, true)
  await aiApi.clear('clip', [null])
  await aiApi.immich(false, input)
  await aiApi.immich(true, input)
  assert.deepEqual(calls, [
    { path: '/api/ai/state', method: 'GET', body: undefined },
    { path: '/api/ai/switch', method: 'PUT', body: { task: 'clip', roots: ['C:/a', null], enabled: false } },
    { path: '/api/ai/preparation', method: 'PUT', body: { photos: 4 } },
    { path: '/api/ai/model', method: 'PUT', body: identity },
    { path: '/api/ai/models/download', method: 'POST', body: { ...identity, accepted: false } },
    { path: '/api/ai/models/download', method: 'POST', body: { ...identity, accepted: true } },
    { path: '/api/ai/clear', method: 'POST', body: { task: 'clip', roots: [null], confirm: true } },
    { path: '/api/ai/check', method: 'POST', body: params },
    { path: '/api/ai/connection', method: 'PUT', body: params },
  ])
})

test('画面相似按本图库说明搜图缺口，不混入其他图库的关闭和失败状态', () => {
  const local: AiState = { ...state, features: [{ ...feature, libraries: [
    { ...library, enabled: false, state: 'off' },
    { ...library, root: null, failed: 3 },
  ] }] }
  assert.equal(gapReason(local, 'clip', library), '搜图未开启')
  assert.equal(gapReason(local, 'clip', { root: null }), '3 张失败')
  local.features[0].libraries[1].state = 'waiting'
  assert.equal(gapReason({ ...local, paused: true }, 'clip', { root: null }), '识别已暂停')
  local.features[0].libraries[1].state = 'missing'
  assert.equal(gapReason(local, 'clip', { root: null }), '还没有下载模型')
})

test('全库和单库核对都显示当前阶段，列表和关系图共用进度，等待搜图不标黄', async () => {
  const { duplicateStatus } = await import('../../web/src/composables/duplicates')
  const lib = { root: 'C:/a', name: 'A' }
  const status = { ...lib, auto: true, total: 10, exact: 0, similar: 0, available: 0, model: false }
  const task = { id: 'test', kind: 'compare' as const, target: null, status: 'running' as const, cancelling: false,
    processed: 4, total: 5, comparePhase: 'files' as const, createdAt: '', startedAt: '', finishedAt: null }
  const global = duplicateStatus(lib, status, [task])
  assert.equal(global.task, task)
  assert.equal(global.short, '检查文件 80%')
  assert.equal(global.items[0].text, global.short)
  assert.equal(global.items[0].progress, 0.8)
  const local = duplicateStatus(lib, status, [{ ...task, target: lib.root, comparePhase: 'duplicates', processed: 1 }])
  assert.equal(local.short, '查找重复文件 20%')
  assert.equal(local.progress, 0.2)
  const waiting = duplicateStatus(lib, { ...status, exact: 10 }, [])
  assert.equal(waiting.tone, '')
  assert.equal(waiting.items[1].tone, '')
})

test('删除通知和重连保留识别设置，失败可重试，迟到的响应不能覆盖新值', async t => {
  const { createRenderer } = await import('vue')
  const { allowAi, useAi, refreshAi, aiError } = await import('../../web/src/composables/ai')
  const original = globalThis.WebSocket
  let send!: (event: object) => void
  class Socket {
    onmessage!: (message: { data: string }) => void
    constructor() { send = event => this.onmessage({ data: JSON.stringify(event) }) }
    close() {}
  }
  Object.assign(globalThis, {
    WebSocket: Socket,
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost' }, setTimeout }),
  })
  t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const reads: { resolve: (s: AiState) => void; reject: (e: Error) => void }[] = []
  t.mock.method(aiApi, 'state', () => new Promise<AiState>((resolve, reject) => reads.push({ resolve, reject })))
  const app = createRenderer({
    createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  }).createApp({ setup() { useAi(); return () => null } })
  t.after(() => {
    app.unmount()
    Reflect.deleteProperty(globalThis, 'window')
    Object.assign(globalThis, { WebSocket: original })
    aiState.value = undefined
  })
  aiState.value = state
  app.mount({})
  allowAi()
  send({ type: 'connected' })
  send({ type: 'photos-changed', invalidated: true })
  assert.equal(aiState.value, state)
  const stale = refreshAi()
  send({ type: 'connected' })
  assert.equal(aiState.value, state)
  reads[1].reject(new Error('offline'))
  await refreshAi()
  assert.equal(aiError.value, 'offline')
  assert.equal(aiState.value, state)
  const fresh = refreshAi()
  const next = { ...state, paused: true }
  reads[2].resolve(next)
  await fresh
  reads[0].resolve(state)
  await stale
  assert.equal(aiState.value, next)
  assert.equal(aiError.value, '')
})
