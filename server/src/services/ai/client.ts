import http from 'node:http'
import type { Socket } from 'node:net'
import { ApiError } from '../../utils/apiError'
import { cleanFaceKey, normalizeFaceAddress } from '../faceClient'
import { immichModel, immichProtocol, immichSample, selectedModels, type ImmichConnection } from './immich'
import { createAccountAgent, VERIFY_MS } from './peer'
import {
  aiTasks, modelSourceRoles, type FallbackReason, type AiCapabilities, type AiModel, type AiFailure, type AiPicture, type AiResults,
  type AiTask, type ModelDownload, type ModelInfo, type ModelSource, type OcrResult,
} from './contracts'

export const messages: Record<AiFailure, string> = {
  offline: '无法连接识别服务', key: '识别服务密钥无效', protocol: '识别服务返回的数据无效',
  model: '所选模型不可用或已变更', timeout: '识别服务响应超时', image: '无法读取照片',
  cancelled: '识别已停止', storage: '无法保存识别结果',
  location_missing: '找不到存放模型的文件夹，请检查移动硬盘是否已连接',
}
export class AiError extends Error {
  constructor(public code: AiFailure) { super(messages[code]) }
}
export type AiConnection =
  | { address: string; key: string; protocol?: never; automatic?: true }
  | (ImmichConnection & { key?: never; automatic?: never })
const agent = new http.Agent({ keepAlive: true, maxSockets: 2 })
const automaticAgent = createAccountAgent()
// 每次 connection() 都给出独立对象。只在本机跟踪该次请求用的连接，不放进服务响应。
const sockets = new WeakMap<AiConnection, Socket>()
export const socketOf = (service: AiConnection) => sockets.get(service)
const devices = new WeakMap<AiResults[AiTask], string>()
export const deviceOf = (result: AiResults[AiTask]) => devices.get(result) ?? null
export function withDevice<T extends AiResults[AiTask]>(result: T, device: unknown) {
  if (device === 'cpu' || device === 'cuda' || device === 'directml') devices.set(result, device)
  return result
}

/** 直接使用本机套接字，不使用系统代理、不跟随重定向，从不转发服务原文。 */
type Endpoint = '/v1/release' | '/ping' | '/v1/capabilities' | '/predict' | '/v1/models' | '/v1/models/download' | '/v1/models/cancel'
async function request(service: AiConnection, path: Endpoint, signal?: AbortSignal, form?: FormData | ModelDownload, meta?: { device?: unknown; shared?: boolean; fallback?: FallbackReason }): Promise<unknown> {
  const url = new URL(path, normalizeFaceAddress(service.address))
  const headers: Record<string, string> = {}
  if (service.protocol) {
    if (path !== '/ping' && path !== '/predict') throw new ApiError(409, '此识别服务不支持模型管理')
  } else if (path !== '/ping') headers.Authorization = 'Bearer ' + cleanFaceKey(service.key)
  if (meta?.shared) headers['X-PhotoMap-AI-Residency'] = 'shared'
  let data: Buffer | undefined
  if (form instanceof FormData) {
    const body = new Response(form)
    data = Buffer.from(await body.arrayBuffer())
    headers['Content-Length'] = String(data.length)
    headers['Content-Type'] = body.headers.get('Content-Type')!
  } else if (form) {
    data = Buffer.from(JSON.stringify(form))
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = String(data.length)
  }
  const limit = form ? 120_000 : 5000
  const late = new AbortController()
  // 自动连接先核对对方账户才能发请求，这段时间另算，服务本身仍要在 limit 内答复
  let timer = setTimeout(() => late.abort(), service.automatic ? Math.max(limit, VERIFY_MS + 1000) : limit)
  return new Promise((resolve, reject) => {
    const fail = (code: AiFailure) => reject(new AiError(code))
    const disconnected = () => fail(signal?.aborted ? 'cancelled' : late.signal.aborted ? 'timeout' : 'offline')
    const req = http.request(url, {
      agent: service.automatic ? automaticAgent : agent, headers, method: form || path === '/v1/release' ? 'POST' : 'GET', signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
    }, (res) => {
      sockets.set(service, res.socket)
      const status = res.statusCode
      if (meta && !service.protocol) meta.device = res.headers['x-photomap-ai-device']
      if (meta?.shared && status === 200) {
        const residency = res.headers['x-photomap-ai-residency']
        const reason = res.headers['x-photomap-ai-fallback-reason']
        if (residency === 'fallback') {
          meta.fallback = reason === 'oom' || reason === 'worker-exit' || reason === 'device-unavailable' ? reason : 'other'
        } else if (residency !== 'shared') meta.fallback = 'unsupported'
      }
      const management = path === '/v1/models/download' || path === '/v1/models/cancel'
      const failed = status !== 200 && !(management && status === 202)
      if (failed && (status === 401 || status === 403)) {
        res.destroy()
        return fail(service.protocol ? 'protocol' : 'key')
      }
      let size = 0
      const chunks: Buffer[] = []
      res.on('error', disconnected)
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 16 * 1024 * 1024) {
          fail('protocol')
          res.destroy()
        } else chunks.push(chunk)
      })
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (failed) return reject(refusal(body, status ?? 0, management, !!form))
        if (path === '/ping') return body.trim() === 'pong' ? resolve(null) : fail('protocol')
        try {
          const json = JSON.parse(body)
          resolve(json)
        } catch { fail('protocol') }
      })
    })
    if (service.automatic && !form) req.once('socket', () => {
      clearTimeout(timer)
      timer = setTimeout(() => late.abort(), limit)
    })
    req.once('close', () => clearTimeout(timer))
    req.on('error', disconnected)
    req.end(data)
  })
}

