import express from 'express'
import { createServer } from 'http'
import path from 'node:path'
import { APP, PATHS } from './config'
import { prepareDB } from './db'
import { migrateCacheNaming } from './services/cacheMigration'
import { photosRouter } from './routes/photos'
import { imagesRouter } from './routes/images'
import { scanRouter } from './routes/scan'
import { localImagesRouter } from './routes/local-images'
import { resetRouter } from './routes/reset'
import { configRouter } from './routes/config'
import { placesRouter } from './routes/places'
import { librariesRouter } from './routes/libraries'
import { fsRouter } from './routes/fs'
import { albumsRouter } from './routes/albums'
import { albumBackdropRouter } from './routes/albumBackdrop'
import { presetsRouter } from './routes/presets'
import { suggestionsRouter } from './routes/suggestions'
import { previewsRouter } from './routes/previews'
import { thumbhashRouter } from './routes/thumbhash'
import { miniThumbsRouter } from './routes/miniThumbs'
import { thumbsRouter } from './routes/thumbs'
import { heicRouter } from './routes/heic'
import { tasksRouter } from './routes/tasks'
import { initWebSocketServer, broadcastEvent } from './services/websocket'
import { onTaskChange } from './services/tasks'
import { onStorageChange, watchStorageTasks } from './services/libraryStorage'
import { loopbackGuard } from './middleware/auth'
import { getToken, writeRuntimeFile } from './services/runtime'

prepareDB()
migrateCacheNaming()

const app = express()
app.use(express.json({ limit: '5mb' }))

// /api 只接受本机访问；修改类请求不接受其他网站的 Origin
app.use('/api', loopbackGuard)

// 界面取修改接口的令牌（跨站网页读不到响应；Host 经上面的防护校验）
app.get('/api/session', (_req, res) => res.json({ token: getToken() }))

// API routes
app.use('/api/photos', photosRouter)
app.use('/api/scan', scanRouter)
app.use('/api/reset', resetRouter)
app.use('/api/config', configRouter)
app.use('/api/places', placesRouter)
app.use('/api/libraries', librariesRouter)
app.use('/api/fs', fsRouter)
app.use('/api/albums', albumsRouter)
app.use('/api/album-backdrop-tuning', albumBackdropRouter)
app.use('/api/presets', presetsRouter)
app.use('/api/suggestions', suggestionsRouter)
app.use('/api/previews', previewsRouter)
app.use('/api/thumbhash', thumbhashRouter)
app.use('/api/mini-thumbs', miniThumbsRouter)
app.use('/api/thumbs', thumbsRouter)
app.use('/api/heic', heicRouter)
app.use('/api/tasks', tasksRouter)

// API 的请求体解析错误（如 JSON 格式不对）也按 { error } 返回
app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err)
  const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500
  res.status(status).json({ error: status === 500 ? '服务器内部错误' : '请求格式不正确：' + (err?.message ?? '') })
})

// Image routes
app.use('/', imagesRouter)
app.use('/local-image', localImagesRouter)

// Health & info
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', photosPath: PATHS.PHOTOS_BASE_PATH, thumbsPath: PATHS.THUMBS_BASE_PATH })
})

// 创建 HTTP 服务器
const httpServer = createServer(app)

// 初始化 WebSocket 服务器
initWebSocketServer(httpServer)
// 后台任务的状态和进度经全局事件通道推给所有打开的界面
onTaskChange((task) => {
  broadcastEvent({ type: 'task', task })
  // 扫描、查询地名结束后数据有变化：相册（按条件收纳的照片数、地名）也跟着刷新
  if (task.status === 'done' || task.status === 'cancelled') {
    const r = (task.result ?? {}) as Record<string, number>
    const changed = task.kind === 'scan' ? (r.added ?? 0) + (r.updated ?? 0) + (r.moved ?? 0) + (r.cleaned ?? 0) > 0 : task.kind === 'geocode' && (r.done ?? 0) > 0
    if (changed) broadcastEvent({ type: 'albums-changed' })
  }
})

// 图库占用空间：任务结束后重新统计，算完通知界面刷新
watchStorageTasks()
onStorageChange(() => broadcastEvent({ type: 'storage-changed' }))

// 启动服务器
// 只监听本机回环地址：API 密钥可经接口修改，不对局域网开放
httpServer.listen(APP.PORT, '127.0.0.1', () => {
  console.log(`MyPhotoMap server listening on http://localhost:${APP.PORT}`)
  console.log(`WebSocket server ready on ws://localhost:${APP.PORT}/ws/events`)
  writeRuntimeFile(APP.PORT)
})

