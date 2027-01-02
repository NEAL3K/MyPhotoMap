// 重置只依赖线程的生命周期，不能引入会在打包入口执行的相册查询模块。
import type { Worker } from 'node:worker_threads'
import { ApiError } from '../utils/apiError'

const active = new Set<Worker>()
const waiting = new Set<() => void>()
let paused = false

export function pauseAlbumReads() {
  paused = true
  for (const wake of waiting) wake()
  // terminate 的 Promise 在 exit 后完成。收到结果时，线程可能还在关闭 SQLite。
  return Promise.all([...active].map(worker => worker.terminate()))
}

export function resumeAlbumReads() {
  paused = false
}

export async function runAlbumWorker<T>(start: () => Worker, signal: AbortSignal): Promise<T | undefined> {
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
    const worker = start()
    active.add(worker)
    const abort = () => { void worker.terminate() }
    signal.addEventListener('abort', abort, { once: true })
    return await new Promise<T | undefined>((resolve, reject) => {
      let reply: T | undefined
      let failure: Error | undefined
      worker.once('message', value => { reply = value })
      worker.once('error', error => { failure = error })
      worker.once('exit', code => {
        active.delete(worker)
        signal.removeEventListener('abort', abort)
        if (signal.aborted) resolve(undefined)
        else if (paused) reject(new ApiError(409, '正在重置数据库'))
        else if (failure || code !== 0 || reply === undefined) reject(failure ?? new Error(`album worker exited: ${code}`))
        else resolve(reply)
      })
    })
  } finally {
    waiting.values().next().value?.()
  }
}