const refusals = new Map([
  ['unknown_model', '模型不存在'], ['license_required', '请先接受模型许可协议'],
  ['offline_only', '离线模式下无法下载模型'], ['busy', '模型正在使用，请稍后重试'],
])
/** 服务拒绝时只看它给的错误码，不转发原文 */
function refusal(body: string, status: number, management: boolean, sent: boolean): Error {
  let detail: unknown
  try { detail = JSON.parse(body)?.detail } catch { /* 不是 JSON，按状态码判断 */ }
  if (detail === 'location_missing') return new AiError('location_missing')
  if (management && [409, 422, 429].includes(status)) {
    return new ApiError(status, refusals.get(String(detail)) ?? '模型操作失败')
  }
  return new AiError(sent && [404, 409, 503].includes(status) ? 'model' : 'protocol')
}

function valid(value: unknown): asserts value {
  if (!value) throw new AiError('protocol')
}
function record(value: unknown): Record<string, unknown> {
  valid(value && typeof value === 'object' && !Array.isArray(value))
  const obj = value as Record<string, unknown>
  valid(!obj.error && !obj.message && !obj.msg && !obj.detail && !obj.errors)
  return obj
}
function label(value: unknown): string {
  valid(typeof value === 'string' && value.trim() && value.length <= 256)
  return value
}
export function isAiTask(v: unknown): v is AiTask { return aiTasks.some(t => t === v) }
export function parseModel(value: unknown): AiModel {
  const { task, modelName, revision, preprocessing, dimension, normalization, device, ready, actualDevice } = record(value)
  valid(isAiTask(task) && typeof ready === 'boolean')
  valid(task === 'ocr' ? dimension === null : Number.isSafeInteger(dimension) && Number(dimension) > 0 && Number(dimension) <= 65536)
  return { task, modelName: label(modelName), revision: label(revision), preprocessing: label(preprocessing),
    dimension: dimension as number | null, normalization: label(normalization), device: label(device), ready,
    ...(actualDevice === undefined ? {} : { actualDevice: actualDevice === null ? null : label(actualDevice) }) }
}

/** 设备和驻留状态不改变模型身份。修改派生图或 entries 参数时同步更新本地版本。 */
export function modelKey(m: AiModel): string {
  return JSON.stringify(['jpeg-v1', m.task, m.modelName, m.revision, m.preprocessing, m.dimension, m.normalization])
}

export const ping = (service: AiConnection, signal?: AbortSignal) => request(service, '/ping', signal)

