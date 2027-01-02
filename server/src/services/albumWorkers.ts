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
// 仅由 HTTP 入口登记。脚本和测试不必为未使用的查询创建常驻线程。
let preload: (() => Worker) | undefined
export function warmReader(start: () => Worker) {
  preload = start
  ensureReader()
}

function ensureReader() {
  if (preload && !paused && !idle.size && !active.size && !waiting.size) park(preload())
}

const active = new Set<Worker>()
const waiting = new Set<() => void>()
let paused = false

export function pauseAlbumReads() {
  paused = true
  for (const wake of waiting) wake()
  // 重置文件前须等正在计算和空闲的线程都退出。
  return Promise.all([...active, ...idle.keys()].map(worker => worker.terminate()))
}

export function resumeAlbumReads() {
  paused = false
  ensureReader()
}

export async function runAlbumWorker<T>(start: () => Worker, signal: AbortSignal, request: unknown): Promise<T | undefined> {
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
  if (signal.aborted) {
    ensureReader()
    return
  }
  if (paused) throw new ApiError(409, '正在重置数据库')
  try {
    const spare = idle.keys().next().value
    const worker = spare ?? start()
    if (spare) {
      idle.get(spare)!()
      spare.ref()
    }
    active.add(worker)
    const abort = () => { void worker.terminate() }
    signal.addEventListener('abort', abort, { once: true })
    return await new Promise<T | undefined>((resolve, reject) => {
      let failure: Error | undefined
      const failed = (error: Error) => { failure = error }
      worker.once('error', failed)
      worker.once('message', value => {
        if (paused || signal.aborted) return
        worker.off('exit', exited)
        worker.off('error', failed)
        signal.removeEventListener('abort', abort)
        active.delete(worker)
        park(worker)
        resolve(value)
      })
      function exited(code: number) {
        active.delete(worker)
        signal.removeEventListener('abort', abort)
        if (signal.aborted) resolve(undefined)
        else if (paused) reject(new ApiError(409, '正在重置数据库'))
        else reject(failure ?? new Error(`album worker exited: ${code}`))
      }
      worker.once('exit', exited)
      worker.postMessage(request)
    })
  } finally {
    const wake = waiting.values().next().value
    if (wake) wake()
    else if (signal.aborted) ensureReader()
  }
}
