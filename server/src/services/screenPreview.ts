import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import sharp from 'sharp'
import { PATHS } from '../config'
import { getDB } from '../db'
import { escapeKey, normalizeKey } from '../utils/keys'

/**
 * 屏幕尺寸预览：查看器显示照片用的中间档。
 *
 * 几千万像素的原图，浏览器解码、上传显存要零点几秒，GPU 内存也跟着涨；一张长边 2880 左右的 JPEG 只要几十毫秒。
 * 所以像素很多的照片预先缩成屏幕尺寸存在硬盘上（data/screen-previews，与缩略图同级），查看器平时显示它，
 * 只有放大到比预览更清晰时才去读原图。像素不多的照片（截图、手机直出、小图）不生成，直接用原图。
 * HEIC 不走这里：它本来就要转一份 JPEG（services/heic.ts），那一份已经是屏幕尺寸。
 */

// 原图像素超过这个数才生成预览（约预览档的 2 倍；12MP 的手机照 4032×3024 = 12.2MP 不生成）
export const PREVIEW_MIN_PIXELS = 12_500_000
// 普通照片的预览长边；宽幅（宽高比大于 PREVIEW_WIDE_RATIO）用更大的一档，否则画框里的宽度不够
export const PREVIEW_EDGE = 2880
export const PREVIEW_EDGE_WIDE = 3840
export const PREVIEW_WIDE_RATIO = 2
export const PREVIEW_QUALITY = 85
// 只有这几种格式生成预览：GIF 可能是动图，HEIC 见上，其余 sharp 读不了
export const PREVIEW_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export type PreviewInfo = { width?: number | null; height?: number | null; mimeType?: string | null }

/** 这张照片要不要做预览、做多大；不需要返回 null */
export function planScreenPreview(info: PreviewInfo): { edge: number } | null {
  const { width, height, mimeType } = info
  if (!width || !height || !mimeType || !PREVIEW_MIME_TYPES.includes(mimeType)) return null
  if (width * height <= PREVIEW_MIN_PIXELS) return null
  const wide = Math.max(width, height) / Math.min(width, height) > PREVIEW_WIDE_RATIO
  return { edge: wide ? PREVIEW_EDGE_WIDE : PREVIEW_EDGE }
}

/** 与 planScreenPreview 同一规则的 SQL 条件（用于统计待补生成的张数、列接口里的预览地址） */
export function previewEligibleSql(alias = 'p'): string {
  const a = alias ? `${alias}.` : ''
  const mimes = PREVIEW_MIME_TYPES.map((m) => `'${m}'`).join(',')
  return `(${a}width * ${a}height > ${PREVIEW_MIN_PIXELS} AND ${a}mimeType IN (${mimes}))`
}

// 还没生成（或没生成完）的预览：先给一个现场生成的地址，请求到它时再生成并跳转到带版本号的文件地址
export const onDemandPreviewUrl = (photoId: string) => `/api/photos/${encodeURIComponent(photoId)}/screen`

/** 列表接口里的 previewUrl：已生成的用文件地址，需要但还没生成的用现场生成地址，不需要的为 NULL */
export function previewUrlSql(alias = 'p'): string {
  const a = alias ? `${alias}.` : ''
  return `COALESCE(${a}previewUrl, CASE WHEN ${previewEligibleSql(alias)} THEN '/api/photos/' || ${a}id || '/screen' END)`
}

/** 给 SELECT * 查出来的照片补上 previewUrl（规则同 previewUrlSql） */
export function withPreviewUrl<T extends { id: string; previewUrl?: string | null }>(row: T & PreviewInfo): T {
  if (row.previewUrl) return row
  return { ...row, previewUrl: planScreenPreview(row) ? onDemandPreviewUrl(row.id) : null }
}

// 预览文件名：与缩略图同一套转义，扩展名固定 .jpg
export const screenPreviewKey = (storageKey: string) => escapeKey(normalizeKey(storageKey)) + '.jpg'

export const screenPreviewPath = (key: string) => path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, key)

// URL 带 ?v=内容版本：内容变化 URL 即变化，可以长期 immutable 缓存（做法同缩略图）
export const screenPreviewUrl = (key: string, version: string) => `/screen/${encodeURIComponent(key)}?v=${version}`

/**
 * 生成预览：缩到长边 edge（不放大），按 EXIF 方向转正，JPEG q85。
 * - 解码 JPEG 时 sharp 自动用 shrink-on-load（按 1/2、1/4、1/8 缩小解码），比整张解码快得多
 * - 保留原图的 ICC 描述文件：不做色彩转换，浏览器显示预览与显示原图的颜色一致
 */
export async function generateScreenPreview(src: string | Buffer, edge: number) {
  const buffer = await sharp(src)
    .rotate()
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .keepIccProfile()
    .jpeg({ quality: PREVIEW_QUALITY })
    .toBuffer()
  const version = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 10)
  return { buffer, version }
}

// 先写临时文件再改名：中途中断（重启、断电）不会留下写了一半的预览
export async function writeScreenPreview(key: string, buffer: Buffer) {
  const file = screenPreviewPath(key)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, buffer)
  await fsp.rename(tmp, file)
}

