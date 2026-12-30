import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { broadcastEvent, onAppEvent } from '../websocket'
import { connectionStatus } from './connection'
import { AiError, modelKey } from './client'
import { aiTasks, type AiTask, type AiLibrary, type AiStatus, type AiFailure } from './contracts'
import { check, encode, hooks, inferPhoto, serial, signalFor, stop } from './inference'
import { analysisScopes, blockingFailure, completed, count, invalidate, loadJob, ocrRows, pending, photo, planJob, readableScopes,
  removeResults, saveJob, scopesOf, selection, taskOf, vectors, writeResult, type Job } from './store'

export * from './contracts'
export { registerAiModule } from './inference'
export { modelKey, deviceOf, AiError } from './client'

/** 同步配置保留原提示，排队后范围失效则停止，等待重新选择。 */
export class AiScopeError extends ApiError {
  constructor(message: string) { super(409, message) }
}

const queued = new Set<AiTask>()
let running: AiTask | undefined
let suspended = false
let progressTimer: NodeJS.Timeout | undefined
let refreshTimer: NodeJS.Timeout | undefined

function changed(progress = false) {
  if (progress) {
    progressTimer ??= setTimeout(() => changed(), 1000)
    return
  }
  clearTimeout(progressTimer)
  progressTimer = undefined
  broadcastEvent({ type: 'ai-changed' })
}
export function assertAiAvailable() {
  if (suspended) throw new AiError('cancelled')
}
function status(j: Job): AiStatus {
  const { paused, scopeLimited, ...plan } = j
  const coverage = count(j.task, j.model, j.scopes)
  const activeCoverage = switching(j) ? count(j.task, j.activeModel, j.scopes) : coverage
  const state = j.mode === 'off' ? 'idle' : paused ? 'paused' : j.error ? 'failed' : running === j.task ? 'running' : queued.has(j.task) ? 'queued'
    : coverage.failed ? 'failed' : 'idle'
  // 单张失败可提示重试，不写任务级 error，以免阻止后续新增照片。
  const error = j.error ?? (state === 'failed' ? blockingFailure(j)?.error : null) ?? null
  return { ...plan, error, status: state, coverage, activeCoverage }
}
export function switching(j: Job) {
  return !!(j.model && j.activeModel && modelKey(j.model) !== modelKey(j.activeModel))
}

function schedule(job: Job) {
  if (suspended || job.mode !== 'eager' || !job.model || job.paused || job.error || !job.scopes.length) return
  queued.add(job.task)
  if (!running) setImmediate(() => void drain())
}
function update(j: Job, beforeSave?: () => void): AiStatus {
  assertAiAvailable()
  const next = getDB().transaction(() => {
    beforeSave?.()
    saveJob(j)
    // 也在事务内检查范围可读，避免损坏的相册条件导致接口失败后仍启动任务。
    return status(j)
  })()
  stop(j.task)
  queued.delete(j.task)
  schedule(j)
  changed()
  if (queued.has(j.task)) next.status = 'queued'
  return next
}
function failure(error: unknown): AiFailure {
  if (error instanceof AiScopeError) return 'cancelled'
  return error instanceof AiError ? error.code : 'storage'
}
function rememberFailure(task: AiTask, code: AiFailure) {
  getDB().prepare('UPDATE ai_jobs SET error=? WHERE task=?').run(code, task)
}

async function batch(task: AiTask, signal: AbortSignal) {
  const job = loadJob(task)
  if (job.mode !== 'eager' || job.paused || job.error || !job.model) return
  const model = job.model
  const plugin = hooks(task)
  plugin?.validate?.(job)
  let after = ''
  for (;;) {
    check(signal)
    const ids = pending(loadJob(task), after)
    if (!ids.length) break
    for (const id of ids) {
      after = id
      await serial(signal, async () => {
        if (completed(model, id)) return
        const scopes = analysisScopes(loadJob(task))
        const p = photo(id, scopes)
        if (!p) return
        try {
          await inferPhoto(task, model, p, scopes, signal, true)
        } catch (e) {
          check(signal)
          if (e instanceof AiScopeError) throw e
          const code = failure(e)
          if (code === 'cancelled') return
          // 连接中断不是照片损坏。整批停止，保留该张为待处理，继续时无需把成功项重跑一遍。
          if (photo(id, analysisScopes(loadJob(task)))?.fingerprint !== p.fingerprint) return
          if (code === 'image' || code === 'protocol') writeResult(model, p, null, code)
          if (code !== 'image') throw e
        }
        changed(true)
      })
    }
  }
  check(signal)
  // 最后一张写入后再次查询当前范围。新增、删除、移动都可能和上述 await 交错。
  const current = loadJob(task)
  const c = count(task, model, current.scopes)
  if (c.pending) { schedule(current); return }
  if (!c.analysed) return
  getDB().transaction(() => {
    if (c.failed) {
      const failed = blockingFailure(current)
      if (failed?.error !== 'image' || failed.hasPrevious) return
      const allowed = plugin?.canActivatePartial?.(model, current.scopes)
      if (allowed === false || (task === 'facial-recognition' && !allowed)) return
    }
    plugin?.activate?.(model, current.scopes)
    if (switching(current)) {
      getDB().prepare('UPDATE ai_jobs SET active=model WHERE task=?').run(task)
      // 旧的派生结果不再进入查询，不触碰插件的人工整理数据。
      getDB().prepare('DELETE FROM ai_results WHERE task=? AND model<>?').run(task, modelKey(model))
    }
  })()
  if (switching(current)) stop(task)
}

