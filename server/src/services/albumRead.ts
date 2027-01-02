import { Worker, parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { closeDB, currentDatabaseId, getDB, getOpenDB, openAlbumSnapshot } from '../db'
import { ApiError } from '../utils/apiError'
import { albumMemberIds } from './albumMembers'
import { countSuggestions, previewPreset, querySuggestions } from './suggestions'
import { runAlbumWorker, warmReader } from './albumWorkers'
import { listPresets } from './presets'
import type { Response } from 'express'
import { computeAlbumFacets } from './albumFacets'
import { previewFilter } from './albums'
import { listPlaceGroups, nameOnlyGroups } from './places'
import { yearBookCovers } from './yearBook'
import { pictureMemoryBudget } from './librarySettings'
import { readRevision } from './readRevision'
import { AiError } from './ai/client'
import { rankSnapshot, type Ranking } from './ai/findPhotos'

type Page =
  | { kind: 'facets'; filter: unknown }
  | { kind: 'filterPreview'; body: unknown }
  | { kind: 'places'; names: boolean }
  | { kind: 'years'; years: unknown }

type Read =
  | Page
  | Ranking
  | { kind: 'suggestions'; body: unknown }
  | { kind: 'counts' }
  | { kind: 'preview'; body: unknown }
  | { kind: 'ids'; id: number | 'loose' }
type Reply = { ai: AiError['code'] } | { value: unknown } | { status: number; message: string }

// 打包后入口和服务在同一个模块。工作线程只打开只读快照，不监听端口，也不跑升级。
if (parentPort && workerData?.albumSnapshot) {
  parentPort.on('message', (request: Read) => {
    parentPort!.postMessage(execute(request))
  })
}

function execute(request: Read): Reply {
  try {
    const db = openAlbumSnapshot()
    // 文件映射按访问的页载入，随只读连接关闭而解除。未映射的部分仍由 SQLite 正常读取。
    if (['rank', 'facets', 'filterPreview', 'places', 'years'].includes(request.kind)) {
      db.pragma(`mmap_size = ${pictureMemoryBudget()}`)
    }
    const value = db.transaction(() => {
      if (request.kind === 'rank') return rankSnapshot(request)
      if (request.kind === 'years') return yearBookCovers(request.years)
      if (request.kind === 'places') {
        const groups = listPlaceGroups()
        return request.names ? [...groups, ...nameOnlyGroups()] : groups
      }
      if (request.kind === 'facets') return computeAlbumFacets(request.filter)
      if (request.kind === 'filterPreview') return previewFilter(request.body)
      if (request.kind === 'suggestions') return querySuggestions(request.body)
      if (request.kind === 'preview') return previewPreset(request.body)
      if (request.kind === 'counts') {
        const list = listPresets()
        const counts = countSuggestions(list)
        return list.map(p => ({ ...p, draftCount: counts.get(p.id) ?? 0 }))
      }
      return albumMemberIds(request.id)
    })()
    return { value }
  } catch (error) {
    if (error instanceof AiError) return { ai: error.code }
    if (!(error instanceof ApiError)) throw error
    return { status: error.status, message: error.message }
  } finally {
    closeDB()
  }
}

function startReader() {
  const data = { albumSnapshot: true }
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
}

// 只加载代码，不打开图库。并发的第二个线程按需启动。
export function warmPageReader() {
  warmReader(startReader)
}

export async function readAlbum(request: Read, signal: AbortSignal) {
  const database = currentDatabaseId()
  if (!database) throw new ApiError(409, '正在重置数据库')
  const result = await runAlbumWorker<Reply>(startReader, signal, request)
  if (!result || signal.aborted) return
  if (database !== currentDatabaseId()) throw new ApiError(412, '数据库已更换，请刷新页面')
  if ('ai' in result) throw new AiError(result.ai)
  if ('status' in result) throw new ApiError(result.status, result.message)
  return result.value
}

// 每种页面只保留最近一组参数。写入期间的快照可以响应原请求，不能覆盖新版本的缓存。
const pages = new WeakMap<ReturnType<typeof getDB>, Map<Page['kind'], { key: string; value: unknown }>>()
export async function readPage(request: Page, signal: AbortSignal) {
  const db = getDB()
  const version = () => {
    if (request.kind === 'years') return readRevision('years')
    const places = readRevision('places')
    return request.kind === 'filterPreview' ? places + ':' + readRevision('preview') : places
  }
  if (signal.aborted) return
  const revision = version()
  const key = JSON.stringify([request, revision])
  const cache = pages.get(db) ?? new Map()
  pages.set(db, cache)
  const hit = cache.get(request.kind)
  if (hit?.key === key) return hit.value
  const value = await readAlbum(request, signal)
  if (!signal.aborted && db === getOpenDB() && revision === version()) {
    cache.set(request.kind, { key, value })
  }
  return value
}

export async function sendPage(res: Response, request: Page) {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const value = await readPage(request, controller.signal)
  if (!res.destroyed) res.json(value)
}
