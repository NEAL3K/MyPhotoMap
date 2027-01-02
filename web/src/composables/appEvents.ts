import { onUnmounted, ref } from 'vue'
import { invalidateConfirms, loadConfirms } from './confirmSkip'

/**
 * 服务端全局事件通道（数据被改动后通知已打开的界面刷新）。
 * 所有订阅者共用一条连接；没有订阅者时断开，断线后自动重连。
 * 重连成功后补发一次 'reconnected'，订阅者可据此整体刷新（断线期间的事件收不到）。
 */
/** 改地名、填地点后一张照片的结果（与服务端 PhotoPlacePatch 一致） */
export type PhotoPlacePatch = {
  id: string
  locationName: string | null
  placeOriginalName: string | null
  placeOverride: string | null
  country: string | null
  city: string | null
  placeGroupId: number | null
  geoLat: number | null
  geoLng: number | null
  manualLat: number | null
  manualName: string | null
}

// moved：有照片的坐标变了，地图要重画
/** 一张照片改了成片标记、星级或标签后的结果，只带改了的那一项（与服务端 PhotoMark 一致） */
export type PhotoMark = { id: string } & ({ portfolioPick: number | null; isFinal: number } | { rating: number | null } | { userTags: string[] })

// photos：这次变化是改了照片的成片标记、星级或标签时带上
export type AppEvent = { type: 'albums-changed'; albumId?: number; photos?: PhotoMark[] } | { type: 'photos-changed'; rev?: string; photos?: PhotoPlacePatch[]; moved?: boolean; invalidated?: boolean } | { type: 'reconnected' } | { type: 'picks-changed' }

/** 后台任务的事件：单个任务的最新快照，或重连后需要整体重新读取 */
export type TaskEvent = { type: 'task'; task: unknown } | { type: 'reconnected' }

type Handler = (e: AppEvent) => void

/** 图库占用空间统计更新了（或重连后需要重新读取） */
export type StorageEvent = { type: 'storage-changed' } | { type: 'reconnected' }

/** 图库的设置变了（或重连后需要重新读取） */
export type LibraryEvent = { type: 'libraries-changed'; root?: string | null; covers?: import('../components/library/types').LibraryCover[] } | { type: 'reconnected' }

/** 垃圾桶变了（或重连后需要重新读取） */
export type TrashEvent = { type: 'trash-changed' } | { type: 'reconnected' }

/** 重复与相似的分组变了：更新完成、忽略了一对、找回（或重连后需要重新读取） */
export type CompareEvent = { type: 'compare-changed' } | { type: 'reconnected' }
/** 人物的识别结果、名字或归属变了（或重连后需要重新读取） */
export type PeopleEvent = { type: 'people-changed' } | { type: 'reconnected' }

const handlers = new Set<Handler>()
// 任务事件单独一路订阅：任务进度很密，不能让只关心相册的页面被它触发刷新
const taskHandlers = new Set<(e: TaskEvent) => void>()
// 占用空间统计的事件同样单独订阅，不触发相册页的刷新
const storageHandlers = new Set<(e: StorageEvent) => void>()
// 图库设置的变化只有图库窗口和缓存上限关心
const libraryHandlers = new Set<(e: LibraryEvent) => void>()
// 垃圾桶的变化只有垃圾桶自己的状态关心
const trashHandlers = new Set<(e: TrashEvent) => void>()
// 只有重复与相似页关心
const compareHandlers = new Set<(e: CompareEvent) => void>()
// 人物的变化只有人物窗口、大图和设置关心
const peopleHandlers = new Set<(e: PeopleEvent) => void>()
/** AI 任务进度与设置独立刷新，避免每张照片都引起相册刷新。 */
export type AiEvent = { type: 'ai-changed' } | { type: 'reconnected' }
const aiHandlers = new Set<(e: AiEvent) => void>()
const hasSubscribers = () => compareHandlers.size > 0 || aiHandlers.size > 0 || peopleHandlers.size > 0 || trashHandlers.size > 0 || handlers.size > 0 || taskHandlers.size > 0 || storageHandlers.size > 0 || libraryHandlers.size > 0
let ws: WebSocket | null = null
let retry: number | null = null
let everOpened = false
// 断线期间可能错过换库。重连后由照片 store 接手验证。
export const awaitingReconnect = ref(false)
let initialServerVersion: string | null = null
let initialServerBuildId: string | null = null

function shouldReloadOnReconnect(msg: any): boolean {
  const version = typeof msg?.version === 'string' && msg.version ? msg.version : null
  const buildId = typeof msg?.buildId === 'string' && msg.buildId ? msg.buildId : null
  const packaged = Boolean(msg?.packaged)
  // 版本变化一律刷新；打包模式下即使同版本号重装/更新了产物（buildId 变化）也刷新
  if (version && initialServerVersion && version !== initialServerVersion) return true
  if (packaged && buildId && initialServerBuildId && buildId !== initialServerBuildId) return true
  return false
}