async function drain() {
  if (running || suspended) return
  for (;;) {
    const task = aiTasks.find(t => queued.has(t))
    if (!task || suspended) return
    queued.delete(task)
    running = task
    changed()
    const signal = signalFor(task)
    try {
      await batch(task, signal)
    } catch (e) {
      if (!signal.aborted && !suspended) {
        try { rememberFailure(task, failure(e)) } catch { /* 存储不可写时停止，不记录服务或照片原文 */ }
      }
    } finally {
      running = undefined
      changed()
    }
  }
}

export function resumeAi(reconnected = false) {
  if (suspended) return
  if (reconnected) getDB().exec("UPDATE ai_jobs SET error=NULL WHERE mode='eager' AND paused=0 AND error IN ('offline','key','model','timeout')")
  for (const task of aiTasks) schedule(loadJob(task))
}
export function watchAi() {
  return onAppEvent(event => {
    if (suspended || !['albums-changed', 'photos-changed', 'trash-changed', 'libraries-changed'].includes(event.type)) return
    if (event.type === 'photos-changed' && event.invalidated) {
      queued.clear()
      for (const task of aiTasks) stop(task)
    }
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      if (!suspended) { resumeAi(); changed() }
    }, 300)
    refreshTimer.unref()
  })
}
export function suspendAi() {
  suspended = true
  clearTimeout(refreshTimer)
  clearTimeout(progressTimer)
  progressTimer = undefined
  queued.clear()
  for (const task of aiTasks) stop(task)
  return () => { suspended = false }
}
export function connectionChanged() {
  for (const task of aiTasks) stop(task)
  resumeAi(true)
  changed()
}

function localVector(id: string) {
  assertAiAvailable()
  if (!id || typeof id !== 'string') throw new ApiError(400, '照片编号无效')
  for (const row of vectors(undefined, id)) return row.vector
  return null
}
function localText(id: string) {
  assertAiAvailable()
  if (!id || typeof id !== 'string') throw new ApiError(400, '照片编号无效')
  for (const row of ocrRows(undefined, id)) return row.result
  return null
}
function one(task: AiTask, id: string, temporary = false) {
  assertAiAvailable()
  if (!id || typeof id !== 'string') throw new ApiError(400, '照片编号无效')
  const signal = signalFor(task)
  return serial(signal, async () => {
    const job = loadJob(task)
    const model = job.activeModel
    if (!model || job.mode === 'off' || job.paused || switching(job)) throw new AiError('model')
    // 单张取字或明确保存这张文字独立于相册搜索范围。
    const scopes = task === 'ocr' ? undefined : analysisScopes(job)
    const p = photo(id, scopes)
    if (!p) throw new ApiError(404, '照片不在识别范围内')
    const plugin = hooks(task)
    plugin?.validate?.(job)
    if (!temporary && completed(model, id)) {
      if (task === 'facial-recognition') plugin?.activate?.(model, job.scopes, id)
      return
    }
    try {
      const result = await inferPhoto(task, model, p, scopes, signal, !temporary)
      check(signal)
      if (!temporary) {
        if (task === 'facial-recognition') {
          const current = loadJob(task)
          if (!photo(id, analysisScopes(current))) throw new AiError('cancelled')
          plugin?.activate?.(model, current.scopes, id)
        }
        changed()
      }
      return result
    } catch (e) {
      check(signal)
      const current = task === 'ocr' ? undefined : analysisScopes(loadJob(task))
      if (!temporary && failure(e) !== 'cancelled' && photo(id, current)?.fingerprint === p.fingerprint) {
        writeResult(model, p, null, failure(e))
        changed()
      }
      throw e
    }
  })
}
function dropUnselected(j: Job) {
  const keep = [j.model, j.activeModel].filter(m => m !== null).map(modelKey)
  if (keep.length) getDB().prepare('DELETE FROM ai_results WHERE task=? AND model NOT IN (?,?)').run(j.task, keep[0], keep[1] ?? keep[0])
}

