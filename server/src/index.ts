import crypto from 'node:crypto'
import express from 'express'
import { createServer } from 'http'
import { exiftool } from 'exiftool-vendored'
import { APP, PATHS } from './config'
import { closeDB, closeUsageDB, prepareDB, getDB } from './db'
import { refreshPendingCaptureTimes, UpgradeBlockedError } from './services/captureTimeUpgrade'
import { upgradeBlockedHandler } from './middleware/upgradeBlocked'
import { recomputeEditDetection } from './services/editDetection'
import { recomputeSequenceGroups } from './services/sequenceGroups'
import { assignPlaceGroups, resolvePhotos } from './services/places'
import { migrateCacheNaming } from './services/cacheMigration'
import { photosRouter } from './routes/photos'
import { scenesRouter } from './routes/scenes'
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
import { trashRouter } from './routes/trash'
import { watchComparison, pauseComparison } from './services/compareLibrary'
import { compareRouter } from './routes/compare'
import { peopleRouter } from './routes/people'
import { ocrRouter } from './routes/ocr'
import { aiRouter } from './routes/ai'
import { findPhotosRouter } from './routes/findPhotos'
import { startAi, suspendAi, watchAi } from './services/ai'
import { resumeFaceTask } from './services/faceTask'
import { registerPeopleAi } from './services/peopleAi'
import { resumeClearPeople, upgradeHistory } from './services/people'
import { purgeDeletedPhotos } from './services/deletedPhotos'
import { initWebSocketServer, broadcastEvent } from './services/websocket'
import { onTaskChange } from './services/tasks'
import { onStorageChange, watchStorageTasks } from './services/libraryStorage'
import { loopbackGuard, requireToken } from './middleware/auth'
import { guardPickWrite, picksRouter } from './routes/picks'
import { getToken, removeRuntimeFile, writeRuntimeFile } from './services/runtime'
import { photoIndex } from './services/photoIndex'
import { resumeGrouping } from './services/faceResults'
import { isResettingDatabase } from './services/reset'
import { checkUnchangedPlaces } from './services/places'
import { afterFirstPage } from './services/startup'
import { mountStaticWeb } from './services/staticWeb'
import { warmPageReader } from './services/albumRead'
import { isMainThread } from 'node:worker_threads'

// 打包后只读线程与 HTTP 服务共用入口。
if (isMainThread) startServer()

