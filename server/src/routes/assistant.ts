import { Router } from 'express'
import { getDB } from '../db'
import { requireToken } from '../middleware/auth'
import { MAX_RESULT_BYTES, parseCall } from '../mcp/contract'
import { read } from '../mcp/read'
import { save } from '../mcp/save'
import { broadcastEvent } from '../services/websocket'
import { ApiError } from '../utils/apiError'

export const assistantRouter = Router()

// 只在现有本机 API 下提供固定操作。所有读取也必须认证。事务内完成复核、保存和结果大小检查。
assistantRouter.post('/', requireToken, (req, res) => {
  try {
    const call = parseCall(req.body, true)
    if (!call) return res.sendStatus(400)
    let changed: number | undefined
    const text = getDB().transaction(() => {
      const result = call.name === 'album_create' || call.name === 'album_update' ? save(call) : read(call)
      if ('dryRun' in result && !result.dryRun && 'albumId' in result && typeof result.albumId === 'number') changed = result.albumId
      const data = { kind: call.name, ...result }
      let json = JSON.stringify(data)
      if ('items' in data) {
        while (Buffer.byteLength(json) > MAX_RESULT_BYTES && data.items.length > 1) {
          data.items.pop()
          data.nextOffset = data.offset + data.items.length
          json = JSON.stringify(data)
        }
      }
      if (Buffer.byteLength(json) > MAX_RESULT_BYTES) throw new ApiError(413, '结果过长')
      return json
    })()
    if (changed !== undefined) broadcastEvent({ type: 'albums-changed', albumId: changed })
    res.type('json').send(text)
  } catch (error) {
    res.sendStatus(error instanceof ApiError ? error.status : 500)
  }
})