export const aiLibrary: AiLibrary = {
  status() {
    assertAiAvailable()
    return { ...connectionStatus(), tasks: aiTasks.map(t => status(loadJob(t))) }
  },
  preview(plan) { assertAiAvailable(); return status(planJob(plan)) },
  configure(plan) {
    assertAiAvailable()
    const j = planJob(plan)
    if (j.mode !== 'off') hooks(j.task)?.validate?.(j)
    return update(j, () => dropUnselected(j))
  },
  action(task, action) {
    assertAiAvailable()
    const j = loadJob(taskOf(task))
    if (action === 'cancel') {
      j.mode = 'off'
      j.model = j.activeModel
      j.paused = false
      j.error = null
      return update(j, () => dropUnselected(j))
    } else if (action === 'pause' && j.mode !== 'off') j.paused = true
    else if (action === 'resume' || action === 'retry') {
      if (!j.model || j.mode === 'off') throw new ApiError(409, '请先选择识别方式')
      j.paused = false
      j.error = null
    } else throw new ApiError(400, '识别操作无效')
    return update(j, action === 'retry' ? () => invalidate(j, true) : undefined)
  },
  clear(task, scopes) {
    assertAiAvailable()
    const j = loadJob(taskOf(task))
    const targets = scopesOf(task, scopes)
    const selected = new Set(targets.map(s => JSON.stringify(s)))
    if (task === 'ocr') j.scopes = j.scopes.filter(s => !selected.has(JSON.stringify(s)))
    else if (j.mode === 'eager') j.paused = true
    return update(j, () => {
      const ids = removeResults(j, targets)
      hooks(task)?.clear?.(ids)
    })
  },
  coverage(task, scopes) {
    assertAiAvailable()
    const j = loadJob(taskOf(task))
    return count(task, j.activeModel, readableScopes(j, scopesOf(task, scopes, true)))
  },
  activeModel(task) { assertAiAvailable(); return loadJob(taskOf(task)).activeModel },
  *vectors(scopes) { assertAiAvailable(); yield* vectors(scopes) },
  vector: localVector,
  async ensureVector(id) {
    const cached = localVector(id)
    if (cached) return cached
    await one('clip', id)
    const vector = localVector(id)
    if (!vector) throw new AiError('cancelled')
    return vector
  },
  encodeText(text) {
    assertAiAvailable()
    if (typeof text !== 'string' || !text.trim() || text.length > 8192) throw new ApiError(400, '搜索文字无效')
    return encode(text)
  },
  encodeImage(bytes) {
    assertAiAvailable()
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw new AiError('image')
    return encode(bytes)
  },
  ocr: localText,
  async extractText(id) {
    const cached = localText(id)
    if (cached) return cached
    const result = await one('ocr', id, true)
    if (!result || !('text' in result)) throw new AiError('cancelled')
    return result
  },
  async ensureOcr(id) {
    const cached = localText(id)
    if (cached) return cached
    await one('ocr', id)
    const result = localText(id)
    if (!result) throw new AiError('cancelled')
    return result
  },
  ocrFailure(id) {
    assertAiAvailable()
    const j = loadJob('ocr')
    const q = selection(j.task, j.activeModel)
    return getDB().prepare(`SELECT r.error ${q.sql} AND p.id=?`).pluck().get(...q.params, id) as AiFailure ?? null
  },
  clearOcr(id) {
    assertAiAvailable()
    const j = loadJob('ocr')
    if (!photo(id)) throw new ApiError(404, '照片不存在')
    if (j.mode === 'eager' && photo(id, j.scopes)) j.paused = true
    update(j, () => {
      getDB().prepare("DELETE FROM ai_results WHERE task='ocr' AND photoId=?").run(id)
      hooks('ocr')?.clear?.([id])
    })
  },
  *ocrRows(ids) { assertAiAvailable(); yield* ocrRows(ids) },
  async ensureFaces(id) { await one('facial-recognition', id) },
  rebuildFaces() {
    assertAiAvailable()
    const j = loadJob('facial-recognition')
    if (!j.model || j.mode !== 'eager' || !j.scopes.length) throw new ApiError(409, '请选择人物识别范围')
    hooks(j.task)?.validate?.(j)
    return update({ ...j, paused: false, error: null }, () => invalidate(j, false))
  },
}