function startServer() {
  const SERVER_BUILD_ID = crypto.randomBytes(8).toString('hex')

  // 旧库升级前的备份做不成时不升级：照常起服务，但只回答说明，不读写照片数据
  let upgradeBlocked: string | null = null
  try {
    prepareDB()
    const db = getDB()
    if (db.prepare("SELECT 1 FROM settings WHERE key = 'rebuildManualGps'").get()) {
      db.transaction(() => {
        if (db.prepare('SELECT 1 FROM photos WHERE manualLat IS NOT NULL AND latitude IS NOT NULL LIMIT 1').get()) {
          assignPlaceGroups()
          resolvePhotos()
        }
        db.exec("DELETE FROM settings WHERE key = 'rebuildManualGps'")
      })()
    }
    migrateCacheNaming()
    upgradeHistory()
    registerPeopleAi()
  } catch (e) {
    if (!(e instanceof UpgradeBlockedError)) throw e
    upgradeBlocked = e.message
    console.error(`[upgrade] ${e.message}`)
  }

  const app = express()
  app.use(express.json({ limit: '5mb' }))

  // /api 只接受本机访问；修改类请求不接受其他网站的 Origin
  app.use('/api', loopbackGuard)

  // 界面取修改接口的令牌（跨站网页读不到响应；Host 经上面的防护校验）
  app.get('/api/session', (_req, res) => res.json({ token: getToken() }))

  // 版本与运行标识（供控制程序校验更新结果，以及前端重连后判断是否需要自动刷新）
  app.get('/api/version', (_req, res) => res.json({ version: APP.VERSION, buildId: SERVER_BUILD_ID, packaged: APP.PACKAGED }))

  // 优雅关停入口（仅限控制程序 / 命令行携带本次启动令牌调用）
  let shuttingDown = false
  async function gracefulShutdown(reason: string): Promise<void> {
    if (shuttingDown) return
    shuttingDown = true
    startup?.cancel()
    suspendAi()
    await pauseComparison()
    console.log(`[shutdown] 正在停止服务（${reason}）...`)
    const forceTimer = setTimeout(() => {
      removeRuntimeFile()
      process.exit(0)
    }, 4000)
    forceTimer.unref()
    try {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
    } catch {}
    try {
      await exiftool.end()
    } catch {}
    try { closeDB() } catch {}
    try { closeUsageDB() } catch {}
    removeRuntimeFile()
    clearTimeout(forceTimer)
    process.exit(0)
  }

  app.post('/api/shutdown', requireToken, (_req, res) => {
    res.json({ ok: true })
    setImmediate(() => { void gracefulShutdown('api') })
  })

  if (upgradeBlocked) app.use(upgradeBlockedHandler(upgradeBlocked, { version: APP.VERSION, buildId: SERVER_BUILD_ID, packaged: APP.PACKAGED }))

  // API routes
  app.use(['/api/scan', '/api/reset', '/api/libraries', '/api/trash'], guardPickWrite)
  app.use('/api/picks', picksRouter)
  app.use('/api/photos', photosRouter)
  app.use('/api/scenes', scenesRouter)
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
  app.use('/api/trash', trashRouter)
  app.use('/api/compare', compareRouter)
  app.use('/api/people', peopleRouter)
  app.use('/api/ai', aiRouter)
  app.use('/api/ai/find', findPhotosRouter)
  app.use('/api/ocr', ocrRouter)

  // API 的请求体解析错误（如 JSON 格式不对）也按 { error } 返回
  app.use('/api', (err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err)
    const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500
    if (req.path.startsWith('/ai/') || req.path.startsWith('/ocr/')) return res.status(status).json({ error: '识别请求格式无效' })
    res.status(status).json({ error: status === 500 ? '服务器内部错误' : '请求格式不正确：' + (err?.message ?? '') })
  })

  // Image routes
  app.use('/', imagesRouter)
  app.use('/local-image', localImagesRouter)

  // Health & info
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      version: APP.VERSION,
      buildId: SERVER_BUILD_ID,
      packaged: APP.PACKAGED,
      photosPath: PATHS.PHOTOS_BASE_PATH,
      thumbsPath: PATHS.THUMBS_BASE_PATH,
    })
  })

  // 打包模式下由后端直接托管构建好的网页（开发模式仍由 Vite 提供）
  // 仅请求画廊网页时并行准备，其他直达页面不抢读排版数据。
  app.get(['/', '/gallery'], (_req, _res, next) => {
    if (!upgradeBlocked) void photoIndex().catch(e => console.error('[Gallery] 排版索引准备失败', e))
    next()
  })
  const staticWebMounted = mountStaticWeb(app, PATHS.WEB_DIST_DIR)

  // 创建 HTTP 服务器
  const httpServer = createServer(app)

  // 初始化 WebSocket 服务器
  initWebSocketServer(httpServer, { version: APP.VERSION, buildId: SERVER_BUILD_ID, packaged: APP.PACKAGED })
  // 后台任务的状态和进度经全局事件通道推给所有打开的界面
  onTaskChange((task) => {
    broadcastEvent({ type: 'task', task })
    // 扫描、查询地名结束后数据有变化：相册（按条件收纳的照片数、地名）也跟着刷新
    if (task.status === 'done' || task.status === 'cancelled') {
      const r = (task.result ?? {}) as Record<string, number>
      const changed = task.kind === 'scan' ? (r.added ?? 0) + (r.updated ?? 0) + (r.moved ?? 0) + (r.removed ?? 0) > 0 : task.kind === 'geocode' && (r.done ?? 0) > 0
      if (changed) broadcastEvent({ type: 'albums-changed' })
    }
  })

  // 图库占用空间：任务结束后重新统计，算完通知界面刷新
  watchStorageTasks()
  onStorageChange(() => broadcastEvent({ type: 'storage-changed' }))

  // 升级后从原图补读拍摄时间（硬盘没连上的留到下次启动或扫描）
  async function catchUpCaptureTimes(): Promise<void> {
    const r = await refreshPendingCaptureTimes()
    if (r.done + r.left > 0) console.log(`[upgrade] 从原图补读拍摄时间：完成 ${r.done} 张，读不到 ${r.left} 张`)
    if (!r.changed) return
    recomputeEditDetection()
    recomputeSequenceGroups()
    assignPlaceGroups()
    broadcastEvent({ type: 'photos-changed', captureTimesOnly: true })
    broadcastEvent({ type: 'albums-changed' })
  }

  // 已删除照片的手动数据满 30 天清除：首屏显示或监听满 10 秒后一次，之后每天一次（软件可能一直开着）
  function purgeExpired(): void {
    try {
      const n = purgeDeletedPhotos()
      if (!n) return
      console.log(`[Trash] 清除了 ${n} 张已删除照片保留的信息`)
      broadcastEvent({ type: 'albums-changed' })
    } catch (e) {
      console.error('[Trash] 清除已删除照片的信息失败：', e)
    }
  }
  let startup: ReturnType<typeof afterFirstPage> | undefined
  if (!upgradeBlocked) {
    watchAi(true)
    watchComparison()
  }
  app.post('/api/first-page', requireToken, (_req, res) => {
    res.json({ ok: true })
    startup?.start()
  })

  // 启动服务器
  // 只监听本机回环地址：API 密钥可经接口修改，不对局域网开放
  // 首次准备失败仍可启动，画廊重新读取时会重试。
  httpServer.listen(APP.PORT, '127.0.0.1', () => {
    const addr = httpServer.address()
    const port = typeof addr === 'object' && addr ? addr.port : APP.PORT
    console.log(`MyPhotoMap server listening on http://localhost:${port}`)
    console.log(`WebSocket server ready on ws://localhost:${port}/ws/events`)
    if (staticWebMounted) console.log(`Static web mounted from ${PATHS.WEB_DIST_DIR}`)
    writeRuntimeFile(port)
    if (!upgradeBlocked) warmPageReader()
    if (!upgradeBlocked) startup = afterFirstPage([
      () => { purgeExpired(); setInterval(purgeExpired, 86_400_000).unref() },
      catchUpCaptureTimes, resumeClearPeople, resumeGrouping, resumeFaceTask, startAi, checkUnchangedPlaces,
    ], 10_000, isResettingDatabase)
  })

  // 控制程序以管道方式拉起后端时：父进程异常退出会关闭 stdin，后端随之优雅退出不留孤儿进程
  if (process.env.PHOTOMAP_STOP_ON_STDIN_CLOSE === '1') {
    process.stdin.resume()
    process.stdin.once('end', () => { void gracefulShutdown('stdin-end') })
    process.stdin.once('close', () => { void gracefulShutdown('stdin-close') })
  }
}
