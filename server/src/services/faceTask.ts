/**
 * 人物分析：把开启了人物识别的图库里的照片逐张缩成预览大小，发给本机的识别服务，记下脸的位置和特征，再分组。
 *
 * - 这里只管用 MT Photos AI 识别。识别哪些图库、有没有暂停，和其他识别用同一份设置（ai/store.ts）
 * - 只处理没分析过的和原图变过的照片，已有的特征直接用
 * - 每张的结果当场入库，停下来以后从没做的接着做
 * - 识别服务连不上、密钥不对、中途换了模型：整个任务停下并报原因；单张读不出来的记下来，下次再试
 */
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { PATHS } from '../config'
import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { heicPreviewFileName } from '../utils/cacheNames'
import { mapInOrder } from '../utils/concurrency'
import { checkFaceService, detectFaces, FaceServiceError, getFaceService, hasFaceAddress, type DetectedFace, type FaceService } from './faceClient'
import { progressCounts } from './ai/progressCounts'
import { fingerprint } from './ai/schema'
import type { Clause, AiLibraryStatus } from './ai/contracts'
import { RecognitionTiming } from './ai/timing'
import { eligible, enabledRoots, inRoots, isPaused, loadFeature, ROOT, rootOf, switches } from './ai/store'
import { publishFaces, saveFaces, staged, stageFaces, type FoundFace } from './faceResults'
export { saveFaces, type FoundFace } from './faceResults'
import type { Box } from './faceGroup'
import { getFaceModel, peoplePresence, placeFaces, setFaceModel } from './people'
import { imageSource } from './raw'
import { screenPreviewPath } from './screenPreview'
import { shouldYieldFaces, yieldToLibraryWork, cancelTask, enqueueTask, findActiveTask, onTaskChange, type TaskContext, type TaskInfo } from './tasks'
import { broadcastEvent } from './websocket'

/** 送去分析的画面长边。识别服务找脸时会再缩小，这个尺寸够合照里的小脸取特征 */
export const ANALYSIS_EDGE = 1920
/** 比这还小的脸（送去的画面里的像素）特征不可靠，不记 */
const MIN_FACE_PX = 24
const CROP_EDGE = 176
/** 同时准备和发送几张 */
const CONCURRENCY = 2
/** 每分析这么多张分一次组，界面上能陆续看到 */
const GROUP_EVERY = 100

const KEY_REBUILD = 'mtFaceRebuild'
const KEY_PROVIDER = 'peopleProvider'
const faceTaskId = 'facial-recognition'

export const usingLocalFaces = () => getFaceModel().startsWith('ai:')
/**
 * 人物识别用哪个服务。用户选过的按选的；没选过时，已经在用 MT Photos AI 的接着用它，
 * 不会因为装了 MyPhotoMap AI 就自动换掉。重置数据库后从头来，用 MyPhotoMap AI
 */
export function peopleProvider(): 'mt' | 'ai' {
  const chosen = getSetting(KEY_PROVIDER)
  if (chosen === 'mt' || chosen === 'ai') return chosen
  if (usingLocalFaces() || loadFeature(faceTaskId).model) return 'ai'
  return getFaceModel() || (hasFaceAddress() && getFaceService()) ? 'mt' : 'ai'
}
export const savePeopleProvider = (provider: 'mt' | 'ai') => setSetting(KEY_PROVIDER, provider)
const isPeopleEnabled = () => peopleProvider() === 'mt' && !isPaused() && [...switches(faceTaskId).values()].some(Boolean)

// ---------- 范围和进度 ----------

/** 开启的图库里的照片。换了识别模型时，已关闭的图库里识别过的也要重新识别，否则换好以后原来的结果会丢 */
function scopeSql(previous = ''): Clause {
  const on = inRoots(enabledRoots(faceTaskId))
  if (!previous) return { where: `${on.where} AND ${eligible}`, params: on.params }
  return {
    where: `(${on.where} OR EXISTS (SELECT 1 FROM face_scans old WHERE old.photoId=p.id AND old.model=? AND old.error IS NULL)) AND ${eligible}`,
    params: [...on.params, previous],
  }
}

