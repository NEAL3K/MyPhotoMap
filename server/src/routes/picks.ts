import { Router, type RequestHandler } from 'express'
import { requireToken } from '../middleware/auth'
import { pickFolderInfo, pickDetails, pickStatus, putPicks, setPickFolder, verifiedPickTarget } from '../services/picks'
import { revealFile } from '../utils/revealFile'
import { broadcastEvent } from '../services/websocket'
import { ApiError, route } from '../utils/apiError'

export const picksRouter = Router()
let writing = false
let changing = 0
let exclusive: Promise<void> | null = null
let changingFolder = false

// 重扫、换库、垃圾桶和重置不能在校验后、建立链接前改变照片归属。
export const guardPickWrite: RequestHandler = (req, res, next) => {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next()
  // 残留缓存清理和其他缓存请求一样排队；扫描、移除和垃圾桶写入立即拒绝。
  const orphanCleanup = req.method === 'DELETE' && req.path === '/orphan-cache'
  if ((exclusive && !orphanCleanup) || changingFolder) return res.status(409).json({ error: '图库正在更新，请稍后重试' })
  if (writing) return res.status(409).json({ error: '正在加入选片夹，请稍后重试' })
  next()
}

// 必须等异步写入本身结束才释放，不能以浏览器断开时间为准。
export async function changingLibrary<T>(change: () => Promise<T>, alone = false) {
  while (exclusive) await exclusive
  if (alone && changing) throw new ApiError(409, '图库正在更新，请稍后重试')
  let release!: () => void
  if (alone) exclusive = new Promise<void>(resolve => { release = resolve })
  changing++
  try { return await change() }
  finally {
    changing--
    if (alone) { exclusive = null; release() }
  }
}
picksRouter.use(requireToken)
picksRouter.get('/', route(async (req, res) => res.json(req.query.details === '1' ? await pickDetails() : await pickStatus())))
picksRouter.post('/reveal', route(async (req, res) => {
  const target = await verifiedPickTarget(req.body)
  if (res.destroyed) return
  await revealFile(target)
  res.json({ ok: true })
}))
picksRouter.get('/folder', route((_req, res) => res.json(pickFolderInfo())))
picksRouter.put('/folder', route(async (req, res) => {
  if (changing || writing || changingFolder) throw new ApiError(409, '图库正在更新，请稍后重试')
  changingFolder = true
  try { await setPickFolder(req.body?.folder) }
  finally { changingFolder = false }
  res.json(pickFolderInfo())
  broadcastEvent({ type: 'picks-changed' })
}))
picksRouter.post('/', route(async (req, res) => {
  if (changing || writing || changingFolder) throw new ApiError(409, '图库正在更新，请稍后重试')
  if (res.destroyed) return
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  writing = true
  try {
    const result = await putPicks(req.body, controller.signal)
    broadcastEvent({ type: 'picks-changed' })
    if (!res.destroyed) res.json(result)
  } catch (error) {
    // 中途停止时前几项可能已经登记。请求校验不通过则没有任何文件操作，不通知。
    if (error instanceof ApiError && error.status === 503) broadcastEvent({ type: 'picks-changed' })
    throw error
  } finally {
    writing = false
  }
}))
