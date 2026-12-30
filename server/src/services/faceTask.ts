/**
 * 人物分析：把选定文件夹里的照片逐张缩成预览大小，发给本机的识别服务，记下脸的位置和特征，再分组。
 *
 * - 默认关闭；开启后只处理主人选的文件夹。只处理没分析过的和原图变过的照片，已有的特征直接用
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
import { folderPrefixOf, normalizeFolderPath } from '../utils/folderPath'
import { checkFaceService, detectFaces, FaceServiceError, getFaceService, type DetectedFace, type FaceService } from './faceClient'
import { fingerprint } from './ai/schema'
import { loadJob } from './ai/store'
import { publishFaces, saveFaces, staged, stageFaces, type FoundFace } from './faceResults'
export { saveFaces, type FoundFace } from './faceResults'
import type { Box } from './faceGroup'
import { clearAnalysis, getFaceModel, peopleCounts, placeFaces, setFaceModel } from './people'
import { imageSource } from './raw'
import { screenPreviewPath } from './screenPreview'
import { cancelTask, enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { broadcastEvent } from './websocket'

/** 送去分析的画面长边。识别服务找脸时会再缩小，这个尺寸够合照里的小脸取特征 */
const ANALYSIS_EDGE = 1920
/** 比这还小的脸（送去的画面里的像素）特征不可靠，不记 */
const MIN_FACE_PX = 24
const CROP_EDGE = 176
/** 同时准备和发送几张 */
const CONCURRENCY = 2
/** 每分析这么多张分一次组，界面上能陆续看到 */
const GROUP_EVERY = 100

const KEY_REBUILD = 'mtFaceRebuild'
const KEY_ENABLED = 'peopleEnabled'
const KEY_FOLDERS = 'peopleFolders'

export const usingLocalFaces = () => getFaceModel().startsWith('ai:')
export const hasFacePlan = () => loadJob('facial-recognition').mode !== 'off'
export const isPeopleEnabled = (): boolean => getSetting(KEY_ENABLED) === '1' && !usingLocalFaces() && !hasFacePlan()
const setEnabled = (on: boolean) => setSetting(KEY_ENABLED, on ? '1' : '0')

/** 主人选定的文件夹（含子文件夹），正斜杠绝对路径 */
export function getPeopleFolders(): string[] {
  try {
    const v = JSON.parse(getSetting(KEY_FOLDERS) ?? '[]')
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string' && f !== '') : []
  } catch {
    return []
  }
}

export const setPeopleFolders = (folders: string[]) => setSetting(KEY_FOLDERS, JSON.stringify([...new Set(folders)]))

// ---------- 范围和进度 ----------

/** 选定范围里的照片；一个文件夹都没选时一张也没有 */
function scopeSql(folders = getPeopleFolders()): { where: string; params: unknown[] } {
  if (!folders.length) return { where: '0', params: [] }
  const parts = folders.map((f) => folderPrefixOf(f))
  return {
    where: `(${parts.map(() => 'in_folder_prefix(p.storageKey, ?, ?)').join(' OR ')}) AND p.rawNoPreview IS NOT 1 AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId = p.id)`,
    params: parts.flatMap((f) => [f.prefix, f.caseInsensitive ? 1 : 0]),
  }
}

const FINGERPRINT = fingerprint('p')
// 已有 MT 数据沿用旧判断，不强制升级后重新识别。后续画面变更由 face_version 同步失效。
const CURRENT = `s.fingerprint IN (${FINGERPRINT}, (COALESCE(p.fileSize,'') || ':' || COALESCE(p.lastModified,'')))`
// 失败只记在暂存行，原有成功记录仍可供查看、对位。旧版把失败直接记在正式行。
const SCANS = `FROM photos p LEFT JOIN face_scans s ON s.photoId=p.id AND s.model=?
  LEFT JOIN face_scans retry ON retry.photoId=p.id AND retry.model=? AND retry.error IS NOT NULL`
const FAILED = '(s.error IS NOT NULL OR retry.error IS NOT NULL)'

type PhotoRow = { id: string; storageKey: string; previewKey: string | null; fingerprint: string }

function pendingPhotos(model: string, s = scopeSql(), rebuild = false): PhotoRow[] {
  return getDB().prepare(
    `SELECT p.id, p.storageKey, p.previewKey, ${FINGERPRINT} AS fingerprint ${SCANS}
     WHERE ${s.where} AND p.storageKey IS NOT NULL AND (s.photoId IS NULL OR ${FAILED} OR NOT (${CURRENT}))
     ORDER BY p.dateTaken DESC, p.id`,
  ).all(rebuild ? staged(model) : model, staged(model), ...s.params) as PhotoRow[]
}

export type PeopleStatus = {
  enabled: boolean
  /** 填过地址和密钥 */
  connected: boolean
  model: string
  folders: string[]
  /** 选定范围里的张数、已经分析的、上次没读出来的 */
  total: number
  analysed: number
  failed: number
  /** 有没有分析结果（可以清掉） */
  hasFaces: boolean
  counts: { people: number; hidden: number; loose: number }
}

