import { stat } from 'node:fs/promises'
import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { screenPreviewFileName } from '../../utils/cacheNames'
import { analysisJpeg, analysisPicture } from '../faceTask'
import { connection } from './connection'
import { capabilities, modelKey, predict, AiError, deviceOf, type AiConnection } from './client'
import type { AiModel, AiModule, AiPicture, AiResults, AiScope, AiTask } from './contracts'
import { analysisScopes, loadJob, photo, writeResult, type Photo } from './store'

const modules = new Map<AiTask, AiModule<AiTask>>()
export function registerAiModule<T extends AiTask>(task: T, hooks: AiModule<T>) {
  if (modules.has(task)) throw new Error('重复注册识别模块')
  modules.set(task, hooks as AiModule<AiTask>)
  return () => modules.delete(task)
}
export function hooks(task: AiTask) {
  const plugin = modules.get(task)
  if (task === 'facial-recognition' && !plugin?.save) throw new ApiError(409, '人物识别模块未启用')
  return plugin
}

const controllers = new Map<AiTask, AbortController>()
export function stop(task: AiTask) {
  controllers.get(task)?.abort()
  controllers.delete(task)
}
export function signalFor(task: AiTask) {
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
  const info = await capabilities(service, signal)
  if (!info.models.some(m => m.ready && modelKey(m) === modelKey(model))) throw new AiError('model')
  check(signal)
}

async function checkFile(p: Photo) {
  const file = await stat(p.storageKey).catch(() => null)
  if (!file?.isFile() || file.size !== p.fileSize || file.mtime.toISOString() !== p.lastModified) throw new AiError('image')
}

export async function inferPhoto<T extends AiTask>(
  task: T, model: AiModel, p: Photo, scopes: AiScope[] | undefined, signal: AbortSignal, persist: boolean,
): Promise<AiResults[T]> {
  function samePhoto() {
    check(signal)
    // 移除相册或图库不一定中止请求。同路径重新扫描也不能复用已撤销的范围。
    const allowed = persist && (task !== 'ocr' || scopes !== undefined) ? analysisScopes(loadJob(task)) : scopes
    const current = photo(p.id, allowed)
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
  const plugin = persist ? hooks(task) : undefined
  if (plugin?.prepare) samePhoto()
  await plugin?.prepare?.(model, result, pic)
  await checkFile(p)
  samePhoto()
  if (persist) {
    const payload = result instanceof Float32Array ? Buffer.from(result.buffer, result.byteOffset, result.byteLength)
      : task === 'ocr' ? Buffer.from(JSON.stringify(result)) : Buffer.alloc(0)
    getDB().transaction(() => {
      plugin?.save?.(p.id, model, result, pic, p.fingerprint)
      writeResult(model, p, payload, null, result instanceof Float32Array ? deviceOf(result) : null)
    })()
  }
  return result
}

export function encode(input: Buffer | string) {
  const signal = signalFor('clip')
  const { activeModel: model, mode } = loadJob('clip')
  if (!model || mode === 'off') throw new AiError('model')
  return serial(signal, async () => {
    const service = await connection()
    await verify(service, model, signal)
    const content = typeof input === 'string' ? input : await analysisJpeg(input, 'original').catch(() => { throw new AiError('image') })
    const result = await predict(service, 'clip', model, content, signal)
    await verify(service, model, signal)
    return result
  })
}
