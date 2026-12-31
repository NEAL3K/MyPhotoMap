import { stat } from 'node:fs/promises'
import { getDB } from '../../db'
import { screenPreviewFileName } from '../../utils/cacheNames'
import { analysisJpeg, analysisPicture } from '../faceTask'
import { connection } from './connection'
import { capabilities, modelKey, predict, AiError, deviceOf, type AiConnection } from './client'
import type { AiModel, AiPicture, AiResults, AiTask } from './contracts'
import { lost, seen } from './link'
import { moduleOf } from './modules'
import { loadFeature, photo, plan, writeResult, type Photo } from './store'

/** 后台识别和用户当场要的结果分开停止：关闭、暂停只停后台识别，不打断正在进行的搜索和单张识别 */
type Work = AiTask | `use:${AiTask}`
const controllers = new Map<Work, AbortController>()
export function stop(task: Work) {
  controllers.get(task)?.abort()
  controllers.delete(task)
}
export function signalFor(task: Work) {
  if (!controllers.has(task)) controllers.set(task, new AbortController())
  return controllers.get(task)!.signal
}
export function check(signal: AbortSignal) {
  if (signal.aborted) throw new AiError('cancelled')
}

// 预建与交互推理共用单通道，交互最多等待当前一张。不把整批照片或解码后的图像压入内存。
let tail = Promise.resolve()
export function serial<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const result = tail.then(() => { check(signal); return run() })
  tail = result.then(() => {}, () => {})
  return result
}

async function verify(service: AiConnection, model: AiModel, signal: AbortSignal) {
  check(signal)
  const info = await capabilities(service, signal, model.task).catch((e: unknown) => {
    if (e instanceof AiError && ['offline', 'timeout', 'key', 'protocol'].includes(e.code)) lost(e.code)
    throw e
  })
  if (!service.protocol) seen(info)
  if (!info.models.some(m => m.ready && modelKey(m) === modelKey(model))) throw new AiError('model')
  check(signal)
}

async function checkFile(p: Photo) {
  const file = await stat(p.storageKey).catch(() => null)
  if (!file?.isFile() || file.size !== p.fileSize || file.mtime.toISOString() !== p.lastModified) throw new AiError('image')
}

/** planned：后台识别，期间关闭了图库就丢弃这张。persist：保存结果，否则只返回 */
export async function inferPhoto<T extends AiTask>(
  task: T, model: AiModel, p: Photo, signal: AbortSignal, { planned = false, persist = true } = {},
): Promise<AiResults[T]> {
  function samePhoto() {
    check(signal)
    // 移除或关闭图库不一定中止请求。同路径重新扫描也不能写到新的照片上。
    const current = photo(p.id, planned ? plan(loadFeature(task)) : undefined)
    if (current?.fingerprint !== p.fingerprint || current.storageKey !== p.storageKey) throw new AiError('cancelled')
  }
  const service = await connection()
  await verify(service, model, signal)
  samePhoto()
  let pic: AiPicture
  try {
    if (/[\\/]/.test(p.id)) throw new AiError('image')
    await checkFile(p)
    pic = await analysisPicture({ ...p, previewKey: p.previewKey === screenPreviewFileName(p.id) ? p.previewKey : null })
    await checkFile(p)
  } catch { throw new AiError('image') }
  samePhoto()
  const result = await predict(service, task, model, pic, signal)
  // v1 响应不带权重修订。服务重启或同名模型替换时，拒绝把返回值记到之前的模型名下。
  await verify(service, model, signal)
  const plugin = persist ? moduleOf(task) : undefined
  if (plugin?.prepare) samePhoto()
  await plugin?.prepare?.(model, result, pic)
  await checkFile(p)
  samePhoto()
  if (persist) {
    const payload = result instanceof Float32Array ? Buffer.from(result.buffer, result.byteOffset, result.byteLength)
      : task === 'ocr' ? Buffer.from(JSON.stringify(result)) : Buffer.alloc(0)
    getDB().transaction(() => {
      plugin?.save?.(p.id, model, result, pic, p.fingerprint)
      writeResult(model, p, payload, null, deviceOf(result))
    })()
  }
  return result
}

/** 搜索用。图库关闭、识别暂停时照常能用，只需要识别服务能运行正在提供结果的模型 */
export function encode(input: Buffer | string) {
  const signal = signalFor('use:clip')
  const { active: model } = loadFeature('clip')
  if (!model) throw new AiError('model')
  return serial(signal, async () => {
    const service = await connection()
    await verify(service, model, signal)
    const content = typeof input === 'string' ? input : await analysisJpeg(input, 'original').catch(() => { throw new AiError('image') })
    const result = await predict(service, 'clip', model, content, signal)
    await verify(service, model, signal)
    return result
  })
}
