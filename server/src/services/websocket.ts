import { WebSocketServer, WebSocket } from 'ws'
import { Server as HTTPServer } from 'http'
import type { TaskInfo } from './tasks'

/**
 * 全局事件通道（/ws/events）：数据被改动后通知所有已打开的界面刷新，不管改动来自界面还是命令行。
 * - albums-changed：相册被创建、修改、删除，或成员被手动调整（确认 / 合并建议也会新建相册），或有照片改了成片标记、星级（带 photos）；
 * - photos-changed：照片的地名、成片判定、高像素预览地址等变了（改地名、重新获取或清除地名、改成片文件夹、改预览方式），
 *   或照片本身变了（移除图库、更改图库位置、重置数据库）。
 *   改地名、填地点、改常用地点时带上改后的值（photos；改动的照片很多时不带）和编号 rev，发起的窗口已经用接口返回值更新过，按编号认出来不再处理；不带 photos 的要整体重新读取；
 *   moved：其中有照片的坐标变了，地图要重画；
 * - libraries-changed：图库的设置变了（高像素预览方式、迷你缩略图等开关、缓存上限），打开着的图库窗口重新读取；
 * - presets-changed：预设被新建、修改、复制、恢复默认或删除；
 * - suggestions-changed：建议可能变了（预设变了，或有草稿被确认、合并、忽略、取消忽略）；
 * - trash-changed：垃圾桶变了（放进、恢复、修改默认值、删除完成、扫描清理或更新照片）；
 * - compare-changed：重复与相似的分组变了（更新完成、忽略了一对、找回）；
 * - storage-changed：图库缓存的统计（占用空间和张数）重新算完了（界面按需重新读取）；
 * - people-changed：人物变了（分析出新的脸、分组、确认、更正、合并、撤销，或人物识别的设置）；
 * - task：后台任务（扫描、查询地名、预览补生成、人物分析）的状态或进度有变化，附带该任务的最新快照
 */
/** 一张照片改了成片标记、星级或标签后的结果，只带改了的那一项 */
export type PhotoMark = { id: string } & ({ portfolioPick: number | null; isFinal: number } | { rating: number | null } | { userTags: string[] })

/** 改地名、填地点后一张照片的结果 */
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

export type AppEvent =
  | { type: 'picks-changed' }
  | { type: 'albums-changed'; albumId?: number; photos?: PhotoMark[] }
  | { type: 'photos-changed'; rev?: string; photos?: PhotoPlacePatch[]; moved?: boolean; captureTimesOnly?: boolean; invalidated?: boolean }
  | { type: 'libraries-changed'; root?: string | null; covers?: import('./libraryCovers').LibraryCover[] }
  | { type: 'presets-changed'; presetId?: string }
  | { type: 'suggestions-changed' }
  | { type: 'confirms-changed' }
  | { type: 'storage-changed' }
  | { type: 'trash-changed' }
  | { type: 'compare-changed' }
  | { type: 'people-changed' }
  | { type: 'ai-changed'; progressOnly?: boolean; clipFinished?: boolean; completedRoot?: string | null }
  | { type: 'task'; task: TaskInfo }

const eventClients = new Set<WebSocket>()
const listeners = new Set<(event: AppEvent) => void>()
export function onAppEvent(listener: (event: AppEvent) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function broadcastEvent(event: AppEvent): void {
  for (const listener of listeners) listener(event)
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

/** 移除图库、更改图库位置、重置数据库成功后调用：照片整体变了，建议也跟着变 */
export function broadcastLibraryChanged(): void {
  broadcastEvent({ type: 'photos-changed', invalidated: true })
  broadcastEvent({ type: 'suggestions-changed' })
}

export interface WsServerMeta {
  version?: string
  buildId?: string
  packaged?: boolean
}

/**
 * 初始化 WebSocket 服务器
 */
export function initWebSocketServer(httpServer: HTTPServer, meta: WsServerMeta = {}): WebSocketServer {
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
        ws.send(JSON.stringify({ type: 'connected', ...meta }))
      })
      return
    }

    // 其余路径不是 WebSocket 服务，关闭连接
    socket.destroy()
  })

  wss.on('error', (error) => {
    console.error('[WebSocket Server] Error:', error)
  })

  console.log('[WebSocket Server] Initialized on path /ws/events')

  return wss
}
