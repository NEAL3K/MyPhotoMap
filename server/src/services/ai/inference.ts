import { getDB } from '../../db'
import { analysisJpeg } from '../faceTask'
import { connection } from './connection'
import { type AiConnection, predictShared, predict, AiError, deviceOf } from './client'
import type { AiModel, AiPicture, AiResults, AiTask, FallbackReason } from './contracts'
import { forgetModels, linkStatus, needsRecheck, verifyModel } from './link'
import { moduleOf } from './modules'
import { checkFile, preparePicture } from './prepare'
import { loadFeature, samePhoto, writeResult, type Photo } from './store'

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

// 页面取消只放弃排队或等待。已经开始的推理继续占用串行通道，由任务信号控制连接。
export function searchInference<T>(request: AbortSignal | undefined, run: (task: AbortSignal) => Promise<T>) {
  const task = signalFor('use:clip')
  const result = serial(task, () => {
    request?.throwIfAborted()
    return run(task)
  })
  if (!request) return result
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(request.reason)
    if (request.aborted) abort()
    else request.addEventListener('abort', abort, { once: true })
    result.then(resolve, reject).finally(() => request.removeEventListener('abort', abort))
  })
}

/** 后台只有一个消费者。等待期间再有交互请求，继续让它先走，不占用队列的位置。 */
export async function background<T>(signal: AbortSignal, run: () => Promise<T>) {
  for (;;) {
    const last = tail
    await last
    check(signal)
    if (last === tail) return serial(signal, run)
  }
}

async function inferChecked<T extends AiTask>(
  task: T, model: AiModel, signal: AbortSignal, input: () => Promise<AiPicture | string>,
  { first = false, singleSave = false } = {},
) {
  check(signal)
  try {
    const service = await connection()
    check(signal)
    // 兼容协议无版本凭据。单张主动写入仍用样本前后核对，后台批量和临时搜索可复用。
    const probe = service.protocol && singleSave
    const checked = await verifyModel(service, model, signal, probe ? 'force' : first ? 'batch' : 'reuse')
    check(signal)
    const content = await input()
    check(signal)
    const result = await predict(service, task, model, content, signal)
    check(signal)
    if (probe || needsRecheck(service, checked)) await verifyModel(service, model, signal, 'force')
    check(signal)
    return result
  } catch (e) {
    if (!(e instanceof AiError) || (e.code !== 'image' && e.code !== 'cancelled')) forgetModels()
    throw e
  }
}

// 同一张照片只发送一次，逐项复用原有的版本核对、插件处理和写入事务。
export async function inferShared(models: AiModel[], p: Photo, picture: AiPicture, signal: AbortSignal,
  first: boolean, onFallback: (reason: FallbackReason) => void, used: (service: AiConnection) => void,
  saved: (task: AiTask) => void) {
  const service = await connection()
  if (service.protocol) throw new AiError('model')
  const checks = []
  for (const model of models) checks.push(await verifyModel(service, model, signal, first && !checks.length ? 'batch' : 'reuse'))
  await checkFile(p)
  check(signal)
  if (models.some(m => !samePhoto(p, m))) throw new AiError('cancelled')
  if (!linkStatus().gpuResidency) throw new AiError('model')
  used(service)
  const result = await predictShared(service, models, picture, signal, onFallback)
  if (checks.some(c => needsRecheck(service, c))) {
    for (const model of models) await verifyModel(service, model, signal, 'force')
  }
  for (const model of models) {
    check(signal)
    try {
      await finishPhoto(model.task, model, p, signal, picture, result(model), true, true)
      saved(model.task)
    } catch (e) {
      check(signal)
      // 一个项目格式有误，其余有效结果仍可独立保存。缺项交给调用方逐项重试。
      if (!(e instanceof AiError) || e.code !== 'protocol') throw e
    }
  }
}

/** prepared：后台提前准备的画面，null 表示读取失败。persist：保存结果，否则只返回 */
export async function inferPhoto<T extends AiTask>(
  task: T, model: AiModel, p: Photo, signal: AbortSignal,
  { prepared, persist = true, first = false }: { prepared?: AiPicture | null; persist?: boolean; first?: boolean } = {},
): Promise<AiResults[T]> {
  const checkPhoto = () => checkCurrent(p, signal, prepared === undefined ? undefined : model)
  let pic!: AiPicture
  const result = await inferChecked(task, model, signal, async () => {
    checkPhoto()
    if (prepared === null) throw new AiError('image')
    pic = prepared ?? await preparePicture(p, signal)
    await checkFile(p)
    checkPhoto()
    return pic
  }, { first, singleSave: prepared === undefined && persist })
  return finishPhoto(task, model, p, signal, pic, result, persist, prepared !== undefined)
}

function checkCurrent(p: Photo, signal: AbortSignal, model?: AiModel) {
  check(signal)
  if (!samePhoto(p, model)) throw new AiError('cancelled')
}

async function finishPhoto<T extends AiTask>(task: T, model: AiModel, p: Photo, signal: AbortSignal,
  pic: AiPicture, result: AiResults[T], persist: boolean, planned: boolean) {
  const checkPhoto = () => checkCurrent(p, signal, planned ? model : undefined)
  const plugin = persist ? moduleOf(task) : undefined
  if (plugin?.prepare) checkPhoto()
  await plugin?.prepare?.(model, result, pic)
  await checkFile(p)
  checkPhoto()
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
export function encode(input: Buffer | string, request?: AbortSignal) {
  const { active: model } = loadFeature('clip')
  if (!model) throw new AiError('model')
  return searchInference(request, signal => inferChecked('clip', model, signal, async () =>
    typeof input === 'string' ? input : analysisJpeg(input, 'original').catch(() => { throw new AiError('image') })))
}
