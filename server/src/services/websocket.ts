import { WebSocketServer, WebSocket } from 'ws'
import { Server as HTTPServer } from 'http'
import type { ScanResult } from './scan'

/**
 * 进度数据接口
 */
export interface ProgressData {
  processed: number
  total: number
  currentFile?: string
  stage: 'scanning' | 'complete' | 'error'
  error?: string
  result?: ScanResult
}

/**
 * 扫描会话管理器
 */
class ScanSessionManager {
  private sessions = new Map<string, Set<WebSocket>>()
  // Store last progress per scan to replay for late joiners
  private lastState = new Map<string, ProgressData>()

  /**
   * 创建新的扫描会话
   */
  createSession(scanId: string): void {
    if (!this.sessions.has(scanId)) {
      this.sessions.set(scanId, new Set())
    }
  }

  /**
   * 添加客户端到会话
   */
  addClient(scanId: string, ws: WebSocket): void {
    let clients = this.sessions.get(scanId)
    if (!clients) {
      clients = new Set()
      this.sessions.set(scanId, clients)
    }
    clients.add(ws)
    // Replay last known state to the new client (if any)
    const last = this.lastState.get(scanId)
    if (last && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(last))
      } catch {}
    }
  }

  /**
   * 移除客户端
   */
  removeClient(scanId: string, ws: WebSocket): void {
    const clients = this.sessions.get(scanId)
    if (clients) {
      clients.delete(ws)
      // 如果没有客户端了，清理会话
      if (clients.size === 0) {
        this.sessions.delete(scanId)
      }
    }
  }

  /**
   * 广播进度更新到会话的所有客户端
   */
  broadcast(scanId: string, data: ProgressData): void {
    const clients = this.sessions.get(scanId)
    if (!clients) return

    const message = JSON.stringify(data)
    const deadClients: WebSocket[] = []
    // Track last state for this scan
    this.lastState.set(scanId, data)

    clients.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(message)
      } else {
        deadClients.push(ws)
      }
    })

    // 清理断开的连接
    deadClients.forEach((ws) => this.removeClient(scanId, ws))
  }

  /**
   * 关闭会话的所有连接
   */
  closeSession(scanId: string): void {
    const clients = this.sessions.get(scanId)
    if (clients) {
      clients.forEach((ws) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1000, 'Scan completed')
        }
      })
      this.sessions.delete(scanId)
    }
    // Delay cleanup of last state briefly to allow late joiners to get completion
    setTimeout(() => {
      this.lastState.delete(scanId)
    }, 2000)
  }

  /**
   * 获取会话的客户端数量
   */
  getClientCount(scanId: string): number {
    return this.sessions.get(scanId)?.size ?? 0
  }
}

// 单例实例
export const scanSessionManager = new ScanSessionManager()

/**
 * 全局事件通道（/ws/events）：数据被改动后通知所有已打开的界面刷新，不管改动来自界面还是命令行。
 * - albums-changed：相册被创建、修改、删除，或成员被手动调整（确认 / 合并建议也会新建相册）；
 * - presets-changed：预设被新建、修改、复制、恢复默认或删除；
 * - suggestions-changed：建议可能变了（预设变了，或有草稿被确认、合并、忽略、取消忽略）
 */
export type AppEvent =
  | { type: 'albums-changed'; albumId?: number }
  | { type: 'presets-changed'; presetId?: string }
  | { type: 'suggestions-changed' }

const eventClients = new Set<WebSocket>()

export function broadcastEvent(event: AppEvent): void {
  const message = JSON.stringify(event)
  for (const ws of eventClients) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(message)
      } catch {}
    } else {
      eventClients.delete(ws)
    }
  }
}

/**
 * 初始化 WebSocket 服务器
 */
export function initWebSocketServer(httpServer: HTTPServer): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true  // 使用 noServer 模式，手动处理升级请求
  })

  // 手动处理 HTTP 升级请求
  httpServer.on('upgrade', (request, socket, head) => {
    const url = request.url || ''

    // 全局事件通道
    if (url === '/ws/events') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        eventClients.add(ws)
        ws.on('close', () => eventClients.delete(ws))
        ws.on('error', () => eventClients.delete(ws))
        ws.send(JSON.stringify({ type: 'connected' }))
      })
      return
    }

    // 检查是否是 WebSocket 扫描路径
    if (url.startsWith('/ws/scan/')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request)
      })
    } else {
      // 不是 WebSocket 路径，关闭连接
      socket.destroy()
    }
  })

  wss.on('connection', (ws, req) => {
    // 从 URL 中提取 scanId
    // URL 格式: /ws/scan/:scanId
    const url = req.url || ''
    const match = url.match(/^\/ws\/scan\/(.+)$/)
    const scanId = match?.[1]

    if (!scanId) {
      console.error('[WebSocket] No scanId provided in URL:', url)
      ws.close(1008, 'Missing scanId')
      return
    }

    console.log(`[WebSocket] Client connected to scan: ${scanId}`)
    scanSessionManager.addClient(scanId, ws)

    // 发送连接确认
    ws.send(JSON.stringify({
      type: 'connected',
      scanId,
      timestamp: Date.now()
    }))

    ws.on('close', () => {
      console.log(`[WebSocket] Client disconnected from scan: ${scanId}`)
      scanSessionManager.removeClient(scanId, ws)
    })

    ws.on('error', (error) => {
      console.error(`[WebSocket] Error for scan ${scanId}:`, error)
      scanSessionManager.removeClient(scanId, ws)
    })
  })

  wss.on('error', (error) => {
    console.error('[WebSocket Server] Error:', error)
  })

  console.log('[WebSocket Server] Initialized on path /ws/scan')

  return wss
}