export async function capabilities(service: AiConnection, signal?: AbortSignal, task?: AiTask): Promise<AiCapabilities> {
  await ping(service, signal)
  if (service.protocol) {
    const models: AiModel[] = []
    for (const mapping of selectedModels(service, task)) {
      const picture = await immichSample()
      if (mapping.task === 'clip') {
        const image = await predict(service, 'clip', mapping, picture, signal)
        const text = await predict(service, 'clip', mapping, '蓝色数字 12345', signal)
        if (image.every((n, i) => n === text[i])) throw new AiError('model')
        models.push(immichModel(service, mapping, [image, text]))
      } else {
        const result = await predict(service, 'ocr', mapping, picture, signal)
        if (result.text.join('') !== '12345') throw new AiError('model')
        models.push(immichModel(service, mapping, result))
      }
    }
    if (!models.length) throw new AiError('model')
    return { protocolVersion: service.protocol, serviceVersion: null, features: models.map(m => m.task), models }
  }
  const { protocolVersion, serviceVersion, features, models, gpuResidency, gpuMemoryGb } = record(await request(service, '/v1/capabilities', signal))
  valid(protocolVersion === 1 && Array.isArray(features) && Array.isArray(models))
  const parsed = models.map(parseModel)
  const seen = new Set<string>()
  for (const m of parsed) {
    const key = JSON.stringify([m.task, m.modelName])
    valid(features.includes(m.task) && !seen.has(key) && !m.revision.startsWith(immichProtocol + ':'))
    seen.add(key)
  }
  return { ...(gpuResidency === true ? { gpuResidency, gpuMemoryGb: typeof gpuMemoryGb === 'number' ? gpuMemoryGb : undefined } : {}),
    protocolVersion, serviceVersion: label(serviceVersion), features: features.filter(isAiTask), models: parsed }
}

function vector(value: unknown, dimension: number | null): Float32Array {
  valid(typeof value === 'string')
  let a: unknown
  try { a = JSON.parse(value) } catch { throw new AiError('protocol') }
  valid(Array.isArray(a) && a.length === dimension && a.every(Number.isFinite))
  const v = Float32Array.from(a)
  valid(v.every(Number.isFinite) && v.some(n => n !== 0))
  return v
}
const score = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1
function ocr(value: unknown): OcrResult {
  const { text, box, boxScore, textScore } = record(value)
  valid(Array.isArray(text) && text.every(t => typeof t === 'string'))
  valid(Array.isArray(box) && box.length === text.length * 8 && box.every(score))
  valid(Array.isArray(boxScore) && boxScore.length === text.length && boxScore.every(score))
  valid(Array.isArray(textScore) && textScore.length === text.length && textScore.every(score))
  return { text, box, boxScore, textScore }
}

function entry({ task, modelName }: Pick<AiModel, 'task' | 'modelName'>, text = false) {
  return task === 'clip' ? { [text ? 'textual' : 'visual']: { modelName } }
    : task === 'ocr' ? {
      detection: { modelName, options: { minScore: 0.5, maxResolution: 960 } },
      recognition: { modelName, options: { minScore: 0.5 } },
    } : { detection: { modelName, options: { minScore: 0.5 } }, recognition: { modelName } }
}

export function release(service: AiConnection) {
  return request(service, '/v1/release')
}

export async function predictShared(service: AiConnection, models: AiModel[], input: AiPicture, signal: AbortSignal,
  onFallback: (reason: FallbackReason) => void) {
  const form = new FormData()
  form.append('entries', JSON.stringify(Object.fromEntries(models.map(m => [m.task, entry(m)]))))
  form.append('image', new Blob([new Uint8Array(input.jpeg)], { type: 'image/jpeg' }), 'image.jpg')
  const meta: { shared: true; fallback?: FallbackReason; device?: unknown } = { shared: true }
  try {
    const response = record(await request(service, '/predict', signal, form, meta))
    valid(response.imageWidth === input.width && response.imageHeight === input.height)
    return (model: AiModel) => parseResult(service, model.task, model, response, meta)
  } finally {
    if (meta.fallback && !signal.aborted) onFallback(meta.fallback)
  }
}

/** 按 Immich ML v4.0.1 machine-learning/immich_ml/main.py 的 entries 编码，图像仅用派生 JPEG。 */
export async function predict<T extends AiTask>(service: AiConnection, task: T, model: Pick<AiModel, 'task' | 'modelName' | 'dimension'>, input: AiPicture | string, signal?: AbortSignal): Promise<AiResults[T]> {
  const { modelName } = model
  const text = typeof input === 'string'
  valid(task === model.task && (!text || task === 'clip'))
  if (service.protocol && !selectedModels(service, task).some(m => m.modelName === modelName && m.dimension === model.dimension)) {
    throw new AiError('model')
  }
  const form = new FormData()
  form.append('entries', JSON.stringify({ [task]: entry(model, text) }))
  if (text) form.append('text', input)
  else form.append('image', new Blob([new Uint8Array(input.jpeg)], { type: 'image/jpeg' }), 'image.jpg')
  const meta: { device?: unknown } = {}
  const response = record(await request(service, '/predict', signal, form, meta))
  if (!text) valid(response.imageWidth === input.width && response.imageHeight === input.height)
  return parseResult(service, task, model, response, meta)
}

