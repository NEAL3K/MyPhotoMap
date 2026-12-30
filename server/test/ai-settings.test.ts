import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { modelKey } from '../src/services/ai/client'
import { aiApi, immichProtocol, type AiModel, type AiState, type AiStatus, type ModelFile } from '../../web/src/utils/aiApi'
import { deviceText, identity, immichSupport, modelOptions, modelSources, peoplePlan, planKey, scopeNames, scopeRows, startBlocker, taskActions, taskText, type Choice } from '../../web/src/components/ai/analysis'

const model: AiModel = { task: 'clip', modelName: 'sample', revision: 'one', preprocessing: 'rgb',
  dimension: 2, normalization: 'l2', device: 'cpu', ready: true }
const file: ModelFile = { task: 'clip', modelName: 'sample', revision: 'one', source: 'example', license: 'test',
  requiresAcceptance: true, ready: false, downloadable: true, bytes: 1024, downloadedBytes: 0, status: 'missing', error: null }
const coverage = { total: 7, analysed: 5, pending: 2, failed: 0 }
const active: AiStatus = { task: 'clip', model, activeModel: model, status: 'running', mode: 'eager',
  scopes: [{ kind: 'album', albumId: 1 }], error: null, coverage, activeCoverage: coverage }

test('显示模型切换的规则与图库一致，文件清单不能单独推断可用模型或运行设备', () => {
  for (const patch of [{ revision: 'two' }, { preprocessing: 'new' }, { modelName: 'other' },
    { dimension: 3 }, { normalization: 'none' }, { device: 'cuda', actualDevice: 'cpu' }, { ready: false }]) {
    const other = { ...model, ...patch }
    assert.equal(identity(model) === identity(other), modelKey(model) === modelKey(other))
  }
  const options = modelOptions('clip', { protocolVersion: 1, serviceVersion: 'test', features: ['clip'], models: [model] },
    [{ ...file, revision: 'two' }, { ...file, task: 'ocr' }])
  assert.equal(options.length, 2)
  assert.equal(options[0].file, undefined)
  assert.equal(options[1].model, undefined)
  assert.equal(deviceText('directml'), 'DirectML')
  assert.equal(deviceText('dml'), 'DirectML')
  assert.equal(deviceText('cpu'), 'CPU')
  assert.equal(deviceText('cuda'), 'CUDA')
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

test('同名相册和图库按稳定标识勾选。清除从空选择开始，调整顺序不重复启动', () => {
  const choices: Choice[] = [
    { scope: { kind: 'album', albumId: 2 }, label: 'A', count: 0 },
    { scope: active.scopes[0], label: 'A', count: 7 },
    { scope: { kind: 'library', root: null }, label: 'A', count: 7 },
  ]
  assert.deepEqual(scopeRows(choices, active.scopes, 'album', 'a').map(r => [r.state, r.count]), [['checked', 7], ['none', 0]])
  assert.equal(scopeRows(choices, active.scopes, 'library', '')[0].state, 'none')
  assert.ok(scopeRows(choices, [], 'album', '').every(r => r.state === 'none'))
  assert.equal(scopeNames(active.scopes, choices), '相册「A」')
  const scopes = choices.map(c => c.scope)
  assert.equal(planKey({ ...active, scopes }), planKey({ ...active, scopes: [...scopes].reverse() }))
  assert.notEqual(planKey(active), planKey({ ...active, scopes }))
})

test('任务状态分开处理停服、暂停、重试、完成和关闭', () => {
  const caps = { protocolVersion: 1 as const, serviceVersion: 'test', features: [model.task], models: [model] }
  assert.deepEqual(taskActions(active, caps), ['pause', 'cancel'])
  assert.deepEqual(taskActions({ ...active, status: 'paused' }, caps), ['resume', 'cancel'])
  const lost: AiStatus = { ...active, status: 'failed', error: 'offline' }
  assert.deepEqual(taskActions(lost, null), ['cancel'])
  assert.deepEqual(taskActions(lost, { ...caps, models: [] }), ['cancel'])
  assert.deepEqual(taskActions(lost, caps), ['retry', 'cancel'])
  assert.equal(taskText(lost), '连接中断')
  assert.equal(taskText({ ...lost, mode: 'off' }), '已关闭')
  assert.deepEqual(taskActions({ ...lost, mode: 'off' }, caps), [])
  const complete: AiStatus = { ...active, status: 'idle', coverage: { ...coverage, analysed: 7, pending: 0 } }
  assert.equal(taskText(complete), '已完成')
  assert.deepEqual(taskActions(complete, caps), [])
})

test('人物计划只在人物模块明确支持时开放，已有识别结果的 MT 用户须预建覆盖原范围', () => {
  const state: AiState = { source: 'auto', configured: true, address: '', tasks: [] }
  const mt = { provider: 'mt', aiAvailable: true, hasFaces: true, mtModel: 'buffalo_l' } as const
  assert.equal(peoplePlan({ hasFaces: true }, state), undefined)
  assert.equal(peoplePlan({ ...mt, aiAvailable: false }, state), undefined)
  assert.equal(peoplePlan(mt, { ...state, immich: { protocol: immichProtocol, supportedModels: ['test'], installedModels: ['test'] } }), undefined)
  assert.deepEqual(peoplePlan(mt, state), { used: true, mt: true, first: true, switching: false, requireCoverage: true })
  assert.equal(peoplePlan({ ...mt, switching: true }, state)?.switching, true)
  assert.equal(peoplePlan({ ...mt, hasFaces: false }, state)?.requireCoverage, false)
  assert.equal(peoplePlan({ ...mt, provider: 'ai' }, state)?.requireCoverage, false)
  const unused = { provider: 'mt', aiAvailable: true, hasFaces: false, mtModel: '', folders: [], connected: false, ai: null } as const
  assert.deepEqual(peoplePlan(unused, state), { used: false, mt: false, first: true, switching: false, requireCoverage: false })
  assert.equal(peoplePlan({ ...unused, connected: true }, state)?.mt, true)
  // 有 AI 计划时 connected 说的是 MyPhotoMap AI，不能当作用过 MT Photos AI。
  const ai = { mode: 'eager', status: 'running', error: null } as const
  assert.equal(peoplePlan({ ...unused, connected: true, ai }, state)?.used, false)
  assert.equal(peoplePlan({ ...unused, provider: 'ai', mtModel: null, connected: true, ai }, state)?.used, false)
  const face: AiModel = { ...model, task: 'facial-recognition', modelName: 'buffalo_l' }
  const options = modelOptions(face.task, { protocolVersion: 1, serviceVersion: 'test', features: [face.task],
    models: [{ ...face, modelName: 'other' }, face] }, [])
  assert.deepEqual(options.map(o => o.model), [face])
})

test('不能开始时写明最先缺的一项，按当前设置分析完后不显示按钮', () => {
  const off: AiStatus = { ...active, mode: 'off', status: 'idle', model: null, activeModel: null, scopes: [] }
  const missing = { id: 'x', title: '', file }
  const ready = modelOptions('clip', { protocolVersion: 1, serviceVersion: 'test', features: ['clip'], models: [model] }, [])[0]
  const draft = { mode: 'eager' as const, scopes: active.scopes, option: ready, options: [ready], connected: true, checking: false }
  assert.equal(startBlocker(off, { ...draft, option: undefined, options: [], connected: false }), '先连接识别服务')
  assert.equal(startBlocker(off, { ...draft, option: missing, scopes: [] }), '先下载模型')
  assert.equal(startBlocker(off, { ...draft, mode: 'on-demand', option: missing }), '先下载模型')
  assert.equal(startBlocker(off, { ...draft, option: { ...missing, file: { ...file, downloadable: false } } }), '先导入模型')
  assert.equal(startBlocker(off, { ...draft, scopes: [] }), '先选择范围')
  assert.equal(startBlocker(off, draft), '')
  assert.equal(startBlocker(off, { ...draft, mode: 'off' }), null)
  const complete: AiStatus = { ...active, status: 'idle', coverage: { ...coverage, analysed: 7, pending: 0 } }
  assert.equal(startBlocker(complete, draft), null)
  assert.equal(startBlocker(complete, { ...draft, option: undefined, options: [], connected: false }), null)
  assert.equal(startBlocker({ ...complete, coverage }, draft), '')
})

test('兼容入口必须由后端明确提供，环境变量连接不提供切换', () => {
  const state: AiState = { source: 'none', configured: false, address: '', tasks: [] }
  assert.equal(immichSupport(state), undefined)
  state.immich = { protocol: immichProtocol, supportedModels: ['test'], installedModels: null }
  assert.equal(immichSupport(state), state.immich)
  assert.equal(immichSupport({ ...state, source: 'env' }), undefined)
  assert.equal(immichSupport({ ...state, immich: { ...state.immich, protocol: 'other' as typeof immichProtocol } }), undefined)
})

test('请求只走应用会话。下载默认未授权，预览不启动，兼容连接不附加密钥或自动连接选项', async t => {
  const token = randomUUID()
  const calls: { path: string; body: unknown; method?: string }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/session') return Response.json({ token })
    assert.equal(new Headers(init?.headers).get('X-PhotoMap-Token'), token)
    calls.push({ path, body: init?.body && JSON.parse(String(init.body)), method: init?.method })
    return Response.json({})
  })
  await aiApi.status()
  await aiApi.preview({ task: 'clip', mode: 'eager', model, scopes: active.scopes })
  assert.deepEqual(calls.map(c => c.path), ['/api/ai/status', '/api/ai/preview'])
  assert.equal(calls[0].body, undefined)
  await aiApi.transfer('download', file)
  const listed: ModelFile = { ...file, sources: [
    { role: 'model', source: 'https://example.org/a' }, { role: 'orientation', source: 'https://example.org/b' },
  ] }
  await aiApi.transfer('download', listed, true)
  const identity = { task: file.task, modelName: file.modelName, revision: file.revision }
  assert.deepEqual(calls[2].body, { ...identity, accepted: false })
  assert.deepEqual(calls[3].body, { ...identity, accepted: true })
  const params = { protocol: immichProtocol, address: 'http://127.0.0.1:12345', installedModels: ['test'], trustedOffline: true } as const
  const input = { ...params, installedModels: [...params.installedModels], key: randomUUID(), auto: true }
  await aiApi.immich(false, input)
  await aiApi.immich(true, input)
  assert.deepEqual(calls.slice(4), [
    { path: '/api/ai/check', method: 'POST', body: params },
    { path: '/api/ai/connection', method: 'PUT', body: params },
  ])
  await assert.rejects(aiApi.configure(active, () => { throw new Error('changed') }), /changed/)
  assert.equal(calls.length, 6)
  await aiApi.clear('clip', active.scopes, () => {})
  assert.deepEqual(calls[6].body, { task: 'clip', scopes: active.scopes, confirm: true })
})