/** 删除预览文件，不存在或失败都忽略；返回是否实际删掉 */
export function removeScreenPreview(key: string | null | undefined): boolean {
  if (!key) return false
  try {
    const file = screenPreviewPath(key)
    if (!fs.existsSync(file)) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

/** 清掉中断时遗留的临时文件 */
export async function removeStaleTempPreviews() {
  try {
    for (const name of await fsp.readdir(PATHS.SCREEN_PREVIEWS_BASE_PATH)) {
      if (name.endsWith('.tmp')) await fsp.rm(screenPreviewPath(name), { force: true })
    }
  } catch {
    // 目录还不存在
  }
}

export type EnsureResult =
  | { status: 'exists' | 'generated'; url: string; bytes: number; ms: number }
  | { status: 'not-needed' | 'missing' | 'cancelled' }
  | { status: 'error'; error: string }

type PhotoPreviewRow = PreviewInfo & { id: string; storageKey: string | null; previewKey: string | null; previewUrl: string | null }

/**
 * 生成任务的排队：同时最多 MAX_CONCURRENT 张在生成（每张约 0.3 秒 CPU，不能一股脑全开）。
 * - 同一张照片同时被要求多次（查看器当前张与预读、后台补生成）只生成一次，几个要求者共用一个任务
 * - 查看器要的（high）优先于后台补生成的（low）；high 之间后来的先做：按住方向键快翻时，最新停下的那张最先出图，
 *   翻过去的不再等
 * - 要求者可以中途放弃（请求断开，signal 中止）：任务轮到时已经没有人要，就跳过不做
 */
const MAX_CONCURRENT = 4

type Job = {
  id: string
  priority: 'high' | 'low'
  interest: number // 还在等结果的要求者数；后台补生成算一个，不会放弃
  started: boolean
  promise: Promise<EnsureResult>
  resolve: (r: EnsureResult) => void
}
const jobs = new Map<string, Job>()
const waiting: Job[] = []
let running = 0

function pump() {
  while (running < MAX_CONCURRENT && waiting.length) {
    let i = -1
    for (let k = waiting.length - 1; k >= 0; k--) {
      if (waiting[k].priority === 'high') { i = k; break } // high：后来的先做
    }
    if (i < 0) i = 0 // 只有 low：先来的先做
    const job = waiting.splice(i, 1)[0]
    if (job.interest <= 0) {
      jobs.delete(job.id)
      job.resolve({ status: 'cancelled' })
      continue
    }
    job.started = true
    running++
    doEnsure(job.id)
      .catch((e): EnsureResult => ({ status: 'error', error: (e as Error).message || String(e) }))
      .then((r) => {
        running--
        jobs.delete(job.id)
        job.resolve(r)
        pump()
      })
  }
}

/**
 * 保证这张照片的预览存在：已有就直接返回；需要但没有就现场生成并存下；不需要的返回 not-needed
 * （照片被改成不再需要预览时，顺手清掉旧文件和记录）。生成失败返回 error，不抛出
 */
export function ensureScreenPreview(photoId: string, opts: { priority?: 'high' | 'low'; signal?: AbortSignal } = {}): Promise<EnsureResult> {
  const priority = opts.priority ?? 'low'
  let job = jobs.get(photoId)
  if (job) {
    if (priority === 'high') job.priority = 'high'
  } else {
    let resolve!: (r: EnsureResult) => void
    const promise = new Promise<EnsureResult>((res) => { resolve = res })
    job = { id: photoId, priority, interest: 0, started: false, promise, resolve }
    jobs.set(photoId, job)
    waiting.push(job)
  }
  const j = job
  j.interest++
  const signal = opts.signal
  if (signal) {
    const giveUp = () => { j.interest-- }
    if (signal.aborted) giveUp()
    else signal.addEventListener('abort', giveUp, { once: true })
  }
  pump()
  return j.promise
}

async function doEnsure(photoId: string): Promise<EnsureResult> {
  const db = getDB()
  const row = db
    .prepare('SELECT id, storageKey, width, height, mimeType, previewKey, previewUrl FROM photos WHERE id = ?')
    .get(photoId) as PhotoPreviewRow | undefined
  if (!row) return { status: 'missing' }

  const plan = planScreenPreview(row)
  if (!plan || !row.storageKey) {
    if (row.previewKey) {
      removeScreenPreview(row.previewKey)
      db.prepare('UPDATE photos SET previewKey = NULL, previewUrl = NULL, previewSize = NULL WHERE id = ?').run(photoId)
    }
    return { status: 'not-needed' }
  }

  const key = screenPreviewKey(row.storageKey)
  if (row.previewKey === key && row.previewUrl) {
    try {
      const st = await fsp.stat(screenPreviewPath(key))
      return { status: 'exists', url: row.previewUrl, bytes: st.size, ms: 0 }
    } catch {
      // 文件被删了，往下重新生成
    }
  }

  const t0 = performance.now()
  try {
    const { buffer, version } = await generateScreenPreview(row.storageKey, plan.edge)
    await writeScreenPreview(key, buffer)
    const url = screenPreviewUrl(key, version)
    db.prepare('UPDATE photos SET previewKey = ?, previewUrl = ?, previewSize = ? WHERE id = ?').run(key, url, buffer.length, photoId)
    return { status: 'generated', url, bytes: buffer.length, ms: performance.now() - t0 }
  } catch (e) {
    return { status: 'error', error: (e as Error).message || String(e) }
  }
}
