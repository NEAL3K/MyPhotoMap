import { Worker, parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { closeDB, currentDatabaseId, openAlbumSnapshot } from '../db'
import { ApiError } from '../utils/apiError'
import { albumMemberIds } from './albumMembers'
import { countSuggestions, previewPreset, querySuggestions } from './suggestions'
import { listPresets } from './presets'

type Read =
  | { kind: 'suggestions'; body: unknown }
  | { kind: 'counts' }
  | { kind: 'preview'; body: unknown }
  | { kind: 'ids'; id: number | 'loose' }
type Reply = { value: unknown } | { status: number; message: string }

// 打包后入口和服务在同一个模块。工作线程只打开只读快照，不监听端口，也不跑升级。
if (parentPort && workerData?.albumSnapshot) {
  const request: Read = workerData.request
  try {
    const db = openAlbumSnapshot()
    const value = db.transaction(() => {
      if (request.kind === 'suggestions') return querySuggestions(request.body)
      if (request.kind === 'preview') return previewPreset(request.body)
      if (request.kind === 'counts') {
        const list = listPresets()
        const counts = countSuggestions(list)
        return list.map(p => ({ ...p, draftCount: counts.get(p.id) ?? 0 }))
      }
      return albumMemberIds(request.id)
    })()
    parentPort.postMessage({ value })
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    parentPort.postMessage({ status: error.status, message: error.message })
  } finally {
    closeDB()
  }
  process.exit(0)
}

// 同时至多两份快照。切走时取消排队和正在计算的请求，避免堆积后台工作。
let running = 0
const waiting = new Set<() => void>()
export async function readAlbum(request: Read, signal: AbortSignal) {
  const database = currentDatabaseId()
  while (running >= 2 && !signal.aborted) {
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
  if (signal.aborted || !database) return
  running++
  try {
    const data = { albumSnapshot: true, request }
    // 源码运行时，Node 的工作线程不会自动加载 tsx 的 TypeScript 入口。
    const worker = import.meta.url.endsWith('.ts')
      ? new Worker(`
          const { workerData } = require('node:worker_threads')
          import(workerData.loader).then(m => m.tsImport(workerData.entry, workerData.entry))
        `, {
          eval: true,
          workerData: { ...data, entry: import.meta.url, loader: pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href },
        })
      : new Worker(new URL(import.meta.url), { workerData: data })
    const abort = () => { void worker.terminate() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const result = await new Promise<Reply | undefined>((resolve, reject) => {
        worker.once('message', resolve)
        worker.once('error', reject)
        worker.once('exit', code => signal.aborted ? resolve(undefined) : reject(new Error(`album worker exited: ${code}`)))
      })
      if (!result || signal.aborted) return
      if (database !== currentDatabaseId()) throw new ApiError(412, '数据库已更换，请刷新页面')
      if ('status' in result) throw new ApiError(result.status, result.message)
      return result.value
    } finally {
      signal.removeEventListener('abort', abort)
    }
  } finally {
    running--
    waiting.values().next().value?.()
  }
}
