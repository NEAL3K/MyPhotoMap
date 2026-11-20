import { onUnmounted } from 'vue'

/**
 * 服务端全局事件通道（数据被改动后通知已打开的界面刷新）。
 * 所有订阅者共用一条连接；没有订阅者时断开，断线后自动重连。
 * 重连成功后补发一次 'reconnected'，订阅者可据此整体刷新（断线期间的事件收不到）。
 */
export type AppEvent = { type: 'albums-changed'; albumId?: number } | { type: 'reconnected' }

type Handler = (e: AppEvent) => void

const handlers = new Set<Handler>()
let ws: WebSocket | null = null
let retry: number | null = null
let everOpened = false

function connect() {
  if (ws || !handlers.size) return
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
      if (everOpened) for (const h of [...handlers]) h({ type: 'reconnected' })
      everOpened = true
    } else if (msg?.type === 'albums-changed') {
      for (const h of [...handlers]) h(msg as AppEvent)
    }
  }
  sock.onclose = () => {
    if (ws === sock) ws = null
    if (handlers.size && retry == null) {
      retry = window.setTimeout(() => {
        retry = null
        connect()
      }, 3000)
    }
  }
  sock.onerror = () => sock.close()
}

/** 订阅事件；页面卸载时自动取消。返回手动取消函数 */
export function useAppEvents(handler: Handler): () => void {
  handlers.add(handler)
  connect()
  const off = () => {
    handlers.delete(handler)
    if (!handlers.size) {
      if (retry != null) {
        clearTimeout(retry)
        retry = null
      }
      const s = ws
      ws = null
      everOpened = false
      s?.close()
    }
  }
  onUnmounted(off)
  return off
}