export function peopleStatus(): PeopleStatus {
  const db = getDB()
  const model = getFaceModel()
  const s = scopeSql()
  const n = db.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(NOT ${FAILED} AND (${CURRENT})), 0) AS analysed,
     COALESCE(SUM(${FAILED}), 0) AS failed ${SCANS} WHERE ${s.where}`,
  ).get(model, staged(model), ...s.params) as { total: number; analysed: number; failed: number }
  return {
    enabled: isPeopleEnabled(),
    connected: getFaceService() !== null,
    model,
    folders: getPeopleFolders(),
    ...n,
    hasFaces: !!db.prepare('SELECT 1 FROM face_scans WHERE model=? AND error IS NULL LIMIT 1').get(model),
    counts: peopleCounts(),
  }
}

// ---------- 画面 ----------

type Source = 'screen' | 'heic' | 'original'
type Picture = { jpeg: Buffer; width: number; height: number; source: Source }

/** 分析用的画面：有现成的预览就用预览，没有才读原图。都按 EXIF 转正，脸的位置就是看到的位置 */
export async function analysisPicture(p: { id: string; storageKey: string; previewKey: string | null; mimeType?: string | null }): Promise<Picture> {
  const screen = p.previewKey && screenPreviewPath(p.previewKey)
  const heic = path.join(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(p.id))
  const source: Source = screen && fs.existsSync(screen) ? 'screen' : (p.mimeType === undefined || p.mimeType === 'image/heic') && fs.existsSync(heic) ? 'heic' : 'original'
  // 先读成 Buffer：sharp 在 Windows 上会占着文件，预览就删不掉了
  const input = source === 'original' ? await imageSource(p.storageKey) : await fs.promises.readFile(source === 'screen' ? (screen as string) : heic)
  return analysisJpeg(typeof input === 'string' ? await fs.promises.readFile(input) : input, source)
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
  const active = findActiveTask('faces')
  if (active) return active
  if (!rebuild && !getSetting(KEY_REBUILD) && !pendingPhotos(getFaceModel()).length) return null
  return enqueueTask({
    kind: 'faces',
    target: null,
    run: async (ctx) => {
      const { model } = await checkFaceService(service)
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
      if (!replace) setFaceModel(model)
      const s = scopeSql()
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
      for await (const o of mapInOrder(photos, CONCURRENCY, (p) => analyse(service, p, ctx.signal), { stop: () => ctx.cancelled() || fatal !== null })) {
        if (ctx.cancelled() || fatal !== null) continue
        if (o.error instanceof FaceServiceError) {
          fatal = o.error
          continue
        }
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
        ctx.report(++result.processed, photos.length)
        if (!replace && result.processed % GROUP_EVERY === 0) await group()
      }
      // 停下来或中途断开时，已经分析好的也分好组
      if (!replace) await group()
      if (fatal) throw fatal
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
      // 在任务列表里取消等于暂停，否则下次扫描又会自己开始
      result.cancelled = ctx.cancelled()
      if (result.cancelled) setEnabled(false)
      broadcastEvent({ type: 'people-changed' })
      return result
    },
  }).task
}

/** 扫描结束、软件启动时：开着人物识别就把新增和变过的照片补上。服务没开时不登记任务，免得每次都报错 */
export async function resumeFaceTask(): Promise<void> {
  const service = getFaceService()
  if (!isPeopleEnabled() || !service || findActiveTask('faces') || (!getSetting(KEY_REBUILD) && !pendingPhotos(getFaceModel()).length)) return
  try {
    await checkFaceService(service, 3000)
  } catch {
    return
  }
  startFaceTask()
}

/** 开始（或改范围后继续） */
export async function startPeople(folders: unknown): Promise<void> {
  assertMt()
  const service = getFaceService()
  if (!service) throw new ApiError(400, '请先在设置里连接识别服务')
  if (folders !== undefined) {
    if (!Array.isArray(folders) || folders.some((f) => typeof f !== 'string' || !normalizeFolderPath(f))) throw new ApiError(400, '请选择要识别的文件夹')
    setPeopleFolders(folders.map((f) => normalizeFolderPath(f as string)))
  }
  if (!getPeopleFolders().length) throw new ApiError(400, '请选择要识别的文件夹')
  const { model } = await checkFaceService(service)
  assertMt()
  if (!getFaceModel()) setFaceModel(model)
  setEnabled(true)
  startFaceTask(model !== getFaceModel() && getSetting(KEY_REBUILD) !== model)
  broadcastEvent({ type: 'people-changed' })
}

export function pausePeople(): void {
  setEnabled(false)
  const task = findActiveTask('faces')
  if (task) cancelTask(task.id)
  broadcastEvent({ type: 'people-changed' })
}

function assertMt() {
  if (usingLocalFaces() || hasFacePlan()) throw new ApiError(409, '请先切换到 MT Photos AI')
}

const assertIdle = () => {
  if (findActiveTask('faces')) throw new ApiError(409, '正在识别人物，请先暂停')
}

/** 选定范围内的照片全部重新分析、重新分组；主人整理过的人物不变 */
export async function analyseAgain(): Promise<void> {
  assertIdle()
  const service = getFaceService()
  if (!service) throw new ApiError(400, '请先在设置里连接识别服务')
  await checkFaceService(service)
  assertMt()
  assertIdle()
  setEnabled(true)
  startFaceTask(true)
  broadcastEvent({ type: 'people-changed' })
}

/** 清掉自动分析和分组的结果并停下；主人整理过的人物留着 */
export function clearFaces(): void {
  assertMt()
  assertIdle()
  setEnabled(false)
  setSetting(KEY_REBUILD, '')
  clearAnalysis(scopeSql())
}