function parseResult<T extends AiTask>(service: AiConnection, task: T, model: Pick<AiModel, 'dimension'>,
  response: Record<string, unknown>, meta: { device?: unknown }): AiResults[T] {
  const result = response[task]
  if (task === 'clip') {
    const v = vector(result, model.dimension)
    if (service.protocol) valid(Math.abs(Math.hypot(...v) - 1) < 0.01)
    return withDevice(v, meta.device) as AiResults[T]
  }
  if (task === 'ocr') {
    const parsed = ocr(result)
    if (service.protocol) valid(parsed.text.every(t => t.trim()))
    return withDevice(parsed, meta.device) as AiResults[T]
  }
  valid(Array.isArray(result))
  const faces = result.map(v => {
    const face = record(v)
    const { x1, y1, x2, y2 } = record(face.boundingBox)
    valid([x1, y1, x2, y2].every(Number.isFinite) && Number(x2) > Number(x1) && Number(y2) > Number(y1) && score(face.score))
    return { boundingBox: { x1, y1, x2, y2 }, score: face.score, embedding: vector(face.embedding, model.dimension) }
  }) as AiResults[T]
  return withDevice(faces, meta.device)
}

function modelIdentity(v: ModelDownload) {
  valid(isAiTask(v?.task))
  return { task: v.task, modelName: label(v.modelName), revision: label(v.revision) }
}

// 只接受公开仓库主页的写法。先校验原串，避免 URL 解析器吞掉控制字符、空凭据或路径回退段。
function repository(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 256) return
  const match = /^https:\/\/([a-z0-9.-]+)(\/[\w-][\w.-]*\/[\w-][\w.-]*)\/?$/i.exec(value)
  if (!match) return
  const host = match[1].toLowerCase()
  if (!/\.[a-z]{2,}$/.test(host) || /\.(localhost|local|internal)$/.test(host)) return
  if (!host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return
  return 'https://' + host + match[2]
}

function displaySources(input: unknown, key: string): ModelSource[] | undefined {
  if (!Array.isArray(input) || input.length > 16) return
  const sources: ModelSource[] = []
  for (const item of input) {
    const role = modelSourceRoles.find(r => r === item?.role)
    const source = repository(item?.source)
    if (!role || !source || source.split('/').includes(key)) continue
    // 同一仓库可能同时提供不同组件。只合并角色和主页都相同的条目。
    if (!sources.some(s => s.role === role && s.source === source)) sources.push({ role, source })
  }
  if (new Set(sources.map(s => s.source)).size > 1) return sources
}

export async function listModels(service: AiConnection): Promise<ModelInfo[]> {
  const { models } = record(await request(service, '/v1/models'))
  // request 已拒绝不支持模型管理的兼容连接。校验来源时只使用本次 v1 连接的密钥。
  const { key } = service
  valid(typeof key === 'string' && Array.isArray(models))
  return models.map(item => {
    const { license, requiresAcceptance, ready, downloadable, bytes, downloadedBytes, status, error } = item
    // v1 的单来源也可能是纯文本标识，保留原值，不接受带认证信息或查询参数的地址。
    const source = label(item.source)
    valid(!source.split('/').includes(key) && !/[\x00-\x1f\x7f]/.test(source))
    if (/^\s*(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(source)) {
      valid(/^https:\/\//i.test(source) && !/[@?#\\\s]/.test(source) && URL.canParse(source))
    }
    valid([requiresAcceptance, ready, downloadable].every(v => typeof v === 'boolean'))
    valid([bytes, downloadedBytes].every(n => Number.isSafeInteger(n) && n >= 0))
    valid(['missing', 'downloading', 'ready', 'paused', 'failed'].includes(status))
    valid(error === null || (typeof error === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(error)))
    const sources = displaySources(item.sources, key)
    return { ...modelIdentity(item), source, ...(sources && { sources }), license: label(license), requiresAcceptance, ready, downloadable,
      bytes, downloadedBytes, status, error }
  })
}
export async function manageModel(service: AiConnection, action: 'download' | 'cancel', body: ModelDownload) {
  const item = { ...modelIdentity(body), accepted: body.accepted === true }
  await request(service, action === 'download' ? '/v1/models/download' : '/v1/models/cancel', undefined, item)
}
