/**
 * 进度通信适配器
 *
 * 统一的进度推送接口，支持：
 * - WebSocket（当前实现，用于 Web 和 Electron）
 * - Electron IPC（预留，将来优化用）
 */

export interface ScanResult {
  added: number
  updated: number
  skippedFiles: number
  existingPhotos: number
  errors: number
  cleaned: number
  // 文件详情
  fileDetails?: {
    added: string[]
    updated: string[]
    existingPhotos: string[]
    skippedFiles: string[]
    errors: string[]
    cleaned: string[]
  }
}

export interface ProgressData {
  /** 已处理数量 */
  processed: number
  /** 总数量 */
  total: number
  /** 当前处理的文件名 */
  currentFile?: string
  /** 扫描阶段 */
  stage?: 'scanning' | 'complete' | 'error'
  /** 错误信息（如果有） */
  error?: string
  /** 扫描结果（仅在 stage 为 'complete' 时存在） */
  result?: ScanResult
}

export interface ProgressAdapter {
  /** 连接到进度推送服务 */
  connect(scanId: string): Promise<void>

  /** 监听进度更新 */
  onProgress(callback: (data: ProgressData) => void): void

  /** 监听错误 */
  onError(callback: (error: Error) => void): void

  /** 断开连接 */
  disconnect(): void
}

/**
 * WebSocket 实现
 */
export class WebSocketProgressAdapter implements ProgressAdapter {
  private ws: WebSocket | null = null
  private progressCallback: ((data: ProgressData) => void) | null = null
  private errorCallback: ((error: Error) => void) | null = null
  private reconnectTimer: number | null = null
  private scanId = ''
  // Track if a 'complete' message has already been delivered
  private hasCompletedMessage = false

  async connect(scanId: string): Promise<void> {
    this.scanId = scanId
    this.hasCompletedMessage = false

    return new Promise((resolve, reject) => {
      try {
        // 连接到 WebSocket 服务器
        // 在开发环境中，通过 Vite 代理连接（使用当前页面的 host:port）
        // 在生产环境中，连接到实际的后端服务器
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        const host = window.location.hostname
        const port = window.location.port
        const wsUrl = `${protocol}//${host}:${port}/ws/scan/${scanId}`

        console.log('[WebSocket] Connecting to:', wsUrl)
        this.ws = new WebSocket(wsUrl)

        this.ws.onopen = () => {
          console.log('[WebSocket] Connected to scan progress stream')
          resolve()
        }

        this.ws.onmessage = (event) => {
          try {
            const data: ProgressData = JSON.parse(event.data)
            // Mark completion if the server sent it via message
            if ((data as any)?.stage === 'complete') {
              this.hasCompletedMessage = true
            }
            this.progressCallback?.(data)
          } catch (error) {
            console.error('[WebSocket] Failed to parse message:', error)
          }
        }

        this.ws.onerror = (event) => {
          console.error('[WebSocket] Error:', event)
          const error = new Error('WebSocket connection error')
          this.errorCallback?.(error)
          reject(error)
        }

        this.ws.onclose = (event) => {
          console.log('[WebSocket] Connection closed:', event.code, event.reason)

          // If server closes cleanly with code 1000 and reason indicates completion,
          // but we never received a 'complete' message, synthesize a completion event
          // to avoid UI hanging on 'scanning'.
          const reason = (event as any)?.reason as string | undefined
          const isCleanCompleted = event.code === 1000 && event.wasClean &&
            (reason?.toLowerCase()?.includes('scan completed') ?? false)
          if (isCleanCompleted && !this.hasCompletedMessage) {
            try {
              this.progressCallback?.({ processed: 1, total: 1, stage: 'complete' })
            } catch {}
          }

          // 非正常关闭时尝试重连（仅在扫描过程中）
          if (!event.wasClean && this.scanId) {
            this.scheduleReconnect()
          }
        }

        // 连接超时处理
        setTimeout(() => {
          if (this.ws?.readyState !== WebSocket.OPEN) {
            reject(new Error('WebSocket connection timeout'))
          }
        }, 5000)

      } catch (error) {
        reject(error)
      }
    })
  }

  onProgress(callback: (data: ProgressData) => void): void {
    this.progressCallback = callback
  }

  onError(callback: (error: Error) => void): void {
    this.errorCallback = callback
  }

  disconnect(): void {
    // 清除重连定时器
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    // 关闭 WebSocket
    if (this.ws) {
      this.ws.close(1000, 'Client disconnect')
      this.ws = null
    }

    // 清除回调
    this.progressCallback = null
    this.errorCallback = null
    this.scanId = ''
    this.hasCompletedMessage = false
  }

  /**
   * 调度重连（指数退避策略）
   */
  private scheduleReconnect(attempt = 1): void {
    const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000) // 最多等待 10 秒

    console.log(`[WebSocket] Reconnecting in ${delay}ms (attempt ${attempt})`)

    this.reconnectTimer = window.setTimeout(async () => {
      try {
        await this.connect(this.scanId)
      } catch (error) {
        if (attempt < 5) {
          this.scheduleReconnect(attempt + 1)
        } else {
          console.error('[WebSocket] Max reconnection attempts reached')
          this.errorCallback?.(new Error('Failed to reconnect after 5 attempts'))
        }
      }
    }, delay)
  }
}

/**
 * Electron IPC 实现（预留）
 *
 * 将来迁移到 Electron 后，可以启用此实现以获得更好的性能
 */
export class ElectronIPCProgressAdapter implements ProgressAdapter {
  async connect(scanId: string): Promise<void> {
    // TODO: 实现 Electron IPC 连接
    // await window.electron.startScan(scanId)
    throw new Error('Electron IPC adapter not implemented yet')
  }

  onProgress(callback: (data: ProgressData) => void): void {
    // TODO: 监听 IPC 消息
    // window.electron.ipcRenderer.on('scan-progress', callback)
  }

  onError(callback: (error: Error) => void): void {
    // TODO: 监听 IPC 错误
    // window.electron.ipcRenderer.on('scan-error', callback)
  }

  disconnect(): void {
    // TODO: 移除 IPC 监听器
    // window.electron.ipcRenderer.removeAllListeners('scan-progress')
  }
}

/**
 * 工厂函数：自动选择适配器
 */
export function createProgressAdapter(): ProgressAdapter {
  // 检测是否在 Electron 环境中
  const isElectron = !!(window as any).electron

  if (isElectron) {
    // 将来可以切换到 Electron IPC
    // return new ElectronIPCProgressAdapter()
    console.log('[ProgressAdapter] Running in Electron, using WebSocket (IPC not implemented yet)')
  }

  return new WebSocketProgressAdapter()
}
