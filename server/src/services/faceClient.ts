/**
 * 本机人脸识别服务的客户端，接口与 MT Photos AI 相同：
 * - POST /check：请求头 api-key，返回 { result: 'pass', detector_backend, recognition_model }
 * - POST /represent：再加 multipart 的 file 一项，返回 { result: [{ embedding, facial_area: { x, y, w, h }, face_confidence }] }
 *
 * 照片和密钥只发给本机：地址只接受回环地址，不跟随跳转，不走系统代理。报错只写原因，不带密钥和返回的原文
 */
import http from 'node:http'
import crypto from 'node:crypto'
import { getSetting, getUsageDB, setSetting } from '../db'
import { ApiError } from '../utils/apiError'

export const DEFAULT_FACE_SERVICE = 'http://127.0.0.1:8060'
/** 分组的门槛按这个模型定的 */
export const PREFERRED_MODEL = 'buffalo_l'

const KEY_ADDRESS = 'faceServiceAddress'
const KEY_PROVIDER = 'mt-photos-ai'

/** 服务连不上、密钥不对、返回看不懂：继续发下一张也一样，整个任务要停。kind 供界面区分 */
export class FaceServiceError extends Error {
  constructor(public kind: 'offline' | 'key' | 'protocol', message: string) {
    super(message)
  }
}

/** 整理用户填的地址；只接受本机，其余抛 ApiError */
export function normalizeFaceAddress(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  let url: URL
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`)
  } catch {
    throw new ApiError(400, '地址格式不正确')
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'http:' || !(host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host))) {
    throw new ApiError(400, '只能连接本机的识别服务，地址如 http://127.0.0.1:8060')
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new ApiError(400, '地址只写到端口，如 http://127.0.0.1:8060')
  }
  // localhost 可能被 hosts 文件指到别处，直接换成回环地址
  return `http://${host === 'localhost' ? '127.0.0.1' : host}:${url.port || 80}`
}

export function cleanFaceKey(raw: unknown): string {
  const key = typeof raw === 'string' ? raw.trim() : ''
  if (!key || key.length > 256 || !/^[\x21-\x7e]+$/.test(key)) throw new ApiError(400, '密钥格式不正确')
  return key
}

// ---------- 保存的地址和密钥 ----------

export type FaceService = { address: string; key: string }

/** 没填过密钥时返回 null */
export function getFaceService(): FaceService | null {
  const row = getUsageDB().prepare('SELECT key FROM api_keys WHERE provider = ?').get(KEY_PROVIDER) as { key: string } | undefined
  return row ? { address: getFaceAddress(), key: row.key } : null
}

/** 这个数据库里有没有连接过 MT Photos AI。密钥在重置后还留着，不能说明还在用 */
export const hasFaceAddress = () => !!getSetting(KEY_ADDRESS)

export const getFaceAddress = (): string => getSetting(KEY_ADDRESS) ?? DEFAULT_FACE_SERVICE

/** 密钥和其他服务的密钥放在一起，重置数据库时保留 */
export function saveFaceService({ address, key }: FaceService): void {
  setSetting(KEY_ADDRESS, address)
  getUsageDB()
    .prepare(
      `INSERT INTO api_keys (provider, account, key, updated_at) VALUES (?, 'default', ?, ?)
       ON CONFLICT(provider, account) DO UPDATE SET key = excluded.key, updated_at = excluded.updated_at`,
    )
    .run(KEY_PROVIDER, key, new Date().toISOString())
}

// ---------- 请求 ----------

// 自己的 agent：不受 NODE_USE_ENV_PROXY 之类的系统代理设置影响
const agent = new http.Agent({ keepAlive: true, maxSockets: 4 })
const MAX_RESPONSE = 32 * 1024 * 1024