function connect() {
  if (ws || !hasSubscribers()) return
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const sock = new WebSocket(`${proto}//${window.location.host}/ws/events`)
  ws = sock
  sock.onmessage = (ev) => {
    let msg: any
    try {
      msg = JSON.parse(ev.data)
    } catch {
      return
    }
    if (msg?.type === 'connected') {
      void loadConfirms()
      if (everOpened) {
        if (shouldReloadOnReconnect(msg)) {
          window.location.reload()
          return
        }
        for (const h of [...handlers]) h({ type: 'reconnected' })
        for (const h of [...taskHandlers]) h({ type: 'reconnected' })
        for (const h of [...storageHandlers]) h({ type: 'reconnected' })
        for (const h of [...libraryHandlers]) h({ type: 'reconnected' })
        for (const h of [...trashHandlers]) h({ type: 'reconnected' })
        for (const h of [...compareHandlers]) h({ type: 'reconnected' })
        for (const h of [...peopleHandlers]) h({ type: 'reconnected' })
        for (const h of [...aiHandlers]) h({ type: 'reconnected' })
        window.dispatchEvent(new Event('mpm-ai-changed'))
      } else {
        if (typeof msg?.version === 'string' && msg.version) initialServerVersion = msg.version
        if (typeof msg?.buildId === 'string' && msg.buildId) initialServerBuildId = msg.buildId
      }
      everOpened = true
      awaitingReconnect.value = false
    } else if (msg?.type === 'albums-changed' || msg?.type === 'photos-changed' || msg?.type === 'picks-changed') {
      for (const h of [...handlers]) h(msg as AppEvent)
    } else if (msg?.type === 'confirms-changed') {
      void loadConfirms()
    } else if (msg?.type === 'task') {
      for (const h of [...taskHandlers]) h(msg as TaskEvent)
    } else if (msg?.type === 'libraries-changed') {
      for (const h of [...libraryHandlers]) h(msg as LibraryEvent)
    } else if (msg?.type === 'trash-changed') {
      for (const h of [...trashHandlers]) h(msg as TrashEvent)
    } else if (msg?.type === 'compare-changed') {
      for (const h of [...compareHandlers]) h(msg as CompareEvent)
    } else if (msg?.type === 'ai-changed') {
      for (const h of [...aiHandlers]) h(msg as AiEvent)
      if (!msg.progressOnly) window.dispatchEvent(new Event('mpm-ai-changed'))
    } else if (msg?.type === 'people-changed') {
      for (const h of [...peopleHandlers]) h(msg as PeopleEvent)
    } else if (msg?.type === 'storage-changed') {
      for (const h of [...storageHandlers]) h(msg as StorageEvent)
    }
  }
  sock.onclose = () => {
    if (ws === sock) {
      ws = null
      awaitingReconnect.value = everOpened
      invalidateConfirms()
    }
    if (hasSubscribers() && retry == null) {
      retry = window.setTimeout(() => {
        retry = null
        connect()
      }, 3000)
    }
  }
  sock.onerror = () => sock.close()
}

/** 订阅事件（不绑组件生命周期）；返回取消函数 */
export function subscribeAppEvents(handler: Handler): () => void {
  handlers.add(handler)
  connect()
  return () => {
    handlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅事件；页面卸载时自动取消。返回手动取消函数 */
export function useAppEvents(handler: Handler): () => void {
  const off = subscribeAppEvents(handler)
  onUnmounted(off)
  return off
}

function closeIfIdle() {
  if (hasSubscribers()) return
  if (retry != null) {
    clearTimeout(retry)
    retry = null
  }
  const s = ws
  ws = null
  everOpened = false
  s?.close()
}

/** 订阅后台任务事件（不绑组件生命周期，由调用方决定何时取消）；返回取消函数 */
export function subscribeTaskEvents(handler: (e: TaskEvent) => void): () => void {
  taskHandlers.add(handler)
  connect()
  return () => {
    taskHandlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅图库占用空间统计的更新（不绑组件生命周期）；返回取消函数 */
export function subscribeStorageEvents(handler: (e: StorageEvent) => void): () => void {
  storageHandlers.add(handler)
  connect()
  return () => {
    storageHandlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅垃圾桶的变化（不绑组件生命周期）；返回取消函数 */
export function subscribeTrashEvents(handler: (e: TrashEvent) => void): () => void {
  trashHandlers.add(handler)
  connect()
  return () => {
    trashHandlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅重复与相似分组的变化（不绑组件生命周期）；返回取消函数 */
export function subscribeCompareEvents(handler: (e: CompareEvent) => void): () => void {
  compareHandlers.add(handler)
  connect()
  return () => {
    compareHandlers.delete(handler)
    closeIfIdle()
  }
}

export function subscribeAiEvents(handler: (e: AiEvent) => void): () => void {
  aiHandlers.add(handler)
  connect()
  return () => {
    aiHandlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅人物的变化（不绑组件生命周期）；返回取消函数 */
export function subscribePeopleEvents(handler: (e: PeopleEvent) => void): () => void {
  peopleHandlers.add(handler)
  connect()
  return () => {
    peopleHandlers.delete(handler)
    closeIfIdle()
  }
}

/** 订阅图库设置的变化（不绑组件生命周期）；返回取消函数 */
export function subscribeLibraryEvents(handler: (e: LibraryEvent) => void): () => void {
  libraryHandlers.add(handler)
  connect()
  return () => {
    libraryHandlers.delete(handler)
    closeIfIdle()
  }
}
