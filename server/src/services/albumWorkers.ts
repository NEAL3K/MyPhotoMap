// 重置只依赖线程的生命周期，不能引入会在打包入口执行的相册查询模块。
import type { Worker } from 'node:worker_threads'
import { ApiError } from '../utils/apiError'

// 空闲线程只保留代码，每次回复前已经关闭快照。重置时连同运行中的线程一起退出。
const idle = new Map<Worker, () => void>()
function park(worker: Worker) {
  // 一个线程保留已加载的模块，短时间内并行的第二个线程空闲后释放。
  worker.unref()
  const expire = setTimeout(() => {
    if (idle.size > 1) {
      idle.delete(worker)
      void worker.terminate()
    }
  }, 60_000).unref()
  const remove = () => {
    clearTimeout(expire)
    idle.delete(worker)
    worker.off('exit', remove)
    worker.off('error', remove)
  }
  worker.once('exit', remove)
  worker.once('error', remove)
  idle.set(worker, remove)
}
export function warmReader(start: () => Worker) {
  if (!paused && !idle.size && !active.size) park(start())
}

const active = new Set<Worker>()
const waiting = new Set<() => void>()
let paused = false

export function pauseAlbumReads() {
  paused = true
  for (const wake of waiting) wake()
  // terminate 的 Promise 在 exit 后完成。收到结果时，线程可能还在关闭 SQLite。
  return Promise.all([...active, ...idle.keys()].map(worker => worker.terminate()))
}

export function resumeAlbumReads() {
  paused = false
}

export async function runAlbumWorker<T>(start: () => Worker, signal: AbortSignal, request?: unknown): Promise<T | undefined> {
  while (!paused && active.size >= 2 && !signal.aborted) {
    await new Promise<void>(resolve => {
      const wake = () => {
        waiting.delete(wake)
        signal.removeEventListener('abort', wake)
        resolve()
      }
      waiting.add(wake)
      signal.addEventListener('abort', wake, { once: true })
    })
  }
  if (signal.aborted) return
  if (paused) throw new ApiError(409, '正在重置数据库')
  try {
    const spare = request === undefined ? undefined : idle.keys().next().value
    const worker = spare ?? start()
    if (spare) {
      idle.get(spare)!()
      spare.ref()
    }
    active.add(worker)
    const abort = () => { void worker.terminate() }
    signal.addEventListener('abort', abort, { once: true })
    return await new Promise<T | undefined>((resolve, reject) => {
      let reply: T | undefined
      let failure: Error | undefined
      const failed = (error: Error) => { failure = error }
      worker.once('error', failed)
      worker.once('message', value => {
        reply = value
        if (request === undefined || paused || signal.aborted) return
        worker.off('exit', exited)
        worker.off('error', failed)
        signal.removeEventListener('abort', abort)
        active.delete(worker)
        park(worker)
        resolve(reply)
      })
      function exited(code: number) {
        active.delete(worker)
        signal.removeEventListener('abort', abort)
        if (signal.aborted) resolve(undefined)
        else if (paused) reject(new ApiError(409, '正在重置数据库'))
        else if (failure || code !== 0 || reply === undefined) reject(failure ?? new Error(`album worker exited: ${code}`))
        else resolve(reply)
      }
      worker.once('exit', exited)
      if (request !== undefined) worker.postMessage(request)
    })
  } finally {
    waiting.values().next().value?.()
  }
}