const FINGERPRINT = fingerprint('p')
// 已有 MT 数据沿用旧判断，不强制升级后重新识别。后续画面变更由 face_version 同步失效。
const currentScan = (p: string) => `s.fingerprint IN (${fingerprint(p)}, (COALESCE(${p}.fileSize,'') || ':' || COALESCE(${p}.lastModified,'')))`
// 失败只记在暂存行，原有成功记录仍可供查看、对位。旧版把失败直接记在正式行。
const scans = (model: string, retry: string) => `FROM photos p LEFT JOIN face_scans s ON s.photoId=p.id AND s.model=${model}
  LEFT JOIN face_scans retry ON retry.photoId=p.id AND retry.model=${retry} AND retry.error IS NOT NULL`
const FAILED = '(s.error IS NOT NULL OR retry.error IS NOT NULL)'

type PhotoRow = { id: string; storageKey: string; previewKey: string | null; fingerprint: string; root: string }

function pendingPhotos(model: string, s = scopeSql(), rebuild = false): PhotoRow[] {
  return getDB().prepare(
    `SELECT p.id, p.storageKey, p.previewKey, ${FINGERPRINT} AS fingerprint, ${ROOT} AS root ${scans('?', '?')}
     WHERE ${s.where} AND (s.photoId IS NULL OR ${FAILED} OR NOT (${currentScan('p')}))
     ORDER BY p.scanRoot IS NULL, lower(p.scanRoot), p.dateTaken DESC, p.id`,
  ).all(rebuild ? staged(model) : model, staged(model), ...s.params) as PhotoRow[]
}

export type PeopleStatus = {
  /** 有没有识别结果 */
  hasFaces: boolean
  hasPeople: boolean
  hasHidden: boolean
  hasLoose: boolean
}

export function peopleStatus(): PeopleStatus {
  return {
    hasFaces: !!getDB().prepare('SELECT 1 FROM face_scans WHERE model=? AND error IS NULL LIMIT 1').get(getFaceModel()),
    ...peoplePresence(),
  }
}

/** 正在识别的图库，和上次停下的原因 */
let runningRoot: string | null = null
let timing = new RecognitionTiming()
let lastError = ''
/** 正在使用的结果，按图库计数 */
export function faceCounts() {
  return faceProgress().read()
}
export function faceProgress() {
  const model = getFaceModel()
  type Row = { root: string; total: number; analysed: number; usable: number; failed: number }
  return progressCounts<Row>('face_scans', 'faces', model, staged(model), ROOT, p => {
    // 未扫描的照片不需要读 EXIF 来核对版本。
    const current = `CASE WHEN s.photoId IS NOT NULL THEN ${currentScan(p)} ELSE 0 END`
    return {
      total: 'count(*)', analysed: `COALESCE(SUM(NOT ${FAILED} AND (${current})),0)`,
      usable: `COALESCE(SUM(s.error IS NULL AND (${current})),0)`, failed: `COALESCE(SUM(${FAILED}),0)`,
    }
  }, (_, version, retry) => `${scans(version, retry)} WHERE ${eligible}`)
}
/** 用 MT Photos AI 识别时，每个图库的情况 */
export function mtLibraries(roots?: string[]) {
  const counts = faceCounts()
  const connected = !!getFaceService()
  const task = findActiveTask('faces')
  const libraries = [...switches(faceTaskId, roots)].map(([root, enabled]): AiLibraryStatus & { pending: number } => {
    const { total = 0, analysed = 0, failed = 0, usable = 0 } = counts.get(root) ?? {}
    const pending = Math.max(0, total - analysed - failed)
    const state = !enabled ? 'off' : !pending && !(task && runningRoot === root) ? 'done' : isPaused() ? 'paused'
      : !task || !connected ? 'waiting' : runningRoot === root ? 'running' : 'queued'
    return { root: rootOf(root), enabled, saved: enabled, state, total, analysed, failed, pending, usable }
  })
  return { ready: connected, error: lastError ? { code: null, message: lastError } : null, ...timing.progress(libraries) }
}

