import { Worker, parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { closeDB, currentDatabaseId, openAlbumSnapshot } from '../db'
import { ApiError } from '../utils/apiError'
import { albumMemberIds } from './albumMembers'
import { countSuggestions, previewPreset, querySuggestions } from './suggestions'
import { runAlbumWorker } from './albumWorkers'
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

export async function readAlbum(request: Read, signal: AbortSignal) {
  const database = currentDatabaseId()
  const result = await runAlbumWorker<Reply>(() => {
    if (!database) throw new ApiError(409, '正在重置数据库')
    const data = { albumSnapshot: true, request }
    // 源码运行时，Node 的工作线程不会自动加载 tsx 的 TypeScript 入口。
    return import.meta.url.endsWith('.ts')
      ? new Worker(`
          const { workerData } = require('node:worker_threads')
          import(workerData.loader).then(m => m.tsImport(workerData.entry, workerData.entry))
        `, {
          eval: true,
          workerData: { ...data, entry: import.meta.url, loader: pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href },
        })
      : new Worker(new URL(import.meta.url), { workerData: data })
  }, signal)
  if (!result || signal.aborted) return
  if (database !== currentDatabaseId()) throw new ApiError(412, '数据库已更换，请刷新页面')
  if ('status' in result) throw new ApiError(result.status, result.message)
  return result.value
}