function post(service: FaceService, path: string, body: { type: string; data: Buffer } | null, timeout: number, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
  const url = new URL(path, normalizeFaceAddress(service.address))
  return new Promise((resolve, reject) => {
    const offline = (message = '连接不上识别服务') => reject(new FaceServiceError('offline', message))
    const req = http.request(
      url,
      {
        method: 'POST',
        agent,
        signal,
        headers: { 'api-key': service.key, 'Content-Length': body?.data.length ?? 0, ...(body ? { 'Content-Type': body.type } : {}) },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          res.destroy()
          return reject(new FaceServiceError('protocol', '识别服务要跳转到别的地址，已停止连接'))
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > MAX_RESPONSE) {
            res.destroy()
            return reject(new FaceServiceError('protocol', '识别服务返回的内容不对'))
          }
          chunks.push(c)
        })
        res.on('error', () => offline())
        res.on('end', () => {
          let json: unknown = null
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {
            // 下面按状态码和内容判断
          }
          resolve({ status, json })
        })
      },
    )
    req.setTimeout(timeout, () => {
      req.destroy()
      offline('识别服务没有响应')
    })
    req.on('error', () => (signal?.aborted ? reject(new DOMException('aborted', 'AbortError')) : offline()))
    req.end(body?.data)
  })
}

function assertOk(status: number): void {
  if (status === 401 || status === 403 || status === 422) throw new FaceServiceError('key', '识别服务的密钥不正确')
  if (status >= 500) throw new FaceServiceError('offline', `识别服务出错（${status}）`)
  if (status !== 200) throw new FaceServiceError('protocol', '这个地址不是人脸识别服务')
}

const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const asName = (v: unknown): string => (typeof v === 'string' && /^[\w.+-]{1,64}$/.test(v) ? v : '')

/** 特征按「检测器/识别模型」区分，两者任一不同都不能混着比 */
function modelOf(o: Record<string, unknown>): string {
  const model = asName(o.recognition_model)
  if (!model) throw new FaceServiceError('protocol', '这个地址不是人脸识别服务')
  return `${asName(o.detector_backend) || 'unknown'}/${model}`
}

/** 测试连接：确认是人脸识别服务、密钥能用，返回它正在用的模型 */
export async function checkFaceService(service: FaceService, timeout = 8000): Promise<{ model: string }> {
  const { status, json } = await post(service, '/check', null, timeout)
  assertOk(status)
  const o = asObject(json)
  if (o.result !== 'pass') throw new FaceServiceError('protocol', '这个地址不是人脸识别服务')
  return { model: modelOf(o) }
}

/** 坐标是送去的画面里的像素 */
export type DetectedFace = { x: number; y: number; w: number; h: number; score: number; embedding: Float32Array }

/**
 * 找出一张 JPEG 里的脸。没有脸返回空数组；服务说这张图读不了时抛普通 Error（只影响这一张），
 * 连不上、密钥不对、返回看不懂时抛 FaceServiceError
 */
export async function detectFaces(service: FaceService, jpeg: Buffer, signal?: AbortSignal): Promise<{ model: string; faces: DetectedFace[] }> {
  const boundary = `----photomap${crypto.randomBytes(12).toString('hex')}`
  const data = Buffer.concat([
    // 文件名固定，不把照片的名字和路径告诉服务
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    jpeg,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const { status, json } = await post(service, '/represent', { type: `multipart/form-data; boundary=${boundary}`, data }, 60_000, signal)
  assertOk(status)
  const o = asObject(json)
  if (!Array.isArray(o.result)) throw new FaceServiceError('protocol', '识别服务返回的内容不对')
  if (!o.result.length && o.msg) throw new Error('识别服务读不了这张照片')
  return { model: modelOf(o), faces: o.result.map(parseFace) }
}

function parseFace(v: unknown): DetectedFace {
  const o = asObject(v)
  const area = asObject(o.facial_area)
  const [x, y, w, h, score] = [area.x, area.y, area.w, area.h, o.face_confidence].map(Number)
  const raw = o.embedding
  if (![x, y, w, h, score].every(Number.isFinite) || w <= 0 || h <= 0 || !Array.isArray(raw) || raw.length < 64 || raw.length > 4096) {
    throw new FaceServiceError('protocol', '识别服务返回的内容不对')
  }
  const embedding = Float32Array.from(raw as number[])
  normalizeEmbedding(embedding)
  return { x, y, w, h, score, embedding }
}

/** MT 和本机服务的原始向量都先转成单位向量，分组时点积就是余弦相似度。 */
export function normalizeEmbedding(embedding: Float32Array): void {
  const norm = Math.sqrt(embedding.reduce((s, n) => s + n * n, 0))
  if (!Number.isFinite(norm) || norm === 0) throw new FaceServiceError('protocol', '识别服务返回的内容不对')
  for (let i = 0; i < embedding.length; i++) embedding[i] /= norm
}