// ---------- 画面 ----------

type Source = 'screen' | 'heic' | 'original'
type Picture = { jpeg: Buffer; width: number; height: number; source: Source }

/** 分析用的画面：有现成的预览就用预览，没有才读原图。都按 EXIF 转正，脸的位置就是看到的位置 */
export async function readAnalysisInput(p: { id: string; storageKey: string; previewKey: string | null; mimeType?: string | null }) {
  const screen = p.previewKey && screenPreviewPath(p.previewKey)
  const heic = path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(p.id))
  const source: Source = screen && fs.existsSync(screen) ? 'screen' : (p.mimeType === undefined || p.mimeType === 'image/heic') && fs.existsSync(heic) ? 'heic' : 'original'
  // 先读成 Buffer：sharp 在 Windows 上会占着文件，预览就删不掉了
  const input = source === 'original' ? await imageSource(p.storageKey) : await fs.promises.readFile(source === 'screen' ? (screen as string) : heic)
  return { bytes: typeof input === 'string' ? await fs.promises.readFile(input) : input, source }
}

export async function analysisPicture(p: Parameters<typeof readAnalysisInput>[0]): Promise<Picture> {
  const { bytes, source } = await readAnalysisInput(p)
  return analysisJpeg(bytes, source)
}

export async function analysisJpeg(input: Buffer, source: Source): Promise<Picture> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize(ANALYSIS_EDGE, ANALYSIS_EDGE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .jpeg({ quality: 92 })
    .toBuffer({ resolveWithObject: true })
  return { jpeg: data, width: info.width, height: info.height, source }
}

/** 头像：脸周围多留一点，正方形 */
async function cropFace(pic: Picture, f: DetectedFace): Promise<Buffer> {
  const side = Math.round(Math.min(Math.max(f.w, f.h) * 1.6, pic.width, pic.height))
  const at = (center: number, max: number) => Math.round(Math.min(Math.max(center - side / 2, 0), max - side))
  return sharp(pic.jpeg)
    .extract({ left: at(f.x + f.w / 2, pic.width), top: at(f.y + f.h / 2, pic.height), width: side, height: side })
    .resize(CROP_EDGE, CROP_EDGE)
    .webp({ quality: 78 })
    .toBuffer()
}

// ---------- 单张 ----------

/** 像素坐标换成画面比例，出界的部分去掉 */
function relativeBox(f: DetectedFace, pic: { width: number; height: number }): Box {
  const x = Math.min(Math.max(f.x / pic.width, 0), 1)
  const y = Math.min(Math.max(f.y / pic.height, 0), 1)
  return { x, y, w: Math.min((f.x + f.w) / pic.width, 1) - x, h: Math.min((f.y + f.h) / pic.height, 1) - y }
}

export async function prepareFaces(pic: Picture, faces: DetectedFace[]): Promise<FoundFace[]> {
  const found: FoundFace[] = []
  for (const f of faces) {
    const box = relativeBox(f, pic)
    if (Math.min(f.w, f.h) < MIN_FACE_PX || box.w <= 0 || box.h <= 0) continue
    found.push({ box, score: f.score, vec: f.embedding, crop: await cropFace(pic, f).catch(() => null) })
  }
  return found
}

type Outcome = { photo: PhotoRow; pic?: Picture; model?: string; found?: FoundFace[]; error?: unknown }

async function analyse(service: FaceService, photo: PhotoRow, signal: AbortSignal): Promise<Outcome> {
  try {
    const pic = await analysisPicture(photo)
    const { model, faces } = await detectFaces(service, pic.jpeg, signal)
    return { photo, pic, model, found: await prepareFaces(pic, faces) }
  } catch (error) {
    return { photo, error }
  }
}

// ---------- 任务 ----------

/** 没有要分析的照片时返回 null */
export function startFaceTask(rebuild = false): TaskInfo | null {
  const service = getFaceService()
  if (!isPeopleEnabled() || !service) return null
  lastError = ''
  const active = findActiveTask('faces')
  if (active) return active
  if (!rebuild && !getSetting(KEY_REBUILD) && !pendingPhotos(getFaceModel()).length) return null
  stopping = false
  return enqueueTask({
    kind: 'faces',
    target: null,
    run: (ctx) => run(ctx).catch((e: unknown) => {
      waitForService(e)
      throw e
    }).finally(() => {
      runningRoot = null
      broadcastEvent({ type: 'ai-changed', progressOnly: true })
    }),
  }).task

  async function run(ctx: TaskContext): Promise<Record<string, unknown> | typeof yieldToLibraryWork | void> {
    timing = new RecognitionTiming()
    const { model } = await checkFaceService(service!)
    const db = getDB()
    if (ctx.cancelled() || !isPeopleEnabled()) return
    const previous = getSetting(KEY_REBUILD)
    const replace = rebuild || !!previous || (!!getFaceModel() && model !== getFaceModel())
    if (replace && (rebuild || previous !== model)) {
      // 明确要求重算时才丢弃未完成的 MT 批次。暂停或重启后复用同一批的进度。
      db.transaction(() => {
        db.prepare('DELETE FROM faces WHERE model=?').run(staged(model))
        db.prepare('DELETE FROM face_scans WHERE model=? AND error IS NULL').run(staged(model))
        setSetting(KEY_REBUILD, model)
      })()
    }
    rebuild = false // 重排时复用已经暂存的进度
    if (!replace) setFaceModel(model)
    const s = scopeSql(model !== getFaceModel() ? getFaceModel() : '')
    const photos = pendingPhotos(model, s, replace)
    // 分组会重试附近的旧脸。范围外的脸只供比对，不能跟着重分。
    const scope = new Set(getDB().prepare(`SELECT p.id FROM photos p WHERE ${s.where}`).pluck().all(...s.params) as string[])
    const result = { total: photos.length, processed: 0, faces: 0, failed: 0, cancelled: false }
    ctx.report(0, photos.length)
    let fresh: number[] = []
    const group = async () => {
      const ids = fresh
      fresh = []
      await placeFaces(ids, { scope })
      broadcastEvent({ type: 'people-changed' })
    }
    let fatal: unknown = null
    let yielding = false
    for await (const o of mapInOrder(photos, CONCURRENCY, (p) => analyse(service!, p, ctx.signal), { stop: () => ctx.cancelled() || fatal !== null || (yielding ||= shouldYieldFaces()) })) {
      if (ctx.cancelled() || fatal !== null) continue
      if (runningRoot !== o.photo.root) {
        runningRoot = o.photo.root
        broadcastEvent({ type: 'ai-changed', progressOnly: true })
      }
      if (o.error instanceof FaceServiceError) {
        fatal = o.error
        continue
      }
      // 图库的文件夹找不到，例如移动硬盘没接上：留着以后识别，不记成失败
      if (o.error && o.photo.root && !fs.existsSync(o.photo.root)) continue
      if (o.error || !o.found || !o.pic) {
        result.failed++
        db.prepare(`INSERT OR REPLACE INTO face_scans (photoId, model, fingerprint, error, scannedAt)
          SELECT p.id, ?, ?, 'failed', ? FROM photos p WHERE p.id=? AND ${FINGERPRINT}=?`)
          .run(staged(model), o.photo.fingerprint, new Date().toISOString(), o.photo.id, o.photo.fingerprint)
      } else if (o.model !== model) {
        fatal = new FaceServiceError('protocol', '识别服务换了模型，请重新开始')
        continue
      } else if (db.prepare(`SELECT 1 FROM photos p WHERE p.id=? AND ${FINGERPRINT}=?`).get(o.photo.id, o.photo.fingerprint)) {
        if (replace) db.transaction(() => stageFaces(o.photo.id, model, o.photo.fingerprint, o.pic!, o.found!))()
        else fresh.push(...saveFaces(o.photo.id, model, o.photo.fingerprint, o.pic, o.found))
        result.faces += o.found.length
      } else {
        result.failed++
      }
      timing.record(rootOf(o.photo.root))
      ctx.report(++result.processed, photos.length)
      if (!replace && result.processed % GROUP_EVERY === 0) await group()
    }
    // 停下来或中途断开时，已经分析好的也分好组
    if (!replace) await group()
    if (fatal) throw fatal
    if (yielding && !ctx.cancelled()) return yieldToLibraryWork
    if (replace && !ctx.cancelled()) {
      const rows = db.prepare(`SELECT p.id, s.error FROM photos p JOIN face_scans s ON s.photoId=p.id
        WHERE s.model=? AND s.fingerprint=${FINGERPRINT} AND ${s.where}`)
        .all(staged(model), ...s.params) as { id: string; error: string | null }[]
      const selected = rows.filter(r => !r.error).map(r => r.id)
      // 只允许当前模型部分发布。换模型或范围发生变化，继续保留整批暂存结果。
      const incomplete = new FaceServiceError('protocol', '重新识别失败，已保留原有结果')
      if (rows.length !== scope.size || rows.some(r => !scope.has(r.id)) ||
          (selected.length !== rows.length && model !== getFaceModel())) throw incomplete
      db.transaction(() => {
        if (selected.length) publishFaces(model, selected)
        setSetting(KEY_REBUILD, '')
      })()
      if (result.failed && !selected.length) throw incomplete
    }
    result.cancelled = ctx.cancelled()
    broadcastEvent({ type: 'people-changed' })
    return result
  }
}
/** 由软件停下的，不算用户取消。again：停稳以后按新的设置接着识别 */
let stopping = false
let restart = false
export function stopFaceTask(again = false) {
  const task = findActiveTask('faces')
  restart = again && !!task
  if (!task) return again ? void resumeFaceTask().catch(() => {}) : undefined
  stopping = true
  cancelTask(task.id)
}
/** 在任务列表里取消等于暂停，否则下次扫描又会自己开始 */
export function watchFaceTask(pause: () => void, progress: () => void) {
  return onTaskChange(task => {
    if (task.kind !== 'faces') return
    if ((task.cancelling || task.status === 'cancelled') && !stopping) pause()
    if (task.finishedAt && restart) {
      restart = false
      setImmediate(() => void resumeFaceTask().catch(() => {}))
    }
    progress()
  })
}

/** 扫描结束、软件启动时：开着人物识别就把新增和变过的照片补上。服务没开时不登记任务，免得每次都报错 */
export async function resumeFaceTask(): Promise<void> {
  clearTimeout(again)
  const service = getFaceService()
  if (!isPeopleEnabled() || !service || findActiveTask('faces')) return
  if (!getSetting(KEY_REBUILD) && !pendingPhotos(getFaceModel()).length) {
    lastError = ''
    return
  }
  try {
    await checkFaceService(service, 3000)
  } catch (e) {
    waitForService(e)
    return
  }
  startFaceTask()
}
/** 识别服务没开时记下原因，过一会儿再看，连上以后自动接着识别 */
let again: NodeJS.Timeout | undefined
function waitForService(e: unknown) {
  lastError = e instanceof Error ? e.message : String(e)
  if (!(e instanceof FaceServiceError) || e.kind !== 'offline') return
  clearTimeout(again)
  again = setTimeout(() => void resumeFaceTask().catch(() => {}), 30_000)
  again.unref()
}

const assertIdle = () => {
  if (findActiveTask('faces')) throw new ApiError(409, '正在识别人物，请先暂停')
}

/** 开启的图库全部重新分析、重新分组；主人整理过的人物不变 */
export async function analyseAgain(): Promise<void> {
  assertIdle()
  const service = getFaceService()
  if (!service) throw new ApiError(400, '请先在设置里连接识别服务')
  await checkFaceService(service)
  assertIdle()
  if (!isPeopleEnabled()) throw new ApiError(409, '请先开启人物识别')
  startFaceTask(true)
  broadcastEvent({ type: 'people-changed' })
}
